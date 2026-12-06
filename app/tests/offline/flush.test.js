/**
 * @vitest-environment node
 *
 * Phase I.2, WP3: sending the outbox. The failure handling is the point:
 * what spends an attempt and what does not, what stops the flush and what it
 * carries on past, and that order holds.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  flushOutbox, classifySendError, replayRequest, tidyProvisional, queuedUuids,
} from '../../src/offline/flush';
import { createOutbox } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { createNodeSqliteDb } from './nodeSqliteDb';

async function setup(uuids = ['b1', 'b2', 'b3']) {
  const db = createNodeSqliteDb();
  await migrate(db);
  const outbox = createOutbox(db);
  for (const uuid of uuids) {
    // eslint-disable-next-line no-await-in-loop
    await outbox.enqueue({ view: 'edit_bag_pottery', uuid, payload: { identifier: uuid } });
  }
  return { outbox, rowStore: createSqliteRowStore(db) };
}

const http = (status, message = 'x') => Object.assign(new Error(`HTTP ${status}`), {
  response: { status, data: { message } },
});
// What axios throws when a request gets no answer.
const dropped = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', isAxiosError: true });

describe('replayRequest', () => {
  it('is the idempotent upsert proven in WP0', () => {
    expect(replayRequest({ view: 'edit_bag_pottery', payload: { uuid: 'b1' } })).toEqual({
      table: 'edit_bag_pottery?on_conflict=uuid',
      body: { uuid: 'b1' },
      prefer: 'resolution=ignore-duplicates,return=representation',
    });
  });
});

describe('classifySendError', () => {
  it.each([
    ['no connection', dropped(), 'retry'],
    ['401: token expired, server did not judge it', http(401), 'retry'],
    ['502: server trouble', http(502), 'retry'],
    ['400: bad payload', http(400), 'refused'],
    ['403: role may not write here', http(403), 'refused'],
    ['409: conflict', http(409), 'refused'],
    // WP8: a failure on the device (an unreadable photo file) is not a
    // dropped connection: shown as failed, not retried silently forever.
    ['a local error with no response', new Error('The photo file is no longer on this device'), 'refused'],
  ])('%s', (_name, error, expected) => {
    expect(classifySendError(error)).toBe(expected);
  });
});

describe('flushOutbox', () => {
  it('sends everything, oldest first, and empties the queue', async () => {
    const { outbox } = await setup();
    const send = vi.fn(async (item) => [item.payload]);
    const result = await flushOutbox({ outbox, send, hasSession: () => true });
    expect(send.mock.calls.map(([item]) => item.uuid)).toEqual(['b1', 'b2', 'b3']);
    expect(result).toEqual({ sent: 3, failed: 0, blocked: 0, stopped: null });
    expect(await outbox.list()).toEqual([]);
  });

  // WP0: a repeat answers 201 []. The server has it; that is success.
  it('treats an empty answer (already there) as sent', async () => {
    const { outbox } = await setup(['b1']);
    const result = await flushOutbox({ outbox, send: async () => [], hasSession: () => true });
    expect(result.sent).toBe(1);
    expect(await outbox.list()).toEqual([]);
  });

  it('sends nothing without a real session, and says why if anything waits', async () => {
    const { outbox } = await setup(['b1']);
    const send = vi.fn();
    expect(await flushOutbox({ outbox, send, hasSession: () => false }))
      .toEqual({ sent: 0, failed: 0, blocked: 0, stopped: 'no-session' });
    expect(send).not.toHaveBeenCalled();
    expect((await outbox.findByUuid('b1')).attempts).toBe(0);
  });

  /**
   * The connection drops mid-flush: what was sent is done, the item in hand
   * goes back unharmed (no attempt spent), and nothing after it is tried —
   * order must hold, and they would only fail the same way.
   */
  it('stops at a dropped connection without spending an attempt', async () => {
    const { outbox } = await setup();
    const send = vi.fn(async (item) => {
      if (item.uuid === 'b2') throw dropped();
      return [item.payload];
    });
    const result = await flushOutbox({ outbox, send, hasSession: () => true });

    expect(result).toEqual({ sent: 1, failed: 0, blocked: 0, stopped: 'retry' });
    expect(send).toHaveBeenCalledTimes(2);
    expect((await outbox.list()).map((i) => [i.uuid, i.status, i.attempts])).toEqual([
      ['b2', 'queued', 0], ['b3', 'queued', 0],
    ]);
    // ...and it says why, for the queue to show.
    expect((await outbox.findByUuid('b2')).lastError).toBe('last try: Network Error');
  });

  it('a 401 stops the same way: the token needs refreshing, the item is fine', async () => {
    const { outbox } = await setup(['b1']);
    const result = await flushOutbox({ outbox, send: async () => { throw http(401); }, hasSession: () => true });
    expect(result.stopped).toBe('retry');
    expect(await outbox.findByUuid('b1')).toMatchObject({ status: 'queued', attempts: 0 });
  });

  // One record the server refuses must not hold up the rest.
  it('a refused item is marked failed and the flush carries on', async () => {
    const { outbox } = await setup();
    const send = vi.fn(async (item) => {
      if (item.uuid === 'b2') throw http(400, 'invalid input syntax for type uuid');
      return [item.payload];
    });
    const events = [];
    const result = await flushOutbox({ outbox, send, hasSession: () => true, onItem: (e) => events.push(e.type) });

    expect(result).toEqual({ sent: 2, failed: 1, blocked: 0, stopped: null });
    expect(events).toEqual(['sent', 'failed', 'sent']);
    expect(await outbox.findByUuid('b2')).toMatchObject({
      status: 'failed', attempts: 1, lastError: '400 invalid input syntax for type uuid',
    });
  });

  // A failed item stays failed until the user fixes it: no retry loop.
  it('does not resend a failed item on the next flush', async () => {
    const { outbox } = await setup(['b1']);
    await flushOutbox({ outbox, send: async () => { throw http(400); }, hasSession: () => true });
    const send = vi.fn();
    await flushOutbox({ outbox, send, hasSession: () => true });
    expect(send).not.toHaveBeenCalled();
  });

  it('concurrent calls share one run: nothing is sent twice', async () => {
    const { outbox } = await setup();
    const send = vi.fn(async (item) => [item.payload]);
    const [a, b] = await Promise.all([
      flushOutbox({ outbox, send, hasSession: () => true }),
      flushOutbox({ outbox, send, hasSession: () => true }),
    ]);
    expect(a).toBe(b);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('a throwing listener does not stop the flush', async () => {
    const { outbox } = await setup(['b1', 'b2']);
    const result = await flushOutbox({
      outbox, send: async (i) => [i.payload], hasSession: () => true, onItem: () => { throw new Error('ui'); },
    });
    expect(result.sent).toBe(2);
  });
});

