import { describe, it, expect, vi } from 'vitest';
import { runOfflineRequest, OfflineReadOnlyError, OfflineViewNotCachedError } from '../../src/offline/offlineFallback';
import { createInMemoryRowStore } from '../../src/offline/rowStore';

function storeWith(view, rows) {
  const store = createInMemoryRowStore();
  store.replaceView(view, rows);
  return store;
}

describe('runOfflineRequest', () => {
  it('throws OfflineReadOnlyError for any non-GET method', async () => {
    const store = storeWith('list_bags', []);
    await expect(runOfflineRequest('post', 'list_bags', {}, store)).rejects.toBeInstanceOf(OfflineReadOnlyError);
    await expect(runOfflineRequest('PATCH', 'list_bags?uuid=eq.1', {}, store)).rejects.toBeInstanceOf(OfflineReadOnlyError);
  });

  it('throws OfflineViewNotCachedError for a GET against a view outside the offline manifest', async () => {
    // edit_media (the generic media record) is not mirrored. edit_photo_*,
    // the example here until 2026-10-11, now is (Phase I.2 WP8).
    const store = storeWith('edit_media', []);
    await expect(runOfflineRequest('get', 'edit_media', {}, store)).rejects.toBeInstanceOf(OfflineViewNotCachedError);
  });

  it('runs filters/order against the cached rows, with no Range header', async () => {
    const rows = [
      { uuid: '1', identifier: 'A1', status: 'active' },
      { uuid: '2', identifier: 'A2', status: 'closed' },
    ];
    const store = storeWith('list_bags', rows);
    const result = await runOfflineRequest('get', 'list_bags?status=eq.active', {}, store);
    expect(result.data).toEqual([rows[0]]);
    expect(result.headers['content-range']).toBe('0-0/1');
  });

  it('applies a Range header as a slice over the full filtered set, synthesising Content-Range', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ uuid: String(i), identifier: `A${i}` }));
    const store = storeWith('list_bags', rows);
    const result = await runOfflineRequest('get', 'list_bags?order=identifier', { Range: '1-2', 'Range-Unit': 'items' }, store);
    expect(result.data).toEqual([rows[1], rows[2]]);
    expect(result.headers['content-range']).toBe('1-2/5');
  });

  it('returns a "*/total" Content-Range when the requested range is past the end', async () => {
    const rows = [{ uuid: '1' }, { uuid: '2' }];
    const store = storeWith('list_bags', rows);
    const result = await runOfflineRequest('get', 'list_bags', { Range: '10-19' }, store);
    expect(result.data).toEqual([]);
    expect(result.headers['content-range']).toBe('*/2');
  });

  it('total in Content-Range reflects the filtered count, not the slice length', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ uuid: String(i), status: i < 3 ? 'active' : 'closed' }));
    const store = storeWith('list_bags', rows);
    const result = await runOfflineRequest('get', 'list_bags?status=eq.active', { Range: '0-0' }, store);
    expect(result.data).toHaveLength(1);
    expect(result.headers['content-range']).toBe('0-0/3');
  });

  it('serves a record page\'s uuid=eq.<id> lookup via getRowByPk, never loading the whole view', async () => {
    const store = {
      getRows: vi.fn(async () => { throw new Error('must not load the whole view'); }),
      getRowByPk: vi.fn(async (view, pk) => (pk === 'b1' ? { uuid: 'b1', identifier: 'B1' } : null)),
    };
    const hit = await runOfflineRequest('get', 'edit_bag?uuid=eq.b1', {}, store);
    expect(hit.data).toEqual([{ uuid: 'b1', identifier: 'B1' }]);
    expect(store.getRowByPk).toHaveBeenCalledWith('edit_bag', 'b1');

    const miss = await runOfflineRequest('get', 'edit_bag?uuid=eq.nope', {}, store);
    expect(miss.data).toEqual([]);
  });

  it('falls back to a full scan for anything but a single pk eq (e.g. a parent filter)', async () => {
    const rows = [{ uuid: 'a1', parent_filldeposit: 'c1' }, { uuid: 'a2', parent_filldeposit: 'c2' }];
    const store = storeWith('edit_context_asu', rows);
    const result = await runOfflineRequest('get', 'edit_context_asu?parent_filldeposit=eq.c1', {}, store);
    expect(result.data).toEqual([rows[0]]);
  });
});
