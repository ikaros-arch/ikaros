/**
 * The audit is the check for Phase I.3's one silent failure mode (a wrong
 * column set in `api.offline_base_columns` making the delta report "nothing
 * changed"), so these tests are mostly about it *detecting* things — a
 * detector that quietly passes is worse than no detector.
 */
import { describe, it, expect, vi } from 'vitest';
import { auditDelta, diffRows, rowHash, formatAudit } from '../../src/offline/deltaAudit';
import { createInMemoryRowStore } from '../../src/offline/rowStore';
import { prepareSnapshot, snapshotKey } from '../../src/offline/snapshot';
import { OFFLINE_VIEW_NAMES } from '../../src/offline/manifest';

describe('rowHash', () => {
  it('makes key order irrelevant', () => {
    expect(rowHash({ b: 1, a: 2 })).toBe(rowHash({ a: 2, b: 1 }));
  });

  // geom_contexts and the photo views carry nested GeoJSON, so a flat key
  // sort would miss a difference nested inside the geometry.
  it('sorts nested objects too, not just the top level', () => {
    expect(rowHash({ geom: { type: 'Point', coordinates: [1, 2] } }))
      .toBe(rowHash({ geom: { coordinates: [1, 2], type: 'Point' } }));
  });

  it('treats array order as meaning', () => {
    expect(rowHash({ a: [1, 2] })).not.toBe(rowHash({ a: [2, 1] }));
  });

  it('separates a changed value', () => {
    expect(rowHash({ a: 'x' })).not.toBe(rowHash({ a: 'y' }));
  });

  // Without the type in the hash, a text column holding "1" would look
  // unchanged against a numeric 1.
  it('separates values that differ only by type', () => {
    expect(rowHash({ a: 1 })).not.toBe(rowHash({ a: '1' }));
  });

  it('separates null from the string "null" and from absence', () => {
    expect(rowHash({ a: null })).not.toBe(rowHash({ a: 'null' }));
    expect(rowHash({ a: null })).not.toBe(rowHash({}));
  });

  // Structural markers, not just concatenated content.
  it('separates nesting from flattening', () => {
    expect(rowHash({ a: { b: 1 } })).not.toBe(rowHash({ a: 1, b: 1 }));
  });

  it('returns a short string regardless of row size', () => {
    const fat = { note: 'x'.repeat(50_000) };
    expect(rowHash(fat).length).toBeLessThan(25);
  });
});

describe('diffRows', () => {
  const cached = [{ uuid: '1', label: 'a' }, { uuid: '2', label: 'b' }];

  it('passes when the cache matches the server', () => {
    const d = diffRows('v', 'uuid', cached, [...cached]);
    expect(d.ok).toBe(true);
    expect([d.missingCount, d.extraCount, d.staleCount]).toEqual([0, 0, 0]);
  });

  it('passes when only key order differs', () => {
    const d = diffRows('v', 'uuid', cached, [{ label: 'a', uuid: '1' }, { label: 'b', uuid: '2' }]);
    expect(d.ok).toBe(true);
  });

  /**
   * The headline case: the row is present with the right pk, but a
   * denormalised column has gone stale. This is what a wrong column set
   * produces, and nothing else in the system would notice it.
   */
  it('detects a row whose denormalised text went stale', () => {
    const d = diffRows('v', 'uuid', cached, [{ uuid: '1', label: 'RENAMED' }, { uuid: '2', label: 'b' }]);
    expect(d.ok).toBe(false);
    expect(d.staleCount).toBe(1);
    expect(d.stale).toEqual(['1']);
    expect(d.missingCount).toBe(0);
  });

  it('detects a row the server has and the cache does not', () => {
    const d = diffRows('v', 'uuid', cached, [...cached, { uuid: '3', label: 'c' }]);
    expect(d.ok).toBe(false);
    expect(d.missing).toEqual(['3']);
  });

  it('detects a row the cache still holds after a delete', () => {
    const d = diffRows('v', 'uuid', cached, [{ uuid: '1', label: 'a' }]);
    expect(d.ok).toBe(false);
    expect(d.extra).toEqual(['2']);
  });

  it('reports counts in full but only a sample of pks', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ uuid: `s${i}` }));
    const d = diffRows('v', 'uuid', [], many, 3);
    expect(d.missingCount).toBe(50);
    expect(d.missing).toHaveLength(3);
  });

  it('honours a non-uuid pk', () => {
    const d = diffRows('list_terms', 'type', [{ type: 'fabric', terms: ['x'] }], [{ type: 'fabric', terms: ['y'] }]);
    expect(d.staleCount).toBe(1);
    expect(d.stale).toEqual(['fabric']);
  });
});

