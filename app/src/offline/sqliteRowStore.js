/**
 * SQLite-backed RowStore (Phase I.1 Step 3) — same shape as `rowStore.js`'s
 * in-memory implementation, so `services/query.jsx`/`offline/plan.js` don't
 * care which is behind them.
 *
 * `db` is injected and expected to look like a `@capacitor-community/sqlite`
 * `SQLiteDBConnection` — `execute(sql)`, `run(sql, values)`,
 * `query(sql, values)` → `{values}`, `executeSet(statements)` (an array of
 * `{statement, values}`, as `capSQLiteSet[]`) — not the raw plugin, which
 * repeats a `database` name in every call. Same pattern as `gps/tcpSource.js`
 * taking a reduced `TcpClient`-shaped client rather than the whole plugin:
 * testable without a device, and the production wiring (`sqliteConnection.js`)
 * is a direct pass-through to a real connection, nothing adapted in between.
 *
 * Schema:
 *   view_rows(view, pk, data, pending)  PRIMARY KEY (view, pk), WITHOUT ROWID — the
 *     natural key already clusters a view's rows together in the b-tree, so
 *     "every row of view X" and "row pk of view X" are both a direct lookup,
 *     no secondary index needed. `data` is the row as JSON text; the engine
 *     in `postgrest.js` works on plain JS objects, not SQL columns, so there
 *     is no per-column schema to keep in sync with the server.
 *     `pending` (Phase I.2) is NULL for a copy of a server row, and the
 *     record uuid for a *provisional* row: one projected on the device from
 *     a record still in the outbox (see `provisional.js`). It mirrors the
 *     row's own `_pending` field so SQL can act on provisional rows without
 *     parsing JSON: whole-view replaces leave them alone, and discarding a
 *     record removes its rows from every view at once.
 *   view_meta(view, synced_at_xid, synced_at) — Step 1's watermark and the
 *     "data as of …" timestamp for the UI, shared across all views in
 *     practice (see `plan.js`'s header) but stored per view for inspection.
 *   sync_meta(key, value) — free-form (schema version, the scope the
 *     snapshot was captured under).
 *   media(uuid, subtype, path, bytes, cached_at) — bookkeeping only; the
 *     bytes themselves live in `mediaCache.js`'s Filesystem store, not here.
 *   outbox(...) — Phase I.2's write queue, used through `outbox.js`, not
 *     this store. Unlike everything above it is not a copy of server data,
 *     so `clear()` must never touch it.
 */