describe('tidyProvisional', () => {
  it('drops provisional rows of records that left the outbox before the sync started', async () => {
    const { outbox, rowStore } = await setup(['b1', 'b2']);
    for (const u of ['b1', 'b2', 'gone']) {
      // eslint-disable-next-line no-await-in-loop
      await rowStore.putProvisional('list_bags', [{ uuid: u }], u);
    }
    const before = await queuedUuids(outbox); // b1, b2 — 'gone' was sent earlier

    expect(await tidyProvisional({ rowStore, outbox, queuedBeforeSync: before })).toBe(1);
    expect((await rowStore.provisionalRecords()).sort()).toEqual(['b1', 'b2']);
  });

  /**
   * Sent *during* the sync: the sync may have read the server before it
   * arrived, so the provisional rows are all the device has of it until the
   * next sync. Tidying them now would make the bag vanish for 30 s.
   */
  it('keeps a record sent while the sync was running', async () => {
    const { outbox, rowStore } = await setup(['b1']);
    await rowStore.putProvisional('list_bags', [{ uuid: 'b1' }], 'b1');
    const before = await queuedUuids(outbox);
    await outbox.markDone((await outbox.findByUuid('b1')).id); // sent mid-sync

    expect(await tidyProvisional({ rowStore, outbox, queuedBeforeSync: before })).toBe(0);
    expect(await rowStore.provisionalRecords()).toEqual(['b1']);
  });
});