describe('auditDelta', () => {
  const watermark = (xid) => [{ since_xid: xid, server_time: 'x' }];

  function makeRequest({ rowsByView = {}, xids = [10, 10] } = {}) {
    let watermarkCalls = 0;
    return vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') {
        const xid = xids[Math.min(watermarkCalls, xids.length - 1)];
        watermarkCalls += 1;
        return watermark(xid);
      }
      return rowsByView[query.split('?')[0]] ?? [];
    });
  }

  it('passes when every audited view matches', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', [{ uuid: 'b1', identifier: 'A' }]);
    const request = makeRequest({ rowsByView: { list_bags: [{ uuid: 'b1', identifier: 'A' }] } });

    const audit = await auditDelta({ rowStore, views: ['list_bags'], request });
    expect(audit.ok).toBe(true);
    expect(audit.concurrentWrites).toBe(false);
  });

  /**
   * Phase I.2: a bag created offline is in the mirror before the server has
   * it. Counting it as `extra` would make every audit fail while anything is
   * queued, and an audit that cries wolf stops being read.
   */
  it('ignores provisional rows: a record not yet synced is not "extra"', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', [{ uuid: 'b1', identifier: 'A' }]);
    await rowStore.putProvisional('list_bags', [{ uuid: 'new', identifier: '7' }], 'new');
    const request = makeRequest({ rowsByView: { list_bags: [{ uuid: 'b1', identifier: 'A' }] } });

    const audit = await auditDelta({ rowStore, views: ['list_bags'], request });
    expect(audit.ok).toBe(true);
    expect(audit.views[0]).toMatchObject({ cached: 1, extraCount: 0 });
  });

  it('fails and names the view when a cached row is stale', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', [{ uuid: 'b1', bag_category_text: 'Coarse ware' }]);
    const request = makeRequest({
      rowsByView: { list_bags: [{ uuid: 'b1', bag_category_text: 'Coarse Ware (renamed)' }] },
    });

    const audit = await auditDelta({ rowStore, views: ['list_bags'], request });
    expect(audit.ok).toBe(false);
    expect(audit.views[0]).toMatchObject({ view: 'list_bags', staleCount: 1 });
  });

  /**
   * A commit landing mid-audit produces real differences that are not bugs.
   * The audit must say so rather than letting someone chase a phantom.
   */
  it('flags concurrent writes when the watermark moves during the run', async () => {
    const rowStore = createInMemoryRowStore();
    const request = makeRequest({ xids: [10, 11] });
    const audit = await auditDelta({ rowStore, views: ['list_bags'], request });
    expect(audit.concurrentWrites).toBe(true);
  });

  it('audits every manifest view by default', async () => {
    const rowStore = createInMemoryRowStore();
    const audit = await auditDelta({ rowStore, request: makeRequest() });
    expect(audit.views.length).toBeGreaterThan(50);
  });

  it('reports a view that is not in the manifest instead of throwing', async () => {
    const rowStore = createInMemoryRowStore();
    const audit = await auditDelta({ rowStore, views: ['not_a_view'], request: makeRequest() });
    expect(audit.ok).toBe(false);
    expect(audit.views[0].error).toMatch(/manifest/);
  });

  it('reports progress per view', async () => {
    const rowStore = createInMemoryRowStore();
    const seen = [];
    await auditDelta({
      rowStore, views: ['list_bags', 'list_terms'], request: makeRequest(), onProgress: (p) => seen.push(p),
    });
    expect(seen[0]).toEqual({ phase: 'start', total: 2 });
    expect(seen.at(-1)).toEqual({ phase: 'done', total: 2, done: 2 });
  });
});

describe('formatAudit', () => {
  it('says PASS and lists nothing when clean', () => {
    const out = formatAudit({ ok: true, concurrentWrites: false, views: [{ view: 'v', ok: true }] });
    expect(out).toMatch(/^audit PASS/);
    expect(out.split('\n')).toHaveLength(1);
  });

  it('names each differing view with its counts', () => {
    const out = formatAudit({
      ok: false,
      concurrentWrites: false,
      views: [{
        view: 'list_bags', ok: false, cached: 10, server: 11,
        missingCount: 1, extraCount: 0, staleCount: 2, missing: ['m1'], extra: [], stale: ['s1'],
      }],
    });
    expect(out).toMatch(/audit FAIL/);
    expect(out).toMatch(/list_bags: cached 10 \/ server 11/);
    expect(out).toMatch(/stale 2/);
  });

  it('warns when the differences may be live edits', () => {
    const out = formatAudit({ ok: false, concurrentWrites: true, views: [] });
    expect(out).toMatch(/watermark moved/);
  });
});

/**
 * End to end against the real sync path: the audit is only worth having if
 * it catches the scenario it was built for, so build that scenario.
 *
 * Simulated bug: `api.offline_base_columns` under-reports the columns
 * `list_bags` reads, so a vocabulary rename does not intersect them,
 * `api.offline_delta` answers `mode: 'none'`, and the sync legitimately does
 * nothing — while the server's view has in fact changed. That is exactly the
 * attnum-mapping bug migration 062's header documents, and no error is
 * raised anywhere.
 */
