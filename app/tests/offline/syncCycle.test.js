/**
 * @vitest-environment node
 *
 * Phase I.2: the on-demand sync cycle (Update offline data, Sync now).
 * What matters is the order: send first, so the sync sees the server with
 * those records; tidy only after a sync that ran; always tell the UI.
 */
import { describe, it, expect, vi } from 'vitest';
import { runSyncCycle } from '../../src/offline/syncCycle';
import { onSyncEvent } from '../../src/offline/syncEvents';
import { createOutbox } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { createNodeSqliteDb } from './nodeSqliteDb';

async function setup() {
  const db = createNodeSqliteDb();
  await migrate(db);
  const rowStore = createSqliteRowStore(db);
  const outbox = createOutbox(db);
  await outbox.enqueue({ view: 'edit_bag_pottery', uuid: 'b1', payload: {} });
  await rowStore.putProvisional('list_bags', [{ uuid: 'b1' }], 'b1');
  return { rowStore, outbox };
}

describe('runSyncCycle', () => {
  it('sends, then syncs, then tidies, then says so', async () => {
    const { rowStore, outbox } = await setup();
    const order = [];
    const events = [];
    const off = onSyncEvent((t) => events.push(t));
    await runSyncCycle({
      rowStore, outbox, hasSession: () => true,
      send: async (i) => { order.push(`send ${i.uuid}`); return [i.payload]; },
      sync: async () => { order.push('sync'); return { refetched: [] }; },
    });
    off();
    expect(order).toEqual(['send b1', 'sync']);
    expect(await rowStore.provisionalRecords()).toEqual([]); // tidied: b1 left before the sync
    expect(events).toContain('synced');
  });

  it('a sync that stepped aside does not tidy', async () => {
    const { rowStore, outbox } = await setup();
    await runSyncCycle({
      rowStore, outbox, hasSession: () => true,
      send: async (i) => [i.payload],
      sync: async () => ({ skipped: true }),
    });
    expect(await rowStore.provisionalRecords()).toEqual(['b1']);
  });

  it('a failing flush does not stop the sync', async () => {
    const { rowStore } = await setup();
    const sync = vi.fn(async () => ({}));
    const brokenOutbox = { list: async () => [], counts: async () => { throw new Error('db'); } };
    await runSyncCycle({ rowStore, outbox: brokenOutbox, hasSession: () => false, send: vi.fn(), sync });
    expect(sync).toHaveBeenCalled();
  });

  it('tells the UI even when the sync throws', async () => {
    const { rowStore, outbox } = await setup();
    const events = [];
    const off = onSyncEvent((t) => events.push(t));
    await expect(runSyncCycle({
      rowStore, outbox, hasSession: () => false, send: vi.fn(),
      sync: async () => { throw new Error('502'); },
    })).rejects.toThrow('502');
    off();
    expect(events).toContain('synced');
  });
});

describe('outbox onChange (what the sync status listens to)', () => {
  it('fires on every change, not on reads', async () => {
    const db = createNodeSqliteDb();
    await migrate(db);
    const onChange = vi.fn();
    const outbox = createOutbox(db, { onChange });
    const a = await outbox.enqueue({ view: 'edit_find', uuid: 'f1', payload: {} });
    await outbox.mergePayload('f1', 'edit_find', { identifier: '2' });
    await outbox.markSending(a.id);
    await outbox.markFailed(a.id, '400');
    await outbox.requeue(a.id);
    await outbox.list();
    await outbox.counts();
    await outbox.discard('f1');
    expect(onChange).toHaveBeenCalledTimes(6);
  });
});