import { PENDING_FIELD } from './provisional';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS view_rows (
  view TEXT NOT NULL,
  pk TEXT NOT NULL,
  data TEXT NOT NULL,
  pending TEXT,
  PRIMARY KEY (view, pk)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS view_meta (
  view TEXT PRIMARY KEY,
  synced_at_xid INTEGER NOT NULL,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  uuid TEXT PRIMARY KEY,
  subtype TEXT NOT NULL,
  path TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  cached_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  view TEXT NOT NULL,
  uuid TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'sending', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  schema_version INTEGER NOT NULL
);
`;

/** Create the schema. `IF NOT EXISTS` everywhere — safe to call on every app start. */
export async function migrate(db) {
  await db.execute(SCHEMA);
  // Phase I.2 added `pending` to view_rows. CREATE TABLE IF NOT EXISTS does
  // not touch a table that is already there, so a device that synced before
  // then needs the column added. Its existing rows are all server copies, so
  // NULL is right for every one of them.
  const { values: cols } = await db.query('PRAGMA table_info(view_rows)', []);
  if (!cols.some((c) => c.name === 'pending')) {
    await db.execute('ALTER TABLE view_rows ADD COLUMN pending TEXT;');
  }
  // After the ALTER, not in SCHEMA: on an old database the column does not
  // exist yet when SCHEMA runs. Partial, so it costs nothing for the
  // hundreds of thousands of server rows.
  await db.execute(
    'CREATE INDEX IF NOT EXISTS view_rows_pending ON view_rows (pending) WHERE pending IS NOT NULL;'
  );
}

/** A handful of the largest views (Step 0: list_objects ~27 MB) is already most of the dataset. */
const DEFAULT_LRU_LIMIT = 8;

/**
 * @param {{execute: Function, run: Function, query: Function, executeSet: Function}} db
 * @param {{ lruLimit?: number }} [opts]
 */
export function createSqliteRowStore(db, { lruLimit = DEFAULT_LRU_LIMIT } = {}) {
  /** view -> parsed rows[]; Map iteration order = insertion order, used as a simple LRU. */
  const parsedCache = new Map();

  function cacheGet(view) {
    if (!parsedCache.has(view)) return undefined;
    const rows = parsedCache.get(view);
    parsedCache.delete(view);
    parsedCache.set(view, rows); // bump to most-recently-used
    return rows;
  }

  function cacheSet(view, rows) {
    parsedCache.delete(view);
    parsedCache.set(view, rows);
    if (parsedCache.size > lruLimit) {
      parsedCache.delete(parsedCache.keys().next().value); // evict least-recently-used
    }
  }

  /**
   * Hand the freed pages back to the filesystem. DELETE only moves them to
   * SQLite's free list, so without this the file stays at its largest-ever
   * size — "Delete offline data" freed the thumbnails but left a database
   * still hundreds of MB (reported 2026-10-04). Same reason to run it after a
   * scope change, which replaces every row.
   * Neither VACUUM nor a checkpoint may run inside a transaction, hence the
   * explicit `false`.
   */
  async function compact() {
    await db.execute('PRAGMA wal_checkpoint(TRUNCATE);', false);
    await db.execute('VACUUM;', false);
  }

  return {
    async getRows(view) {
      const cached = cacheGet(view);
      if (cached) return cached;
      const { values } = await db.query('SELECT data FROM view_rows WHERE view = ?', [view]);
      const rows = values.map((r) => JSON.parse(r.data));
      cacheSet(view, rows);
      return rows;
    },

    /**
     * One page of a view, in pk order, WITHOUT touching the parsed-row LRU.
     *
     * Both halves of that matter for the delta audit, which walks every
     * cached row of every view. `getRows` would materialise a whole view at
     * once *and* leave it in the LRU, so auditing several views retained the
     * largest ones until the cache evicted them — enough to take down the
     * WebView (iPad, 2026-10-04). Paging keeps the live set to one page, and
     * skipping the cache keeps a one-shot diagnostic from evicting the rows
     * the app is actually using.
     */
    async getRowsPage(view, limit, offset = 0) {
      const { values } = await db.query(
        'SELECT data FROM view_rows WHERE view = ? ORDER BY pk LIMIT ? OFFSET ?',
        [view, limit, offset]
      );
      return values.map((r) => JSON.parse(r.data));
    },

    /** Fast path for a `uuid=eq.<id>`-shaped lookup — no need to load/parse the whole view. */
    async getRowByPk(view, pk) {
      const { values } = await db.query('SELECT data FROM view_rows WHERE view = ? AND pk = ?', [view, pk]);
      return values.length ? JSON.parse(values[0].data) : null;
    },

    /**
     * Swap a view's whole set of *server* rows in one transaction (the plugin
     * wraps `executeSet` in one by default).
     *
     * Provisional rows are kept (Phase I.2, decision 5). Doing it here rather
     * than in each caller covers every whole-view writer — the streamed
     * refetch in `snapshot.js` (which clears with `replaceView(view, [])`
     * then upserts pages), `lookupCache.js`, and whatever comes later. A
     * server row with the same pk still replaces a provisional one: the
     * INSERT OR REPLACE below writes `pending` as NULL.
     */
    async replaceView(view, rows, pkColumn = 'uuid') {
      parsedCache.delete(view);
      await db.executeSet([
        { statement: 'DELETE FROM view_rows WHERE view = ? AND pending IS NULL', values: [view] },
        ...rows.map((row) => ({
          // OR REPLACE: a duplicate pk must not abort a whole view's swap (see snapshot.js's ov de-dup).
          statement: 'INSERT OR REPLACE INTO view_rows (view, pk, data) VALUES (?, ?, ?)',
          values: [view, String(row[pkColumn]), JSON.stringify(row)],
        })),
      ]);
    },

    /**
     * Apply a row-level delta: add or replace these rows, leave the rest of
     * the view alone (Phase I.3). Exactly `replaceView`'s inner statement
     * without the preceding whole-view DELETE — which is the entire
     * difference between view-granular and row-granular sync, since the
     * (view, pk) primary key makes INSERT OR REPLACE an upsert already.
     */
    async upsertRows(view, rows, pkColumn = 'uuid') {
      if (!rows?.length) return;
      // Drop the parsed copy rather than patching it: a stale LRU entry
      // would serve pre-delta rows to the next read. Re-parsing a large
      // view costs something, but no more than today — `replaceView`
      // invalidates too, and a view that changed at all used to be
      // refetched whole. Patching in place is possible later; it needs the
      // cached array kept consistent with what a fresh query would return.
      parsedCache.delete(view);
      await db.executeSet(
        rows.map((row) => ({
          statement: 'INSERT OR REPLACE INTO view_rows (view, pk, data) VALUES (?, ?, ?)',
          values: [view, String(row[pkColumn]), JSON.stringify(row)],
        }))
      );
    },

    /**
     * Drop rows by pk — how a record deleted on the server disappears from
     * the device. Unknown pks are silently ignored, which matters because
     * `api.offline_delta` reports the uuid of any deleted base-table row,
     * including lookup rows that were never a pk of this view (filtering
     * those server-side would need the identity/joined classification the
     * design deliberately avoids).
     */
    async deleteRows(view, pks) {
      if (!pks?.length) return;
      parsedCache.delete(view);
      // Chunked: one bound parameter per pk, and SQLite's
      // SQLITE_MAX_VARIABLE_NUMBER is 999 on older builds. A delta can
      // carry thousands of pks, so do not assume the modern 32k limit.
      const CHUNK = 500;
      const statements = [];
      for (let i = 0; i < pks.length; i += CHUNK) {
        const chunk = pks.slice(i, i + CHUNK).map(String);
        statements.push({
          statement: `DELETE FROM view_rows WHERE view = ? AND pk IN (${chunk.map(() => '?').join(',')})`,
          values: [view, ...chunk],
        });
      }
      await db.executeSet(statements);
    },

    /**
     * Write rows projected from a record still in the outbox. Each is stored
     * with `_pending` set to `recordUuid`, in the data and in the column, so
     * readers can mark it and the store can find it again.
     * Overwrites by pk, so re-projecting after an edit just replaces them.
     */
    async putProvisional(view, rows, recordUuid, pkColumn = 'uuid') {
      if (!rows?.length) return;
      parsedCache.delete(view);
      await db.executeSet(
        rows.map((row) => ({
          statement: 'INSERT OR REPLACE INTO view_rows (view, pk, data, pending) VALUES (?, ?, ?, ?)',
          values: [view, String(row[pkColumn]), JSON.stringify({ ...row, [PENDING_FIELD]: recordUuid }), recordUuid],
        }))
      );
    },

    /**
     * Remove a record's provisional rows from every view: on discard, or once
     * the record has synced and the server's copies are in. Server rows are
     * never touched, even if one has since replaced a provisional row.
     */
    async deleteProvisional(recordUuid) {
      const { values } = await db.query(
        'SELECT DISTINCT view FROM view_rows WHERE pending = ?', [recordUuid]
      );
      for (const r of values) parsedCache.delete(r.view);
      await db.run('DELETE FROM view_rows WHERE pending = ?', [recordUuid]);
    },

    /** Record uuids that still have provisional rows, for tidying after a sync. */
    async provisionalRecords() {
      const { values } = await db.query(
        'SELECT DISTINCT pending FROM view_rows WHERE pending IS NOT NULL', []
      );
      return values.map((r) => r.pending);
    },

    async getMeta(view) {
      const { values } = await db.query(
        'SELECT synced_at_xid, synced_at FROM view_meta WHERE view = ?', [view]
      );
      if (!values.length) return null;
      return { syncedAtXid: values[0].synced_at_xid, syncedAt: values[0].synced_at };
    },

    /**
     * `getMeta` for many views in one query. The poll needs the watermark of
     * every mirrored view each tick, and reading them one at a time cost ~60
     * native bridge round trips every 30 s (seen on the iPad, 2026-10-11).
     * Views never synced have no row and are absent from the result.
     */
    async getMetaMany(views) {
      const out = new Map();
      const CHUNK = 500; // same bound-parameter limit as deleteRows
      for (let i = 0; i < views.length; i += CHUNK) {
        const chunk = views.slice(i, i + CHUNK);
        // eslint-disable-next-line no-await-in-loop -- one chunk in practice
        const { values } = await db.query(
          `SELECT view, synced_at_xid, synced_at FROM view_meta WHERE view IN (${chunk.map(() => '?').join(',')})`,
          chunk
        );
        for (const r of values) out.set(r.view, { syncedAtXid: r.synced_at_xid, syncedAt: r.synced_at });
      }
      return out;
    },

    async setMeta(view, meta) {
      await db.run(
        'INSERT INTO view_meta (view, synced_at_xid, synced_at) VALUES (?, ?, ?) '
        + 'ON CONFLICT(view) DO UPDATE SET synced_at_xid = excluded.synced_at_xid, synced_at = excluded.synced_at',
        [view, meta.syncedAtXid, meta.syncedAt]
      );
    },

    async getSyncMeta(key) {
      const { values } = await db.query('SELECT value FROM sync_meta WHERE key = ?', [key]);
      return values.length ? values[0].value : null;
    },

    async setSyncMeta(key, value) {
      await db.run(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) '
        + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, value]
      );
    },

    /**
     * "Delete offline data": everything that is a copy of the server.
     * Deliberately NOT the outbox, which holds records the server has not
     * got yet; deleting those would lose fieldwork.
     */
    async clear() {
      parsedCache.clear();
      await db.executeSet([
        { statement: 'DELETE FROM view_rows', values: [] },
        { statement: 'DELETE FROM view_meta', values: [] },
        { statement: 'DELETE FROM sync_meta', values: [] },
        { statement: 'DELETE FROM media', values: [] },
      ]);
      await compact();
    },

    compact,

    /** Where the database's bytes actually went — for the Settings readout and `window.__offlineDb`. */
    async stats() {
      const pragma = async (name) => {
        const { values } = await db.query(`PRAGMA ${name}`);
        return Number(Object.values(values?.[0] ?? {})[0] ?? 0);
      };
      const [pageCount, pageSize, freeCount] = await Promise.all([
        pragma('page_count'), pragma('page_size'), pragma('freelist_count'),
      ]);
      const { values = [] } = await db.query(
        'SELECT view, count(*) AS row_count, sum(length(data)) AS bytes '
        + 'FROM view_rows GROUP BY view ORDER BY bytes DESC'
      );
      return {
        fileBytes: pageCount * pageSize,
        freeBytes: freeCount * pageSize,
        byView: values.map((r) => ({ view: r.view, rows: Number(r.row_count), bytes: Number(r.bytes) })),
      };
    },
  };
}
