/**
 * @vitest-environment node
 *
 * The SQLite row store against a real engine (`node:sqlite`). The older
 * `sqliteRowStore.test.js` matches statement strings with a fake, which
 * cannot catch SQL that is wrong; new statements get tested here instead.
 */
import { describe, it, expect } from 'vitest';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { createInMemoryRowStore } from '../../src/offline/rowStore';
import { getGlobalWatermark, getLastSyncedAt } from '../../src/offline/snapshot';
import { NEVER_SYNCED } from '../../src/offline/plan';
import { createNodeSqliteDb } from './nodeSqliteDb';

async function sqliteStore() {
  const db = createNodeSqliteDb();
  await migrate(db);
  return createSqliteRowStore(db);
}

// Both implementations must agree: snapshot.js relies on the contract only.
describe.each([
  ['sqlite', sqliteStore],
  ['in-memory', async () => createInMemoryRowStore()],
])('getMetaMany (%s)', (_name, makeStore) => {
  it('returns the meta of the views asked for, and leaves never-synced views out', async () => {
    const store = await makeStore();
    await store.setMeta('list_bags', { syncedAtXid: 900, syncedAt: '2026-10-05T10:00:00Z' });
    await store.setMeta('list_terms', { syncedAtXid: 120, syncedAt: '2026-10-04T10:00:00Z' });
    await store.setMeta('list_other', { syncedAtXid: 5, syncedAt: 'x' });

    const metas = await store.getMetaMany(['list_bags', 'list_terms', 'list_never']);

    expect([...metas.keys()].sort()).toEqual(['list_bags', 'list_terms']);
    expect(metas.get('list_terms')).toEqual({ syncedAtXid: 120, syncedAt: '2026-10-04T10:00:00Z' });
  });

  // More views than one batch of bound parameters holds.
  it('handles more views than one chunk', async () => {
    const store = await makeStore();
    const views = Array.from({ length: 1200 }, (_, i) => `v${i}`);
    for (const [i, v] of views.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await store.setMeta(v, { syncedAtXid: 1000 + i, syncedAt: 'x' });
    }
    expect((await store.getMetaMany(views)).size).toBe(1200);
  });

  it('getGlobalWatermark is the minimum, with a never-synced view pulling it to NEVER_SYNCED', async () => {
    const store = await makeStore();
    await store.setMeta('list_bags', { syncedAtXid: 900, syncedAt: 'x' });
    await store.setMeta('list_terms', { syncedAtXid: 120, syncedAt: 'x' });
    expect(await getGlobalWatermark(store, ['list_bags', 'list_terms'])).toBe(120);
    expect(await getGlobalWatermark(store, ['list_bags', 'list_never'])).toBe(NEVER_SYNCED);
  });

  it('getLastSyncedAt is the latest timestamp, or null when nothing has synced', async () => {
    const store = await makeStore();
    expect(await getLastSyncedAt(store, ['list_bags'])).toBeNull();
    await store.setMeta('list_bags', { syncedAtXid: 1, syncedAt: '2026-10-05T10:00:00Z' });
    await store.setMeta('list_terms', { syncedAtXid: 2, syncedAt: '2026-10-06T10:00:00Z' });
    expect(await getLastSyncedAt(store, ['list_bags', 'list_terms'])).toBe('2026-10-06T10:00:00Z');
  });
});

/**
 * Phase I.2, WP2: provisional rows — records created offline, projected into
 * the mirror until the server's own rows replace them. Each of these is a way
 * they could vanish or linger without anything erroring.
 */