/**
 * WP4: a bag recorded in a context created offline. If the server refuses
 * the context, sending the bag would only fail too — for the missing parent,
 * an error that hides the real one. It waits, and the rest still go.
 */
describe('flushOutbox: records waiting on a failed one', () => {
  async function chain() {
    const db = createNodeSqliteDb();
    await migrate(db);
    const outbox = createOutbox(db);
    await outbox.enqueue({ view: 'edit_context_filldeposit', uuid: 'c1', payload: { identifier: 5 } });
    await outbox.enqueue({ view: 'edit_context_asu', uuid: 'a1', payload: { parent_filldeposit: 'c1' } });
    await outbox.enqueue({ view: 'edit_bag_pottery', uuid: 'b1', payload: { asu: 'a1' } });
    await outbox.enqueue({ view: 'edit_bag_pottery', uuid: 'b2', payload: { asu: 'elsewhere' } });
    return outbox;
  }

  it('holds back the whole chain under a refused parent, and sends the rest', async () => {
    const outbox = await chain();
    const send = vi.fn(async (item) => {
      if (item.uuid === 'c1') throw http(400, 'bad context');
      return [item.payload];
    });
    const result = await flushOutbox({ outbox, send, hasSession: () => true });

    expect(send.mock.calls.map(([i]) => i.uuid)).toEqual(['c1', 'b2']);
    expect(result).toEqual({ sent: 1, failed: 1, blocked: 2, stopped: null });
    expect((await outbox.list()).map((i) => [i.uuid, i.status, i.attempts])).toEqual([
      ['c1', 'failed', 1], ['a1', 'queued', 0], ['b1', 'queued', 0],
    ]);
  });

  it('a parent failed in an earlier run still holds its children back', async () => {
    const outbox = await chain();
    await outbox.markFailed((await outbox.findByUuid('c1')).id, '400');
    const send = vi.fn(async (item) => [item.payload]);
    await flushOutbox({ outbox, send, hasSession: () => true });
    expect(send.mock.calls.map(([i]) => i.uuid)).toEqual(['b2']);
  });

  // The user fixes the context: it is queued again, and the chain follows it.
  it('once the parent is fixed, the chain goes in order', async () => {
    const outbox = await chain();
    await outbox.markFailed((await outbox.findByUuid('c1')).id, '400');
    await outbox.mergePayload('c1', 'edit_context_filldeposit', { identifier: 6 });
    const send = vi.fn(async (item) => [item.payload]);
    await flushOutbox({ outbox, send, hasSession: () => true });
    expect(send.mock.calls.map(([i]) => i.uuid)).toEqual(['c1', 'a1', 'b1', 'b2']);
    expect(await outbox.list()).toEqual([]);
  });
});

// WP8: a photo row names a file that has to be on the server first.
describe('flushOutbox: a photo waits for its file', () => {
  it('a refused upload holds its photo row back', async () => {
    const db = createNodeSqliteDb();
    await migrate(db);
    const outbox = createOutbox(db);
    await outbox.enqueue({ view: 'upload', uuid: 'ph1:file', payload: { photoUuid: 'ph1' } });
    await outbox.enqueue({ view: 'edit_photo_bag', uuid: 'ph1', payload: { filename: 'ph1.jpg' } });
    const send = vi.fn(async (item) => {
      if (item.view === 'upload') throw http(413, 'Request Entity Too Large');
      return [item.payload];
    });
    const result = await flushOutbox({ outbox, send, hasSession: () => true });
    expect(send.mock.calls.map(([i]) => i.uuid)).toEqual(['ph1:file']);
    expect(result).toMatchObject({ failed: 1, blocked: 1 });
  });
});
