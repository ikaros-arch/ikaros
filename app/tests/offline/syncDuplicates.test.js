/**
 * Phase I.2 WP5, device test 2026-10-11: a clash found after sync showed for
 * 3 s and nowhere else. It must stay until the user deals with it.
 */
import { describe, it, expect, vi } from 'vitest';

// The store persists through IndexedDB (idb), which the test environment
// lacks; what this test checks is the store's state, not its persistence.
vi.mock('idb', () => {
  const data = new Map();
  return {
    openDB: async () => ({
      get: async (_store, key) => data.get(key),
      put: async (_store, value, key) => { data.set(key, value); },
      delete: async (_store, key) => { data.delete(key); },
    }),
  };
});
import { useStore } from '../../src/stores/store';
import { reportDuplicatesAfterSync } from '../../src/offline/syncDuplicates';
import { routeWrite } from '../../src/offline/offlineWrites';
import { createOutbox } from '../../src/offline/outbox';
import { flushOutbox, takeSentForCheck } from '../../src/offline/flush';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { createNodeSqliteDb } from './nodeSqliteDb';

describe('reportDuplicatesAfterSync', () => {
  it('keeps the clash as a notice, with where to open it, and a pop-up that stays', async () => {
    const db = createNodeSqliteDb();
    await migrate(db);
    const rowStore = createSqliteRowStore(db);
    const outbox = createOutbox(db);
    await rowStore.replaceView('list_trenches', [{ uuid: 't1', identifier: 'B4' }]);
    await rowStore.replaceView('list_terms', [], 'type');
    takeSentForCheck();
    useStore.setState({ syncNotices: [] });

    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'p1', trench: 't1', identifier: '9002' }, { offline: true, rowStore, outbox });
    await flushOutbox({ outbox, send: async (i) => [i.payload], hasSession: () => true });
    await rowStore.upsertRows('list_bags', [
      { uuid: 'p1', trench: 't1', identifier: '9002', bag_category_text: 'Pottery', parent_bag: null },
      { uuid: 'web', trench: 't1', identifier: '9002', bag_category_text: 'Pottery', parent_bag: null },
    ]);

    const report = await reportDuplicatesAfterSync(rowStore);

    expect(report).toHaveLength(1);
    const { syncNotices, snackbarData, snackbarOpen } = useStore.getState();
    expect(syncNotices).toEqual([expect.objectContaining({
      uuid: 'p1', kind: 'bag', route: '/Bag/Pottery/p1', message: 'Bag 9002 is already used in this trench (Pottery).',
    })]);
    expect(snackbarData).toMatchObject({ messageType: 'warning', persist: true });
    expect(snackbarOpen).toBe(true);

    useStore.getState().dismissSyncNotice('p1');
    expect(useStore.getState().syncNotices).toEqual([]);
  });
});
