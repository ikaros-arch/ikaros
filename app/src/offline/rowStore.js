/**
 * The offline row store's contract. One implementation here (in-memory, for
 * tests and as the interim browser backend); the native one (Step 3) is
 * `sqliteRowStore.js`, same shape, so `plan.js`/`services/query.jsx` don't
 * care which is behind it.
 *
 * A view is mirrored either wholly or row by row:
 *
 *  - `replaceView` swaps its entire row set in one call. This was the only
 *    option in Phase I.1, because `api.offline_freshness` reports change at
 *    view granularity (see the Step 1 note on why: avoiding a row-level CDC
 *    dependency for a read-only cache). It remains the path for a view the
 *    server reports as wholly changed.
 *  - `upsertRows`/`deleteRows` apply a row-level delta, which is what
 *    `api.offline_delta` (Phase I.3, migration 063) reports. `deleteRows` is
 *    also the mechanism by which a record deleted on the web disappears
 *    offline — before I.3 there was none, which is the open item in I.1
 *    Step 7.
 *
 * @typedef {Object} RowStore
 * @property {(view: string) => object[]} getRows
 * @property {(view: string, limit: number, offset?: number) => object[]} getRowsPage  one page, in pk order, bypassing any parsed-row cache
 * @property {(view: string, rows: object[]) => void} replaceView  replaces the server rows; provisional rows stay
 * @property {(view: string, rows: object[], pk?: string) => void} upsertRows  add or replace rows by pk, leaving the rest alone
 * @property {(view: string, pks: string[]) => void} deleteRows  drop rows by pk; unknown pks are ignored
 * @property {(view: string, rows: object[], recordUuid: string, pk?: string) => void} putProvisional
 *   write rows projected from a record still in the outbox, marked `_pending: recordUuid` (Phase I.2)
 * @property {(recordUuid: string) => void} deleteProvisional  drop that record's provisional rows from every view
 * @property {() => string[]} provisionalRecords  record uuids that still have provisional rows
 * @property {(view: string) => OfflineViewMeta|null} getMeta
 * @property {(views: string[]) => Map<string, OfflineViewMeta>} getMetaMany  one read for many views; views never synced are absent
 * @property {(view: string, meta: OfflineViewMeta) => void} setMeta
 * @property {(key: string) => string|null} getSyncMeta  snapshot-wide values, e.g. the scope it was captured under
 * @property {(key: string, value: string) => void} setSyncMeta
 * @property {() => void} clear
 * @property {() => Promise<void>} compact   reclaim freed space (a no-op without a file behind it)
 * @property {() => Promise<{fileBytes: number, freeBytes: number, byView: object[]}>} stats
 *
 * @typedef {Object} OfflineViewMeta
 * @property {number} syncedAtXid   the `since_xid` this view was last refreshed against
 * @property {string} syncedAt      ISO timestamp, for the "data as of …" UI
 */

import { PENDING_FIELD } from './provisional';

/**
 * Rows are held keyed by pk, `Map<view, Map<pk, row>>`, mirroring the SQLite
 * store's `PRIMARY KEY (view, pk)`. That matters for more than tidiness:
 *
 *  - It makes `upsertRows` O(rows being written) rather than O(whole view).
 *    A streamed whole refetch calls it once per 1,000-row page, so the array
 *    version was quadratic — 300 pages of a 300k-row view took long enough
 *    to look like a hang.
 *  - It deduplicates by pk exactly as `INSERT OR REPLACE` does. The array
 *    version let a view hold two rows with the same pk, which the real store
 *    cannot, and a test duly came to depend on that — asserting 300,000 rows
 *    stored where SQLite would have kept 1,000.
 *
 * Iteration order is insertion order, so a delta appends new rows rather
 * than reshuffling. Callers must not rely on that: the SQLite store returns
 * pk order, and anything that cares applies its own `order=` through
 * `postgrest.js`.
 *
 * @returns {RowStore}
 */
export function createInMemoryRowStore() {
  const rows = new Map(); // view -> Map<pk, row>
  const meta = new Map();
  const syncMeta = new Map();
  const viewMap = (view) => {
    if (!rows.has(view)) rows.set(view, new Map());
    return rows.get(view);
  };
  return {
    getRows: (view) => [...(rows.get(view)?.values() ?? [])],

    getRowsPage: (view, limit, offset = 0) => (
      [...(rows.get(view)?.values() ?? [])].slice(offset, offset + limit)
    ),

    // Keeps provisional rows, as the SQLite store does (see its replaceView).
    replaceView: (view, viewRows, pk = 'uuid') => {
      const kept = [...(rows.get(view) ?? new Map())].filter(([, r]) => r[PENDING_FIELD]);
      rows.set(view, new Map([...kept, ...viewRows.map((r) => [String(r[pk]), r])]));
    },

    putProvisional: (view, viewRows, recordUuid, pk = 'uuid') => {
      const map = viewMap(view);
      for (const row of viewRows) map.set(String(row[pk]), { ...row, [PENDING_FIELD]: recordUuid });
    },

    deleteProvisional: (recordUuid) => {
      for (const map of rows.values()) {
        for (const [id, row] of map) if (row[PENDING_FIELD] === recordUuid) map.delete(id);
      }
    },

    provisionalRecords: () => {
      const ids = new Set();
      for (const map of rows.values()) for (const row of map.values()) if (row[PENDING_FIELD]) ids.add(row[PENDING_FIELD]);
      return [...ids];
    },

    upsertRows: (view, viewRows, pk = 'uuid') => {
      const map = viewMap(view);
      for (const row of viewRows) map.set(String(row[pk]), row);
    },

    deleteRows: (view, pks) => {
      if (!pks?.length) return;
      const map = viewMap(view);
      for (const id of pks) map.delete(String(id));
    },

    getMeta: (view) => meta.get(view) ?? null,
    getMetaMany: (views) => new Map(views.filter((v) => meta.has(v)).map((v) => [v, meta.get(v)])),
    setMeta: (view, m) => { meta.set(view, m); },
    getSyncMeta: (key) => syncMeta.get(key) ?? null,
    setSyncMeta: (key, value) => { syncMeta.set(key, value); },
    clear: () => { rows.clear(); meta.clear(); syncMeta.clear(); },
    compact: async () => {},
    stats: async () => ({
      fileBytes: 0,
      freeBytes: 0,
      byView: [...rows].map(([view, map]) => ({
        view, rows: map.size, bytes: JSON.stringify([...map.values()]).length,
      })),
    }),
  };
}