describe.each([
  ['sqlite', sqliteStore],
  ['in-memory', async () => createInMemoryRowStore()],
])('provisional rows (%s)', (_name, makeStore) => {
  const server = [{ uuid: 's1', identifier: '1' }, { uuid: 's2', identifier: '2' }];
  const pendingBag = { uuid: 'p1', identifier: '7' };

  it('reads back with the _pending mark set to the record uuid', async () => {
    const store = await makeStore();
    await store.putProvisional('list_bags', [pendingBag], 'p1');
    expect(await store.getRows('list_bags')).toEqual([{ ...pendingBag, _pending: 'p1' }]);
  });

  it('survive a whole-view replace; the server rows are swapped as before', async () => {
    const store = await makeStore();
    await store.replaceView('list_bags', server);
    await store.putProvisional('list_bags', [pendingBag], 'p1');

    await store.replaceView('list_bags', [{ uuid: 's3', identifier: '3' }]);

    const ids = (await store.getRows('list_bags')).map((r) => r.uuid).sort();
    expect(ids).toEqual(['p1', 's3']);
  });

  // snapshot.js's streamed refetch: clear with replaceView(view, []), then
  // upsert page by page. The clear is where they would be lost.
  it('survive the streamed refetch (clear, then upsert pages)', async () => {
    const store = await makeStore();
    await store.putProvisional('list_bags', [pendingBag], 'p1');
    await store.replaceView('list_bags', []);
    await store.upsertRows('list_bags', server);
    expect((await store.getRows('list_bags')).map((r) => r.uuid).sort()).toEqual(['p1', 's1', 's2']);
  });

  // How the mark clears itself after sync: same pk, server's row wins.
  it("are replaced by the server's row for the same pk, mark and all", async () => {
    const store = await makeStore();
    await store.putProvisional('list_bags', [pendingBag], 'p1');
    await store.upsertRows('list_bags', [{ uuid: 'p1', identifier: '7', trench_text: 'Trench A' }]);

    const [row] = await store.getRows('list_bags');
    expect(row).toEqual({ uuid: 'p1', identifier: '7', trench_text: 'Trench A' });
    // ...and a later whole replace without it removes it like any server row.
    await store.replaceView('list_bags', server);
    expect((await store.getRows('list_bags')).map((r) => r.uuid).sort()).toEqual(['s1', 's2']);
  });

  it('deleteProvisional removes a record from every view and leaves server rows alone', async () => {
    const store = await makeStore();
    await store.replaceView('list_bags', server);
    await store.putProvisional('list_bags', [pendingBag], 'p1');
    await store.putProvisional('list_bags_lookup', [{ value: 'p1', label: 'Bag 7' }], 'p1', 'value');
    await store.putProvisional('list_bags', [{ uuid: 'p2' }], 'p2');

    await store.deleteProvisional('p1');

    expect((await store.getRows('list_bags')).map((r) => r.uuid).sort()).toEqual(['p2', 's1', 's2']);
    expect(await store.getRows('list_bags_lookup')).toEqual([]);
    expect(await store.provisionalRecords()).toEqual(['p2']);
  });

  it('provisionalRecords lists each pending record once, across views', async () => {
    const store = await makeStore();
    await store.putProvisional('list_bags', [pendingBag], 'p1');
    await store.putProvisional('edit_bag', [pendingBag], 'p1');
    expect(await store.provisionalRecords()).toEqual(['p1']);
    await store.upsertRows('list_bags', [{ uuid: 'p1' }]);
    expect(await store.provisionalRecords()).toEqual(['p1']); // edit_bag still provisional
  });
});

describe('migrate: a database from before Phase I.2', () => {
  // Every device that synced before WP2 has view_rows without `pending`,
  // and CREATE TABLE IF NOT EXISTS will not add it.
  it('adds the pending column, keeps existing rows as server rows', async () => {
    const db = createNodeSqliteDb();
    await db.execute(`CREATE TABLE view_rows (
      view TEXT NOT NULL, pk TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (view, pk)
    ) WITHOUT ROWID;`);
    await db.run('INSERT INTO view_rows (view, pk, data) VALUES (?, ?, ?)', ['list_bags', 's1', '{"uuid":"s1"}']);

    await migrate(db);
    await migrate(db); // every app start runs it; the second must be a no-op

    const store = createSqliteRowStore(db);
    await store.putProvisional('list_bags', [{ uuid: 'p1' }], 'p1');
    await store.replaceView('list_bags', [{ uuid: 's2' }]);
    expect((await store.getRows('list_bags')).map((r) => r.uuid).sort()).toEqual(['p1', 's2']);
  });
});
