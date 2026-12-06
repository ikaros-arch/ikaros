/**
 * Lazy singleton for the on-device offline row store — same pattern as
 * `helpers/printer.js`'s printer session: a module-level instance, created
 * once, observed by React through a hook rather than owned by a component.
 *
 * Static imports, not dynamic: a dynamic `import()` in hosted mode is a
 * fetch from the dev/prod server, and the whole point of this module is
 * working with no route to that server — the same hosted-mode trap already
 * hit and fixed for GPS/BLE/TCP/printing (see `gps/tcpSource.js`,
 * `helpers/printer.js`). `@capacitor-community/sqlite`'s JS binding is a
 * platform-agnostic shim — importing it costs nothing on a browser build,
 * only *calling* its native methods would fail there, and nothing does
 * that unless `isNativeApp()` is true.
 */
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { isNativeApp } from 'helpers/platform';
import { openOfflineDb } from './sqliteConnection';
import { createSqliteRowStore, migrate } from './sqliteRowStore';
import { createSqliteMediaStore } from './mediaStore';
import { createOutbox } from './outbox';
import { emitSyncEvent } from './syncEvents';
import { addPending, setPending } from './pendingIndex';
import { restorePendingUploads } from './uploadQueue';
import { createMediaCache } from './mediaCache';
import { initMediaIndex } from './mediaIndex';

let storePromise = null;
let dbPromise = null;
let mediaCache = null;
let mediaIndexPromise = null;
let outboxPromise = null;

/**
 * Merge diagnostic helpers into `window.__offlineDb` — never assign over it.
 *
 * Two places contribute (this module's store methods, and `audit` from
 * `useOfflineSnapshot`, which cannot live here without closing an import
 * cycle), and the order they run in depends on what the user touches first.
 * Assigning a fresh object lost whichever got there first: `audit` was
 * silently dropped the moment a sync created the row store, which looks
 * exactly like the hook never being registered (iPad, 2026-10-04).
 */
export function exposeOfflineDbTools(tools) {
  if (typeof window === 'undefined') return;
  window.__offlineDb = { ...window.__offlineDb, ...tools };
}

function openDb() {
  dbPromise ??= (async () => {
    const db = await openOfflineDb();
    await migrate(db);
    return db;
  })();
  return dbPromise;
}

/** @returns {Promise<import('./rowStore').RowStore>} */
export async function getOfflineRowStore() {
  if (!isNativeApp()) throw new Error('The offline row store is native-only.');
  storePromise ??= openDb().then((db) => {
    const store = createSqliteRowStore(db);
    // Same purpose as `window.__offlineMedia`: answer "why is this so big?"
    // from a Safari console on the device, where there is no file browser.
    //
    // `upsert`/`del` are here for a reason beyond inspection. They are the
    // Phase I.3 row-level delta statements, and they are the one part of
    // this store the unit tests cannot prove: the SQLite fake in
    // `tests/offline/sqliteRowStore.test.js` matches statement strings
    // rather than executing SQL, so it cannot tell us whether
    // `... WHERE view = ? AND pk IN (?,?,…)` actually runs on the plugin —
    // a statement shape this app has never issued before, with up to 501
    // bound values, and the first use of `executeSet` with differing
    // `values` lengths across statements. Exercising them from the device
    // console is the cheapest way to find that out, and not guarded by
    // `import.meta.env.DEV` precisely because the build that runs on the
    // iPad is the bundled one. They do write: see the Phase I.3 notes in
    // [[Ikaros iOS App]] for a sequence that restores what it changes.
    // `audit` is NOT attached here, though it belongs with these: it would
    // import `deltaAudit` -> `snapshot` -> `services/query`, and
    // `services/query` imports this module, closing a cycle (the
    // checkCircularDependencies test catches it, dynamic imports included).
    // `useOfflineSnapshot` adds it instead — a leaf nothing imports back.
    exposeOfflineDbTools({
      stats: () => store.stats(),
      compact: () => store.compact(),
      rows: (view) => store.getRows(view),
      row: (view, pk) => store.getRowByPk(view, pk),
      upsert: (view, rows, pk) => store.upsertRows(view, rows, pk),
      del: (view, pks) => store.deleteRows(view, pks),
    });
    return store;
  });
  return storePromise;
}

/**
 * The offline write queue (Phase I.2) — same database, its own table.
 *
 * `recover()` runs once per session, here, before anyone can read the queue:
 * an item still marked `sending` can only be left over from a previous run
 * that died mid-send, and goes back in the queue (replay is idempotent).
 *
 * The console tools are for the WP1 device check (queue an item, kill the
 * app, relaunch, see it still there) and for looking at the queue later.
 * `outboxAdd` writes a real item that a flush would send: discard it after.
 */
export async function getOutbox() {
  if (!isNativeApp()) throw new Error('The outbox is native-only.');
  outboxPromise ??= openDb().then(async (db) => {
    let outbox = null;
    const reindex = () => outbox?.list().then((items) => setPending(items.map((i) => i.uuid))).catch(() => {});
    outbox = createOutbox(db, {
      onChange: (event) => {
        // Findable the moment it is queued; anything else re-reads the queue.
        if (event?.op === 'add') addPending(event.uuid);
        else reindex();
        emitSyncEvent('outbox');
      },
    });
    await reindex();
    // Photos still waiting to upload show from the device again (WP8).
    restorePendingUploads(await outbox.list(), {
      fs: Filesystem, convertFileSrc: (uri) => Capacitor.convertFileSrc(uri),
    }).catch(() => {});
    const recovered = await outbox.recover();
    if (recovered) console.warn(`outbox: ${recovered} item(s) were mid-send when the app stopped; queued again`);
    exposeOfflineDbTools({
      outbox: () => outbox.list(),
      outboxCounts: () => outbox.counts(),
      outboxAdd: (view, uuid, payload = {}) => outbox.enqueue({ view, uuid, payload }),
      outboxDiscard: (uuid) => outbox.discard(uuid),
    });
    return outbox;
  });
  return outboxPromise;
}

/** Bookkeeping for cached thumbnails — same database, different table. */
export async function getOfflineMediaStore() {
  if (!isNativeApp()) throw new Error('The offline media store is native-only.');
  return createSqliteMediaStore(await openDb());
}

/** The thumbnail files themselves, on the native filesystem. */
export function getOfflineMediaCache() {
  if (!isNativeApp()) throw new Error('The offline media cache is native-only.');
  mediaCache ??= createMediaCache(Filesystem, { convertFileSrc: (uri) => Capacitor.convertFileSrc(uri) });
  return mediaCache;
}

/**
 * Load the cached-thumbnail index so `helpers/iiif.js` can resolve one
 * synchronously. Once per session; a no-op in the browser. A failure here is
 * logged and *not* memoised — it is the exact failure that shows up as "every
 * thumbnail is a broken image offline", so it must be visible and retryable.
 */
export async function ensureMediaIndex() {
  if (!isNativeApp()) return 0;
  mediaIndexPromise ??= (async () => {
    try {
      return await initMediaIndex({
        mediaStore: await getOfflineMediaStore(),
        cache: getOfflineMediaCache(),
        convertFileSrc: (uri) => Capacitor.convertFileSrc(uri),
      });
    } catch (error) {
      console.error('Offline media index failed to load; thumbnails will fall back to the server:', error?.message ?? error, error);
      mediaIndexPromise = null; // let the next trigger try again
      return 0;
    }
  })();
  return mediaIndexPromise;
}
