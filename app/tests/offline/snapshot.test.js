/**
 * `request`/`requestRaw` here are generic fakes shaped like `makeRequest`/
 * `makeRequestRaw` (method, query-string) => data / {headers}, not a real
 * PostgREST server — this proves `snapshot.js`'s own orchestration (which
 * views take a row-level delta and which are refetched whole, watermark
 * handling, pagination, progress), which is what this repo's code actually
 * owns. The real HTTP contract (the RPC functions, `Content-Range`) was
 * verified against the live database — see the project note: Phase I.1
 * Steps 0-1 for the watermark/freshness pair, Phase I.3 for
 * `api.offline_delta`.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  fetchWatermark, fetchDelta, fetchAllRows, fetchRowsByPk, probeView,
  estimateSnapshotSize, prepareSnapshot, getLastSyncedAt, snapshotKey, addedViews,
} from '../../src/offline/snapshot';
import { createInMemoryRowStore } from '../../src/offline/rowStore';
import { OFFLINE_VIEW_NAMES } from '../../src/offline/manifest';
import { NEVER_SYNCED, DEFAULT_BYTES_PER_ROW, UUIDS_PER_REQUEST } from '../../src/offline/plan';

describe('fetchWatermark', () => {
  it('calls the RPC and unwraps the single-row result', async () => {
    const request = vi.fn(async () => [{ since_xid: 42, server_time: '2026-10-02T00:00:00Z' }]);
    expect(await fetchWatermark(request)).toEqual({ sinceXid: 42, serverTime: '2026-10-02T00:00:00Z' });
    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_sync_watermark', {});
  });
});

describe('fetchDelta', () => {
  it('posts the view names and since_xid, and returns the raw array', async () => {
    const rows = [{ view_name: 'list_bags', mode: 'rows', touched: ['b1'], deleted: null }];
    const request = vi.fn(async () => rows);
    expect(await fetchDelta(['list_bags'], 7, request)).toBe(rows);
    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_delta', {
      p_views: ['list_bags'], p_since_xid: 7,
    });
  });
});

describe('fetchAllRows', () => {
  it('fetches one page when the result is smaller than the page size', async () => {
    const request = vi.fn(async () => [{ uuid: '1' }]);
    expect(await fetchAllRows('list_bags', 'uuid', request)).toEqual([{ uuid: '1' }]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('pages until a short page signals the end', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ uuid: String(i) }));
    const request = vi.fn(async (method, query) => (query.includes('offset=0') ? full : [{ uuid: 'last' }]));
    const rows = await fetchAllRows('list_bags', 'uuid', request);
    expect(rows).toHaveLength(1001);
    expect(request).toHaveBeenNthCalledWith(1, 'get', 'list_bags?order=uuid&limit=1000&offset=0');
    expect(request).toHaveBeenNthCalledWith(2, 'get', 'list_bags?order=uuid&limit=1000&offset=1000');
  });
});

describe('fetchRowsByPk', () => {
  it('asks for exactly the named rows in one request when they fit', async () => {
    const request = vi.fn(async () => [{ uuid: 'a' }, { uuid: 'b' }]);
    expect(await fetchRowsByPk('list_bags', 'uuid', ['a', 'b'], request)).toHaveLength(2);
    expect(request).toHaveBeenCalledWith('get', 'list_bags?uuid=in.(a,b)');
  });

  // The URL limit is real: measured 2026-10-03, ~1.9 KB is fine and ~3.7 KB returns 502.
  it('chunks past UUIDS_PER_REQUEST so no URL exceeds the API limit', async () => {
    const ids = Array.from({ length: UUIDS_PER_REQUEST + 5 }, (_, i) => `id${i}`);
    const request = vi.fn(async () => [{ uuid: 'x' }]);
    await fetchRowsByPk('list_bags', 'uuid', ids, request);
    expect(request).toHaveBeenCalledTimes(2);
    const [, firstQuery] = request.mock.calls[0];
    expect(firstQuery.match(/,/g)).toHaveLength(UUIDS_PER_REQUEST - 1);
  });

  it('uses the view’s own pk column, not uuid', async () => {
    const request = vi.fn(async () => []);
    await fetchRowsByPk('list_terms', 'type', ['fabric'], request);
    expect(request).toHaveBeenCalledWith('get', 'list_terms?type=in.(fabric)');
  });

  it('makes no request for an empty pk list', async () => {
    const request = vi.fn(async () => []);
    expect(await fetchRowsByPk('list_bags', 'uuid', [], request)).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });
});

describe('probeView', () => {
  it('parses a normal Content-Range total', async () => {
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '0-0/1234' }, data: [] }));
    expect((await probeView('list_bags', requestRaw)).count).toBe(1234);
    expect(requestRaw).toHaveBeenCalledWith(
      'get', 'list_bags?order=uuid&limit=25', {}, { Prefer: 'count=exact' }
    );
  });

  // The sample must be ordered by pk, not left in physical order — that is
  // what keeps it unbiased on skewed views (see probeView's docstring:
  // edit_bag_pottery read ~5x low without it).
  it('orders the sample by the given pk column', async () => {
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '0-0/82' }, data: [] }));
    await probeView('list_terms', requestRaw, 25, 'type');
    expect(requestRaw).toHaveBeenCalledWith(
      'get', 'list_terms?order=type&limit=25', {}, { Prefer: 'count=exact' }
    );
  });

  // A count-only probe must not make the server sort a whole view to return
  // zero rows.
  it('does not order when it is only counting', async () => {
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '*/900' }, data: [] }));
    expect((await probeView('list_bags', requestRaw, 0)).count).toBe(900);
    expect(requestRaw).toHaveBeenCalledWith(
      'get', 'list_bags?limit=0', {}, { Prefer: 'count=exact' }
    );
  });

  it('parses the "*/N" form PostgREST uses when no rows are returned', async () => {
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '*/7' }, data: [] }));
    expect((await probeView('list_bags', requestRaw)).count).toBe(7);
  });

  it('is 0 when the header is missing', async () => {
    const requestRaw = vi.fn(async () => ({ headers: {}, data: [] }));
    expect((await probeView('list_bags', requestRaw)).count).toBe(0);
  });

  it('measures bytes per row from the sample rows', async () => {
    const rows = [{ uuid: 'a', note: 'x'.repeat(100) }, { uuid: 'b', note: 'y'.repeat(100) }];
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '0-1/500' }, data: rows }));
    const { bytesPerRow } = await probeView('list_bags', requestRaw);
    expect(bytesPerRow).toBe(Math.round(JSON.stringify(rows).length / 2));
    expect(bytesPerRow).toBeGreaterThan(100);
  });

  it('has no row size to report when the sample is empty', async () => {
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '*/0' }, data: [] }));
    expect((await probeView('list_bags', requestRaw)).bytesPerRow).toBeNull();
  });
});

