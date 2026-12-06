import { describe, it, expect } from 'vitest';
import { createInMemoryRowStore } from '../../src/offline/rowStore';

describe('createInMemoryRowStore', () => {
  it('returns an empty array for a view never written', () => {
    expect(createInMemoryRowStore().getRows('list_bags')).toEqual([]);
  });

  it('replaceView swaps the whole row set, not a merge', () => {
    const store = createInMemoryRowStore();
    store.replaceView('list_bags', [{ uuid: '1' }, { uuid: '2' }]);
    store.replaceView('list_bags', [{ uuid: '3' }]);
    expect(store.getRows('list_bags')).toEqual([{ uuid: '3' }]);
  });

  it('keeps separate views separate', () => {
    const store = createInMemoryRowStore();
    store.replaceView('list_bags', [{ uuid: 'b1' }]);
    store.replaceView('list_terms', [{ value: 't1' }]);
    expect(store.getRows('list_bags')).toEqual([{ uuid: 'b1' }]);
    expect(store.getRows('list_terms')).toEqual([{ value: 't1' }]);
  });

  it('getMeta is null until setMeta is called', () => {
    const store = createInMemoryRowStore();
    expect(store.getMeta('list_bags')).toBeNull();
    store.setMeta('list_bags', { syncedAtXid: 42, syncedAt: '2026-10-02T00:00:00Z' });
    expect(store.getMeta('list_bags')).toEqual({ syncedAtXid: 42, syncedAt: '2026-10-02T00:00:00Z' });
  });

  it('clear() empties both rows and meta', () => {
    const store = createInMemoryRowStore();
    store.replaceView('list_bags', [{ uuid: '1' }]);
    store.setMeta('list_bags', { syncedAtXid: 1, syncedAt: 'x' });
    store.setSyncMeta('scope', 'x');
    store.clear();
    expect(store.getRows('list_bags')).toEqual([]);
    expect(store.getMeta('list_bags')).toBeNull();
    expect(store.getSyncMeta('scope')).toBeNull();
  });

  it('getSyncMeta is null until setSyncMeta is called', () => {
    const store = createInMemoryRowStore();
    expect(store.getSyncMeta('scope')).toBeNull();
    store.setSyncMeta('scope', '{"trench":["t1"]}');
    expect(store.getSyncMeta('scope')).toBe('{"trench":["t1"]}');
  });
});

// Phase I.3: api.offline_delta reports changed rows, not changed views, so
// the store has to apply a delta without touching the rest of the view.
describe('createInMemoryRowStore — row-level delta', () => {
  const seed = () => {
    const store = createInMemoryRowStore();
    store.replaceView('list_bags', [{ uuid: '1', n: 'a' }, { uuid: '2', n: 'b' }, { uuid: '3', n: 'c' }]);
    return store;
  };

  it('upsertRows replaces matching rows in place and leaves the others alone', () => {
    const store = seed();
    store.upsertRows('list_bags', [{ uuid: '2', n: 'B!' }]);
    expect(store.getRows('list_bags')).toEqual([
      { uuid: '1', n: 'a' }, { uuid: '2', n: 'B!' }, { uuid: '3', n: 'c' },
    ]);
  });

  it('upsertRows appends rows that are new to the view', () => {
    const store = seed();
    store.upsertRows('list_bags', [{ uuid: '4', n: 'd' }]);
    expect(store.getRows('list_bags').map((r) => r.uuid)).toEqual(['1', '2', '3', '4']);
  });

  it('upsertRows handles a replacement and an insert in one call', () => {
    const store = seed();
    store.upsertRows('list_bags', [{ uuid: '3', n: 'C!' }, { uuid: '9', n: 'i' }]);
    expect(store.getRows('list_bags')).toEqual([
      { uuid: '1', n: 'a' }, { uuid: '2', n: 'b' }, { uuid: '3', n: 'C!' }, { uuid: '9', n: 'i' },
    ]);
  });

  // The pk must be given to replaceView as well, not just upsertRows: rows
  // are keyed by it, so keying a view by the wrong column would make an
  // upsert insert a second copy rather than replace. The SQLite store has
  // always needed it for the same reason.
  it('upsertRows honours a non-uuid pk column', () => {
    const store = createInMemoryRowStore();
    store.replaceView('list_terms', [{ type: 'fabric', terms: ['x'] }], 'type');
    store.upsertRows('list_terms', [{ type: 'fabric', terms: ['x', 'y'] }], 'type');
    expect(store.getRows('list_terms')).toEqual([{ type: 'fabric', terms: ['x', 'y'] }]);
  });

  it('deleteRows drops only the named pks', () => {
    const store = seed();
    store.deleteRows('list_bags', ['1', '3']);
    expect(store.getRows('list_bags')).toEqual([{ uuid: '2', n: 'b' }]);
  });

  // offline_delta reports the uuid of ANY deleted base row, including lookup
  // rows that were never a pk of this view — those must be no-ops.
  it('deleteRows ignores pks the view does not hold', () => {
    const store = seed();
    store.deleteRows('list_bags', ['not-a-bag-uuid']);
    expect(store.getRows('list_bags')).toHaveLength(3);
  });

  it('upsertRows and deleteRows are no-ops on empty input', () => {
    const store = seed();
    store.upsertRows('list_bags', []);
    store.deleteRows('list_bags', []);
    expect(store.getRows('list_bags')).toHaveLength(3);
  });

  it('a delta on one view does not touch another', () => {
    const store = seed();
    store.replaceView('list_terms', [{ uuid: 't1' }]);
    store.upsertRows('list_bags', [{ uuid: '1', n: 'A!' }]);
    store.deleteRows('list_bags', ['2']);
    expect(store.getRows('list_terms')).toEqual([{ uuid: 't1' }]);
  });
});