describe('auditDelta catches what the delta missed (integration)', () => {
  const CACHED = [{ uuid: 'b1', bag_category_text: 'Coarse ware' }, { uuid: 'b2', bag_category_text: 'Fine ware' }];
  const SERVER = [{ uuid: 'b1', bag_category_text: 'Coarse Ware (renamed)' }, { uuid: 'b2', bag_category_text: 'Fine ware' }];

  /** Reports nothing changed, but serves changed rows on a whole-view GET. */
  function makeBuggyServer() {
    return vi.fn(async (method, query) => {
      if (query === 'rpc/offline_sync_watermark') return [{ since_xid: 500, server_time: 'x' }];
      if (query === 'rpc/offline_delta') {
        return OFFLINE_VIEW_NAMES.map((v) => ({
          view_name: v, mode: 'none', touched: null, deleted: null, unaudited_tables: null,
        }));
      }
      return query.startsWith('list_bags?') ? SERVER : [];
    });
  }

  it('a sync reports success and changes nothing, yet the audit fails', async () => {
    const rowStore = createInMemoryRowStore();
    for (const v of OFFLINE_VIEW_NAMES) {
      // eslint-disable-next-line no-await-in-loop
      await rowStore.setMeta(v, { syncedAtXid: 400, syncedAt: 'x' });
    }
    await rowStore.setSyncMeta('snapshot', snapshotKey());
    await rowStore.replaceView('list_bags', CACHED);

    const request = makeBuggyServer();

    // The sync is "clean": nothing reported changed, so nothing is fetched.
    const sync = await prepareSnapshot({ rowStore, request });
    expect(sync.refetched).toEqual([]);
    expect(sync.upserted).toEqual([]);
    expect(await rowStore.getRows('list_bags')).toEqual(CACHED); // still stale

    // The audit is the only thing that notices.
    const audit = await auditDelta({ rowStore, views: ['list_bags'], request });
    expect(audit.ok).toBe(false);
    const [result] = audit.views;
    expect(result).toMatchObject({ view: 'list_bags', staleCount: 1, missingCount: 0, extraCount: 0 });
    expect(result.stale).toEqual(['b1']);
    expect(formatAudit(audit)).toMatch(/audit FAIL/);
  });

  it('and passes once the stale row is actually synced', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', CACHED);
    // Whatever fixed the column set, the effect is that the row gets applied.
    await rowStore.upsertRows('list_bags', [SERVER[0]]);

    const audit = await auditDelta({ rowStore, views: ['list_bags'], request: makeBuggyServer() });
    expect(audit.ok).toBe(true);
  });
});

describe('auditDelta memory and reporting shape', () => {
  const watermark = () => [{ since_xid: 10, server_time: 'x' }];
  const req = (rowsByView = {}) => vi.fn(async (method, query) => {
    if (query === 'rpc/offline_sync_watermark') return watermark();
    const rows = rowsByView[query.split('?')[0]] ?? [];
    const offset = Number(/offset=(\d+)/.exec(query)?.[1] ?? 0);
    return rows.slice(offset, offset + 1000);
  });

  // `extra` is derived by consuming matched entries, so the reported cached
  // count must be captured before the map is drained.
  it('still reports the cached row count after consuming matches', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', [{ uuid: 'a' }, { uuid: 'b' }]);
    const audit = await auditDelta({
      rowStore, views: ['list_bags'], request: req({ list_bags: [{ uuid: 'a' }, { uuid: 'b' }] }),
    });
    expect(audit.views[0]).toMatchObject({ ok: true, cached: 2, server: 2 });
  });

  it('still finds extra rows once matches are consumed', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', [{ uuid: 'a' }, { uuid: 'gone' }]);
    const audit = await auditDelta({
      rowStore, views: ['list_bags'], request: req({ list_bags: [{ uuid: 'a' }] }),
    });
    expect(audit.views[0]).toMatchObject({ ok: false, cached: 2, extraCount: 1 });
    expect(audit.views[0].extra).toEqual(['gone']);
  });

  // A 66-view run can die partway, so results must be emitted as they land.
  it('reports each view as it completes, not only at the end', async () => {
    const rowStore = createInMemoryRowStore();
    const seen = [];
    await auditDelta({
      rowStore, views: ['list_bags', 'list_terms'], request: req(), onView: (v) => seen.push(v.view),
    });
    expect(seen).toEqual(['list_bags', 'list_terms']);
  });

  // The cached side must be paged, or a big view is materialised whole.
  it('reads the cached side in pages rather than all at once', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView('list_bags', Array.from({ length: 4500 }, (_, i) => ({ uuid: `b${i}` })));
    const calls = [];
    const spy = {
      ...rowStore,
      getRows: () => { throw new Error('audit must not load a whole view'); },
      getRowsPage: (view, limit, offset) => { calls.push([limit, offset]); return rowStore.getRowsPage(view, limit, offset); },
    };
    const audit = await auditDelta({ rowStore: spy, views: ['list_bags'], request: req() });
    expect(calls.length).toBeGreaterThan(1);
    expect(audit.views[0].cached).toBe(4500);
  });
});