describe('estimateSnapshotSize', () => {
  it('multiplies each view’s count by its own measured row size', async () => {
    const requestRaw = vi.fn(async (method, query) => {
      const fat = query.startsWith('edit_bag_pottery');
      return {
        headers: { 'content-range': `*/${fat ? 10 : 100}` },
        data: fat ? [{ a: 'x'.repeat(996) }] : [{ a: 'y'.repeat(6) }],
      };
    });
    const { perView } = await estimateSnapshotSize(['edit_bag_pottery', 'list_phases'], requestRaw);
    expect(perView.edit_bag_pottery).toBeGreaterThan(perView.list_phases);
  });

  it('falls back to the default row size for a view with no rows to sample', async () => {
    const requestRaw = vi.fn(async () => ({ headers: { 'content-range': '*/4' }, data: [] }));
    const { perView } = await estimateSnapshotSize(['list_phases'], requestRaw);
    expect(perView.list_phases).toBe(4 * DEFAULT_BYTES_PER_ROW);
  });

  it('returns the per-view row counts too, so the photo count costs no extra requests', async () => {
    const requestRaw = vi.fn(async (method, query) => ({
      headers: { 'content-range': `*/${query.startsWith('list_photo_bag') ? 12 : 0}` }, data: [],
    }));
    const { rowCountByView } = await estimateSnapshotSize(['list_photo_bag', 'list_phases'], requestRaw);
    expect(rowCountByView.list_photo_bag).toBe(12);
  });
});

