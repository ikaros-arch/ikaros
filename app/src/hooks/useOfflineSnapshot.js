/**
 * React view of the offline snapshot (native only — see `offline/offlineStore.js`).
 * Thin wrapper over `offline/snapshot.js` and `offline/mediaPrefetch.js`: this
 * hook owns UI state (status, progress, estimate, error), the pure functions
 * own the actual logic.
 *
 * Photos are a separate, opt-in step after the data: a trench's thumbnails are
 * ~69 MB and a whole project ~0.5 GB (measured 2026-10-03), against a few MB of
 * rows. Data is always worth having offline; photos are a deliberate choice.
 */
import { useCallback, useEffect, useState } from 'react';
import { useKeycloak } from '@react-keycloak/web';
import { isNativeApp } from 'helpers/platform';
import { useStore } from '@/stores/store';
import {
  getOfflineRowStore, getOfflineMediaStore, getOfflineMediaCache, ensureMediaIndex,
  exposeOfflineDbTools, getOutbox,
} from '@/offline/offlineStore';
import { estimateSnapshotSize, getLastSyncedAt } from '@/offline/snapshot';
import { runSyncCycle } from '@/offline/syncCycle';
import { replayOutboxItem } from 'services/query';
import { OFFLINE_VIEW_NAMES } from '@/offline/manifest';
import { photosToCache, prefetchThumbnails, PHOTO_VIEWS, THUMB_SIZE } from '@/offline/mediaPrefetch';
import { noteMediaCached } from '@/offline/mediaIndex';
import { clearWebCache, webCacheBytes } from '@/offline/webCache';
import { iiifBase } from 'helpers/iiif';

const IDLE = {
  status: 'idle', progress: null, estimateBytes: null, estimatePhotos: null, lastSyncedAt: null,
};