describe('prepareSnapshot', () => {
  /**
   * A request fake modelling both fetch paths: a paged whole-view GET, and a
   * `pk=in.(…)` delta fetch, which only returns the rows actually asked for
   * (so "requested but not returned" can be exercised).
   */
  function makeRequestFake({ newXid = 100, delta = {}, rowsByView = {} } = {}) {
    return vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: newXid, server_time: '2026-10-02T00:00:00Z' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({
          view_name: v,
          mode: delta[v]?.mode ?? 'none',
          touched: delta[v]?.touched ?? null,
          deleted: delta[v]?.deleted ?? null,
          unaudited_tables: null,
        }));
      }
      const view = query.split('?')[0];
      const rows = rowsByView[view] ?? [];
      const byPk = /\?(\w+)=in\.\(([^)]*)\)/.exec(query);
      if (byPk) {
        const ids = byPk[2].split(',');
        return rows.filter((r) => ids.includes(String(r[byPk[1]])));
      }
      // Honour offset: a fake that ignores it and returns a full page every
      // time never satisfies fetchPages' "short page ends the view" rule, so
      // any view of exactly ROWS_PER_PAGE rows would page forever.
      const offset = Number(/offset=(\d+)/.exec(query)?.[1] ?? 0);
      return rows.slice(offset, offset + 1000);
    });
  }

  /** A row store that looks like it synced before, with `rows` cached for `view`. */
  async function seedSynced(view, rows, xid = 200) {
    const rowStore = createInMemoryRowStore();
    for (const v of OFFLINE_VIEW_NAMES) {
      // eslint-disable-next-line no-await-in-loop
      await rowStore.setMeta(v, { syncedAtXid: xid, syncedAt: 'x' });
    }
    await rowStore.setSyncMeta('snapshot', snapshotKey());
    await rowStore.replaceView(view, rows);
    return rowStore;
  }

  /** Enough cached rows that a small delta is cheaper than a whole refetch. */
  const manyRows = (n, prefix = 'b') => Array.from({ length: n }, (_, i) => ({ uuid: `${prefix}${i}` }));

  it('upserts only the named rows, leaving the rest of the view alone', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(2000));
    const request = makeRequestFake({
      delta: { list_bags: { mode: 'rows', touched: ['b7'] } },
      rowsByView: { list_bags: [{ uuid: 'b7', identifier: 'CHANGED' }] },
    });
    const result = await prepareSnapshot({ rowStore, request });

    expect(result.upserted).toEqual(['list_bags']);
    expect(result.refetched).toEqual([]);
    const rows = await rowStore.getRows('list_bags');
    expect(rows).toHaveLength(2000);
    expect(rows.find((r) => r.uuid === 'b7')).toEqual({ uuid: 'b7', identifier: 'CHANGED' });
    expect(request).toHaveBeenCalledWith('get', 'list_bags?uuid=in.(b7)');
  });

  // #55: a new check-in's uuid is in no column of list_crates, so the delta
  // never names a crate row, though its bag count has changed.
  it('refetches the crate counts whole when a check-in arrived, though the delta did not name them', async () => {
    const rowStore = await seedSynced('list_crates', [{ uuid: 'c1', bag_count: 0 }]);
    await rowStore.replaceView('list_checkins', manyRows(2000, 'k'));
    const request = makeRequestFake({
      delta: { list_checkins: { mode: 'rows', touched: ['knew'] } },
      rowsByView: {
        list_checkins: [{ uuid: 'knew', crate: 'c1' }],
        list_crates: [{ uuid: 'c1', bag_count: 1 }],
      },
    });
    const result = await prepareSnapshot({ rowStore, request });

    expect(result.refetched).toEqual(expect.arrayContaining(['list_crates', 'list_locations']));
    expect(await rowStore.getRows('list_crates')).toEqual([{ uuid: 'c1', bag_count: 1 }]);
  });

  it('applies deletions with no fetch at all', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(2000));
    const request = makeRequestFake({ delta: { list_bags: { mode: 'rows', touched: [], deleted: ['b3'] } } });
    await prepareSnapshot({ rowStore, request });

    const rows = await rowStore.getRows('list_bags');
    expect(rows).toHaveLength(1999);
    expect(rows.find((r) => r.uuid === 'b3')).toBeUndefined();
    expect(request).not.toHaveBeenCalledWith('get', expect.stringContaining('list_bags?uuid=in.'));
  });

  /**
   * The server's `deleted` only covers rows whose base record was deleted. A
   * row can also leave a view by failing its own WHERE clause, which the
   * server cannot see — and with an unscoped mirror there is no scope filter
   * left to explain a short response, so "asked and not returned" means gone.
   */
  it('treats requested-but-not-returned rows as gone from the view', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(2000));
    const request = makeRequestFake({
      delta: { list_bags: { mode: 'rows', touched: ['b1', 'b2'] } },
      rowsByView: { list_bags: [{ uuid: 'b2', identifier: 'still here' }] }, // b1 withheld
    });
    await prepareSnapshot({ rowStore, request });

    const rows = await rowStore.getRows('list_bags');
    expect(rows.find((r) => r.uuid === 'b1')).toBeUndefined();
    expect(rows.find((r) => r.uuid === 'b2')).toEqual({ uuid: 'b2', identifier: 'still here' });
    expect(rows).toHaveLength(1999);
  });

  it('refetches the view whole when the server says whole (binding, not advisory)', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(2000));
    const request = makeRequestFake({
      delta: { list_bags: { mode: 'whole' } },
      rowsByView: { list_bags: [{ uuid: 'only' }] },
    });
    const result = await prepareSnapshot({ rowStore, request });

    expect(result.refetched).toEqual(['list_bags']);
    expect(await rowStore.getRows('list_bags')).toEqual([{ uuid: 'only' }]);
    expect(request).toHaveBeenCalledWith('get', 'list_bags?order=uuid&limit=1000&offset=0');
  });

  /**
   * `mode: 'rows'` is advisory — the server has no idea how many rows the
   * device holds. Fetching 1,200 rows by pk is 30 requests; refetching a
   * 2,000-row view is 2. See planFromDelta.
   */
  it('overrules an advisory rows mode when by-pk would cost more round trips', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(2000));
    const touched = manyRows(1200).map((r) => r.uuid);
    const request = makeRequestFake({
      delta: { list_bags: { mode: 'rows', touched } },
      rowsByView: { list_bags: [{ uuid: 'refetched-whole' }] },
    });
    const result = await prepareSnapshot({ rowStore, request });

    expect(result.refetched).toEqual(['list_bags']);
    expect(result.upserted).toEqual([]);
    expect(await rowStore.getRows('list_bags')).toEqual([{ uuid: 'refetched-whole' }]);
  });

  // A synced view holding no rows: whole costs one request, which no by-pk
  // delta can beat, so it is fetched whole. (A never-synced *snapshot* skips
  // the delta entirely — see above.)
  it('fetches whole when a synced view has no cached rows', async () => {
    const rowStore = await seedSynced('list_bags', []);
    const request = makeRequestFake({
      delta: { list_bags: { mode: 'rows', touched: ['b1'] } },
      rowsByView: { list_bags: [{ uuid: 'b1' }] },
    });
    const result = await prepareSnapshot({ rowStore, request });
    expect(result.refetched).toEqual(['list_bags']);
    expect(result.upserted).toEqual([]);
  });

  it('does nothing but advance the watermark when nothing changed', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(10));
    const request = makeRequestFake({ newXid: 777 });
    const result = await prepareSnapshot({ rowStore, request });

    expect(result.refetched).toEqual([]);
    expect(result.upserted).toEqual([]);
    expect((await rowStore.getMeta('list_bags')).syncedAtXid).toBe(777);
  });

  it('advances every manifest view\'s watermark to the new xid, not just the changed ones', async () => {
    const rowStore = createInMemoryRowStore();
    const request = makeRequestFake({ newXid: 555, delta: { list_bags: { mode: 'whole' } } });
    await prepareSnapshot({ rowStore, request });

    for (const view of OFFLINE_VIEW_NAMES) {
      // eslint-disable-next-line no-await-in-loop
      expect((await rowStore.getMeta(view)).syncedAtXid).toBe(555);
    }
  });

  it('uses the lowest existing per-view watermark as "since", not NEVER_SYNCED, once a prior sync has happened', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(10));
    await rowStore.setMeta('list_terms', { syncedAtXid: 50, syncedAt: 'x' }); // the straggler
    const request = makeRequestFake({ newXid: 300 });
    await prepareSnapshot({ rowStore, request });

    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_delta', expect.objectContaining({ p_since_xid: 50 }));
  });

  /**
   * With nothing cached, every view must be fetched whole anyway, so the
   * delta is not worth asking for — and asking is expensive: p_since_xid =
   * NEVER_SYNCED means "everything since the beginning of time", which for
   * all 66 views ran past the API proxy's read timeout and surfaced as a
   * bare "Network Error" on the iPad (2026-10-04).
   */
  it('does not call the delta RPC at all when nothing is cached', async () => {
    const rowStore = createInMemoryRowStore();
    const request = makeRequestFake({ rowsByView: { list_bags: [{ uuid: 'b1' }] } });
    const result = await prepareSnapshot({ rowStore, request });

    expect(request).not.toHaveBeenCalledWith('post', 'rpc/offline_delta', expect.anything());
    expect(result.refetched).toEqual(OFFLINE_VIEW_NAMES);
    expect(await rowStore.getRows('list_bags')).toEqual([{ uuid: 'b1' }]);
  });

  it('does not call the delta RPC when a manifest change invalidated the snapshot', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(10));
    await rowStore.setSyncMeta('snapshot', JSON.stringify({ views: [] }));
    const request = makeRequestFake();
    await prepareSnapshot({ rowStore, request });
    expect(request).not.toHaveBeenCalledWith('post', 'rpc/offline_delta', expect.anything());
  });

  /**
   * Phase I.2 WP8 added the four edit_photo_* views. A manifest change used
   * to mean re-downloading the whole ~460 MB mirror on every device; when
   * views are only added, only those are fetched, and the rest carry on.
   */
  it('a manifest that only added views fetches just those, and asks the delta about the rest', async () => {
    const added = ['edit_photo_bag', 'edit_photo_field'];
    const rowStore = createInMemoryRowStore();
    for (const v of OFFLINE_VIEW_NAMES.filter((n) => !added.includes(n))) {
      // eslint-disable-next-line no-await-in-loop
      await rowStore.setMeta(v, { syncedAtXid: 200, syncedAt: 'x' });
    }
    const oldViews = JSON.parse(snapshotKey()).views.filter((v) => !added.includes(v.view));
    await rowStore.setSyncMeta('snapshot', JSON.stringify({ views: oldViews }));
    await rowStore.replaceView('list_bags', manyRows(10));
    const request = makeRequestFake({ newXid: 300, rowsByView: { edit_photo_bag: [{ uuid: 'ph1' }] } });

    await prepareSnapshot({ rowStore, request });

    const deltaCall = request.mock.calls.find(([, q]) => q === 'rpc/offline_delta');
    expect(deltaCall[2].p_since_xid).toBe(200);
    expect(deltaCall[2].p_views).not.toContain('edit_photo_bag');
    const gets = request.mock.calls.map(([, q]) => q.split('?')[0]).filter((v) => !v.startsWith('rpc/'));
    expect(gets).toEqual(expect.arrayContaining(added));
    expect(gets).not.toContain('list_bags'); // not re-downloaded
    expect(await rowStore.getRows('edit_photo_bag')).toEqual([{ uuid: 'ph1' }]);
    expect(await rowStore.getSyncMeta('snapshot')).toBe(snapshotKey());
  });

  it('does call the delta RPC once a prior sync gives it a real watermark', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(10));
    const request = makeRequestFake({ newXid: 300 });
    await prepareSnapshot({ rowStore, request });
    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_delta', expect.objectContaining({ p_since_xid: 200 }));
  });

  it('a failed fetch aborts the sync without recording it as complete', async () => {
    const rowStore = createInMemoryRowStore();
    const request = vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: 9, server_time: 'x' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({ view_name: v, mode: 'whole', touched: null, deleted: null }));
      }
      if (query.startsWith('edit_object_pottery?')) throw new Error('502 Bad Gateway');
      return [];
    });
    await expect(prepareSnapshot({ rowStore, request })).rejects.toThrow('502');
    expect(await rowStore.getMeta('edit_context_asu')).toBeNull();
    expect(await rowStore.getSyncMeta('snapshot')).toBeNull();
  });

  it('reports start/view/done progress', async () => {
    // Seeded, so the plan holds exactly one view — a never-synced store
    // refetches all 66 and the totals would say nothing about progress.
    const rowStore = await seedSynced('list_bags', manyRows(10));
    const request = makeRequestFake({ delta: { list_bags: { mode: 'whole' } } });
    const seen = [];
    await prepareSnapshot({ rowStore, request, onProgress: (p) => seen.push(p) });

    expect(seen[0]).toEqual({ phase: 'start', total: 1 });
    expect(seen).toEqual(expect.arrayContaining([
      expect.objectContaining({ phase: 'view', view: 'list_bags' }),
    ]));
    expect(seen.at(-1)).toEqual({ phase: 'done', total: 1, done: 1 });
  });

  /**
   * 300k rows is past both V8's and JavaScriptCore's argument-count limits,
   * so nothing on this path may spread a whole view into a call.
   *
   * Each page must carry DISTINCT pks. An earlier version of this test
   * served the same 1,000-row page 300 times and asserted 300,000 rows
   * stored, which only held because the in-memory store's `replaceView`
   * kept duplicate pks in an array — the SQLite store would always have
   * collapsed them to 1,000 through `INSERT OR REPLACE`. The assertion was
   * describing the fake, not the product.
   */
  it('stores a very large view without spreading it into a call (regression: "Maximum call stack size exceeded" on device, 2026-10-03)', async () => {
    const pages = 300;
    const request = vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: 1, server_time: 'x' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({
          view_name: v, mode: v === 'list_objects' ? 'whole' : 'none', touched: null, deleted: null,
        }));
      }
      if (query.startsWith('list_objects?')) {
        const offset = Number(/offset=(\d+)/.exec(query)[1]);
        if (offset >= pages * 1000) return [];
        return Array.from({ length: 1000 }, (_, i) => ({ uuid: String(offset + i) }));
      }
      return [];
    });
    const rowStore = createInMemoryRowStore();
    await prepareSnapshot({ rowStore, request });
    expect((await rowStore.getRows('list_objects')).length).toBe(pages * 1000);
  });

  // Memory, not correctness: a full mirror puts views in the cache that are
  // too big to hold in memory as parsed objects, so the whole-view path must
  // hand each page to the store and keep nothing. See fetchPages.
  it('streams a whole refetch into the store page by page, never holding the view', async () => {
    const stored = [];
    const rowStore = createInMemoryRowStore();
    const spy = {
      ...rowStore,
      upsertRows: (view, rows, pk) => { stored.push(rows.length); return rowStore.upsertRows(view, rows, pk); },
    };
    const request = makeRequestFake({
      delta: { list_bags: { mode: 'whole' } },
      rowsByView: { list_bags: Array.from({ length: 1000 }, (_, i) => ({ uuid: `b${i}` })) },
    });
    await prepareSnapshot({ rowStore: spy, request });
    // One call per page, each bounded by the page size — not one call with
    // the whole view.
    expect(stored.length).toBeGreaterThan(0);
    expect(Math.max(...stored)).toBeLessThanOrEqual(1000);
  });

  /**
   * Streaming costs atomicity: an interrupted whole refetch leaves the view
   * half-written. The watermark must therefore not survive it, or the
   * partial view would look current and never heal.
   */
  it('leaves the watermark at NEVER_SYNCED if a whole refetch is interrupted', async () => {
    const rowStore = await seedSynced('list_bags', manyRows(2000));
    const request = vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: 900, server_time: 'x' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({
          view_name: v, mode: v === 'list_bags' ? 'whole' : 'none', touched: null, deleted: null,
        }));
      }
      throw new Error('Network Error');
    });

    await expect(prepareSnapshot({ rowStore, request })).rejects.toThrow('Network Error');
    expect((await rowStore.getMeta('list_bags')).syncedAtXid).toBe(NEVER_SYNCED);
  });
});

describe('getLastSyncedAt', () => {
  it('returns null when nothing has ever synced', async () => {
    expect(await getLastSyncedAt(createInMemoryRowStore(), ['list_bags'])).toBeNull();
  });

  it('returns the most recent syncedAt across the manifest', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.setMeta('list_bags', { syncedAtXid: 1, syncedAt: '2026-10-01T00:00:00Z' });
    await rowStore.setMeta('list_terms', { syncedAtXid: 1, syncedAt: '2026-10-03T00:00:00Z' });
    expect(await getLastSyncedAt(rowStore, ['list_bags', 'list_terms'])).toBe('2026-10-03T00:00:00Z');
  });
});

/**
 * Two callers write the mirror now — the Settings Update button and the
 * background poll — and they live in different components, so no local state
 * coordinates them. Overlap matters because a whole refetch clears a view
 * before streaming it back: a concurrent delta upserting into that gap would
 * leave rows the clearing pass then wipes, with a current watermark on top.
 */
describe('prepareSnapshot concurrency', () => {
  function gatedRequest() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const request = vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: 1, server_time: 'x' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({
          view_name: v, mode: v === 'list_bags' ? 'whole' : 'none', touched: null, deleted: null,
        }));
      }
      if (query.startsWith('list_bags?')) { await gate; return []; }
      return [];
    });
    return { request, release: () => release() };
  }

  // A tick steps aside rather than queueing: staying current is the goal, and
  // a backlog cannot do that better than one fresh tick.
  it('skips a background tick while another sync is running', async () => {
    const rowStore = createInMemoryRowStore();
    const { request, release } = gatedRequest();

    const manual = prepareSnapshot({ rowStore, request });
    const tick = await prepareSnapshot({ rowStore, request, skipIfBusy: true });

    expect(tick).toMatchObject({ skipped: true, refetched: [], upserted: [] });
    release();
    await manual;
  });

  /**
   * The Update button must not silently do nothing, so a user-initiated sync
   * waits its turn instead of being skipped.
   */
  it('makes a user-initiated sync wait rather than skipping it', async () => {
    const rowStore = createInMemoryRowStore();
    const { request, release } = gatedRequest();

    const first = prepareSnapshot({ rowStore, request });
    let secondDone = false;
    const second = prepareSnapshot({ rowStore, request }).then((r) => { secondDone = true; return r; });

    await Promise.resolve();
    expect(secondDone).toBe(false); // still waiting on the first

    release();
    await first;
    const result = await second;
    expect(result.skipped).toBeUndefined();
    expect(secondDone).toBe(true);
  });

  it('releases the guard when a sync fails, so the next one can run', async () => {
    const rowStore = createInMemoryRowStore();
    const failing = vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') throw new Error('502');
      return [];
    });
    await expect(prepareSnapshot({ rowStore, request: failing })).rejects.toThrow('502');

    // Not wedged: a later sync proceeds rather than waiting on a dead promise.
    const ok = vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: 2, server_time: 'x' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({ view_name: v, mode: 'none', touched: null, deleted: null }));
      }
      return [];
    });
    const after = await prepareSnapshot({ rowStore, request: ok });
    expect(after.skipped).toBeUndefined();
  });
});


describe('addedViews', () => {
  const v = (view, pk = 'uuid') => ({ view, pk });

  it('lists the views a new manifest adds', () => {
    expect(addedViews(JSON.stringify({ views: [v('a')] }), [v('a'), v('b'), v('c')])).toEqual(['b', 'c']);
  });

  // These leave rows behind that the delta cannot account for: full refetch.
  it('is null when a view was dropped or its pk changed', () => {
    expect(addedViews(JSON.stringify({ views: [v('a'), v('gone')] }), [v('a'), v('b')])).toBeNull();
    expect(addedViews(JSON.stringify({ views: [v('a', 'uuid')] }), [v('a', 'value'), v('b')])).toBeNull();
  });

  it('is null when nothing was added, or the stored key is unreadable', () => {
    expect(addedViews(JSON.stringify({ views: [v('a')] }), [v('a')])).toBeNull();
    expect(addedViews('not json', [v('a')])).toBeNull();
    expect(addedViews(JSON.stringify({}), [v('a')])).toBeNull();
  });
});