export function useOfflineSnapshot() {
  const native = isNativeApp();
  const domain = useStore((state) => state.env.domainName);
  const { keycloak } = useKeycloak();
  const [state, setState] = useState(IDLE);
  const [includePhotos, setIncludePhotos] = useState(false);
  const [mediaBytes, setMediaBytes] = useState(null);
  const [dbBytes, setDbBytes] = useState(null);
  const [webCache, setWebCache] = useState(null);
  const [error, setError] = useState(null);

  const refreshMediaUsage = useCallback(async () => {
    if (!native) return;
    try {
      const store = await getOfflineMediaStore();
      setMediaBytes(await store.totalBytes());
    } catch {
      setMediaBytes(null); // nothing prepared yet
    }
    try {
      // The file on disk, not the sum of the rows: the gap between the two is
      // the thing that made "Delete offline data" look like it freed nothing.
      const { fileBytes } = await (await getOfflineRowStore()).stats();
      setDbBytes(fileBytes);
    } catch {
      setDbBytes(null);
    }
    setWebCache(await webCacheBytes());
  }, [native]);

  useEffect(() => { refreshMediaUsage(); }, [refreshMediaUsage]);

  // What the device already holds. Without this the card started every visit
  // at "never synced" — "Prepare for offline" — and only knew better after an
  // Update in the same visit (reported 2026-10-11).
  useEffect(() => {
    if (!native) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const syncedAt = await getLastSyncedAt(await getOfflineRowStore());
        if (!cancelled && syncedAt) setState((s) => (s.lastSyncedAt ? s : { ...s, lastSyncedAt: syncedAt }));
      } catch {
        // No database yet: "Prepare for offline" is right.
      }
    })();
    return () => { cancelled = true; };
  }, [native]);

  /**
   * Attach `__offlineDb.audit()` — "does the cache match the server?", the
   * only check that catches Phase I.3's silent failure mode (see
   * `offline/deltaAudit.js`). It is registered here rather than beside the
   * other `__offlineDb` methods in `offline/offlineStore.js` because
   * `deltaAudit` reaches `services/query`, which imports `offlineStore`:
   * putting it there closes an import cycle. This hook is a leaf, so it is
   * safe. Downloads whole views, so pass a subset to narrow it —
   * `__offlineDb.audit(['list_bags'])`.
   */
  useEffect(() => {
    if (!native) return;
    exposeOfflineDbTools({
      // The manifest list, so a console session can batch an audit without
      // importing anything (the bundle filename is hashed, so there is no
      // stable module path to import from a device console).
      views: () => [...OFFLINE_VIEW_NAMES],
      audit: async (views) => {
        const { auditDelta, formatAudit } = await import('@/offline/deltaAudit');
        const rowStore = await getOfflineRowStore();
        const result = await auditDelta({
          rowStore,
          ...(views ? { views } : {}),
          // Log per view as it lands. Auditing all 66 downloads ~441 MB and
          // can still run the device out of memory, and a run that dies
          // having printed nothing tells you neither how far it got nor
          // which view was too big.
          onView: (v) => {
            const summary = v.error
              ? v.error
              : `${v.ok ? 'ok' : 'DIFFERS'} cached ${v.cached} / server ${v.server}`
                + (v.ok ? '' : ` — missing ${v.missingCount}, extra ${v.extraCount}, stale ${v.staleCount}`);
            // eslint-disable-next-line no-console -- read in a device console
            console.log(`audit ${v.view}: ${summary}`);
          },
        });
        // eslint-disable-next-line no-console -- the point is to read this in a device console
        console.log(formatAudit(result));
        return result;
      },
    });
  }, [native]);

  const estimate = useCallback(async () => {
    setError(null);
    setState((s) => ({ ...s, status: 'estimating' }));
    try {
      const { totalBytes, rowCountByView } = await estimateSnapshotSize(OFFLINE_VIEW_NAMES);
      const photos = Object.keys(PHOTO_VIEWS).reduce((n, view) => n + (rowCountByView[view] ?? 0), 0);
      setState((s) => ({ ...s, status: 'idle', estimateBytes: totalBytes, estimatePhotos: photos }));
      return { totalBytes, photos };
    } catch (e) {
      setError(e);
      setState((s) => ({ ...s, status: 'idle' }));
      throw e;
    }
  }, []);

  const prepare = useCallback(async () => {
    setError(null);
    setState((s) => ({ ...s, status: 'syncing', progress: { phase: 'start', done: 0, total: 0 } }));
    try {
      const rowStore = await getOfflineRowStore();
      // Send the outbox, sync, tidy, check duplicates — the same cycle as
      // the sync queue's *Sync now* (offline/syncCycle.js).
      const { result } = await runSyncCycle({
        rowStore,
        outbox: await getOutbox(),
        send: replayOutboxItem,
        hasSession: () => Boolean(keycloak?.token) && !keycloak?.offlineSession,
        onProgress: (p) => setState((s) => ({ ...s, progress: p })),
      });

      if (includePhotos) {
        setState((s) => ({ ...s, status: 'photos', progress: { phase: 'start', downloaded: 0, total: 0 } }));
        const mediaStore = await getOfflineMediaStore();
        await prefetchThumbnails({
          photos: await photosToCache(rowStore),
          cache: getOfflineMediaCache(),
          mediaStore: {
            ...mediaStore,
            record: async (entry) => {
              await mediaStore.record(entry);
              noteMediaCached(entry.key); // visible without a reload
            },
          },
          urlFor: (p) => `${iiifBase(domain, p.subtype)}/${encodeURIComponent(p.filename)}/full/${THUMB_SIZE}/0/default.jpg`,
          onProgress: (p) => setState((s) => ({ ...s, progress: p })),
        });
        await refreshMediaUsage();
        await ensureMediaIndex();
      }

      await refreshMediaUsage();
      setState((s) => ({ ...s, status: 'idle', progress: null, lastSyncedAt: result.syncedAt }));
      return result;
    } catch (e) {
      setError(e);
      setState((s) => ({ ...s, status: 'idle', progress: null }));
      throw e;
    }
  }, [includePhotos, domain, refreshMediaUsage, keycloak]);

  const clear = useCallback(async () => {
    setError(null);
    try {
      const rowStore = await getOfflineRowStore();
      await rowStore.clear();
      // The thumbnail files live outside the database, so clearing rows alone would
      // leave hundreds of MB on the device with nothing pointing at them.
      const mediaStore = await getOfflineMediaStore();
      await mediaStore.clear();
      await getOfflineMediaCache().clear();
      // WKWebView's own HTTP cache: not ours to fill, but it is where every
      // IIIF image viewed online ends up, and the user sees one disk figure.
      await clearWebCache();
      setState(IDLE);
      setMediaBytes(0);
      await refreshMediaUsage();
    } catch (e) {
      setError(e);
      throw e;
    }
  }, [refreshMediaUsage]);

  return {
    native, ...state, error, mediaBytes, dbBytes, webCache, includePhotos, setIncludePhotos, estimate, prepare, clear,
  };
}
