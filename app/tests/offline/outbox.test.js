/**
 * @vitest-environment node
 *
 * Phase I.2, WP1. The outbox holds records that exist nowhere else yet, so
 * the failures that matter are the quiet ones: an item lost on restart, a
 * "Delete offline data" taking the queue with it, an edit landing on a
 * payload that was already sent, a crash mid-send leaving an item stuck.
 *
 * Runs the real SQL (`node:sqlite`, see nodeSqliteDb.js), not a fake.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOutbox, OUTBOX_SCHEMA_VERSION } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { createNodeSqliteDb } from './nodeSqliteDb';

async function open(path) {
  const db = createNodeSqliteDb(path);
  await migrate(db);
  return db;
}

async function freshOutbox() {
  const db = await open();
  let t = 0;
  // A clock that always moves, so updated_at changes are visible.
  const now = () => new Date(Date.UTC(2026, 9, 11, 12, 0, t++)).toISOString();
  return { db, outbox: createOutbox(db, { now }) };
}

const bag = (uuid, extra = {}) => ({
  view: 'edit_bag_pottery', uuid, payload: { uuid, identifier: 7, ...extra },
});

describe('outbox: queueing', () => {
  it('enqueues an item as queued, stamped with the schema version', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue(bag('b1'));
    expect(item).toMatchObject({
      view: 'edit_bag_pottery', uuid: 'b1', status: 'queued', attempts: 0,
      lastError: null, schemaVersion: OUTBOX_SCHEMA_VERSION,
      payload: { uuid: 'b1', identifier: 7 },
    });
  });

  it('keeps the record uuid in the payload even if the caller left it out', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue({ view: 'edit_find', uuid: 'f1', payload: { identifier: 3 } });
    expect(item.payload.uuid).toBe('f1');
  });

  it('is FIFO: next() and list() follow creation order', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue({ view: 'edit_context_filldeposit', uuid: 'c1', payload: {} });
    await outbox.enqueue({ view: 'edit_context_asu', uuid: 'a1', payload: {} });
    await outbox.enqueue(bag('b1'));
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['c1', 'a1', 'b1']);
    expect((await outbox.next()).uuid).toBe('c1');
  });

  // A second create for the same record is a bug upstream. Replacing the
  // first payload silently would lose whatever it held.
  it('refuses a second create for the same uuid', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    await expect(outbox.enqueue(bag('b1', { identifier: 8 }))).rejects.toThrow(/already queued/);
    expect((await outbox.findByUuid('b1')).payload.identifier).toBe(7);
  });

  it('counts items by status for the pending badge', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    const b2 = await outbox.enqueue(bag('b2'));
    await outbox.markFailed(b2.id, '400 bad');
    expect(await outbox.counts()).toEqual({ queued: 1, sending: 0, failed: 1, total: 2 });
  });
});

describe('outbox: the flush steps', () => {
  it('markDone removes the item; nothing is left to send', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue(bag('b1'));
    await outbox.markSending(item.id);
    await outbox.markDone(item.id);
    expect(await outbox.findByUuid('b1')).toBeNull();
    expect(await outbox.next()).toBeNull();
  });

  // A 4xx: the server judged the item and refused it. Retrying it unchanged
  // would just be refused again, so it waits for the user.
  it('markFailed spends an attempt, keeps the error, and takes it out of the queue', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue(bag('b1'));
    await outbox.markFailed(item.id, '409 conflict');
    const failed = await outbox.findByUuid('b1');
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, lastError: '409 conflict' });
    expect(await outbox.next()).toBeNull();
  });

  // A network error or no real session: the server never saw it. That must
  // not count against the item, or a day offline would use up its attempts.
  it('requeue puts an item back without spending an attempt', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue(bag('b1'));
    await outbox.markSending(item.id);
    await outbox.requeue(item.id);
    expect(await outbox.findByUuid('b1')).toMatchObject({ status: 'queued', attempts: 0 });
  });

  // The app killed mid-send: whether the server got it is unknown. Replay is
  // idempotent (WP0: a repeat answers 201 []), so sending again is safe.
  it('recover() returns items stuck in sending to the queue', async () => {
    const { outbox } = await freshOutbox();
    const a = await outbox.enqueue(bag('b1'));
    await outbox.enqueue(bag('b2'));
    await outbox.markSending(a.id);
    expect(await outbox.recover()).toBe(1);
    expect((await outbox.list()).map((i) => i.status)).toEqual(['queued', 'queued']);
    expect((await outbox.next()).uuid).toBe('b1'); // and keeps its place
  });

  it('never reuses an id after a discard, so order stays creation order', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    const b2 = await outbox.enqueue(bag('b2'));
    await outbox.discard('b2');
    const b3 = await outbox.enqueue(bag('b3'));
    expect(b3.id).toBeGreaterThan(b2.id);
  });
});

describe('outbox: editing a record before it syncs (decision 1)', () => {
  it('merges the edit into the queued payload and keeps its place', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1', { comment: 'first' }));
    await outbox.enqueue(bag('b2'));
    const merged = await outbox.mergePayload('b1', 'edit_bag_pottery', { comment: 'second', weight: 12 });
    expect(merged.payload).toEqual({ uuid: 'b1', identifier: 7, comment: 'second', weight: 12 });
    expect((await outbox.next()).uuid).toBe('b1');
  });

  it('an edit can never change the record uuid', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    const merged = await outbox.mergePayload('b1', 'edit_bag_pottery', { uuid: 'other' });
    expect(merged.payload.uuid).toBe('b1');
  });

  // How the user fixes a refused item: edit it, and it is tried again.
  it('merging into a failed item clears the error and queues it again', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue(bag('b1'));
    await outbox.markFailed(item.id, '400 bad identifier');
    const merged = await outbox.mergePayload('b1', 'edit_bag_pottery', { identifier: 9 });
    expect(merged).toMatchObject({ status: 'queued', lastError: null, attempts: 1 });
  });

  // Sent = gone from here = a server record; the caller edits it online.
  it('returns null for a record that is not queued', async () => {
    const { outbox } = await freshOutbox();
    expect(await outbox.mergePayload('nope', 'edit_bag_pottery', { a: 1 })).toBeNull();
  });

  it('refuses an edit routed to a different view than the create', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    await expect(outbox.mergePayload('b1', 'edit_bag_shell', { a: 1 })).rejects.toThrow(/queued for edit_bag_pottery/);
  });

  /**
   * The race the lock exists for. The flush holds the outbox while it sends
   * an item; an edit arriving then must wait, and then find the item gone
   * (sent), not merge into a payload that is already on the wire and lose
   * the edit when markDone deletes it.
   */
  it('an edit during a send waits for it, then finds the record sent', async () => {
    const { outbox } = await freshOutbox();
    const item = await outbox.enqueue(bag('b1'));
    let release;
    const onTheWire = new Promise((r) => { release = r; });

    const flush = outbox.runExclusive(async () => {
      await outbox.markSending(item.id);
      await onTheWire;               // the POST is in flight
      await outbox.markDone(item.id);
    });
    const edit = outbox.mergePayload('b1', 'edit_bag_pottery', { comment: 'late' });

    let editSettled = false;
    edit.then(() => { editSettled = true; });
    await new Promise((r) => setTimeout(r, 10));
    expect(editSettled).toBe(false);  // still waiting on the send

    release();
    await flush;
    expect(await edit).toBeNull();    // → the caller makes it an online edit
  });

  it('a failing step inside runExclusive does not wedge the lock', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    await expect(outbox.runExclusive(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await outbox.mergePayload('b1', 'edit_bag_pottery', { a: 1 })).not.toBeNull();
  });
});

describe('outbox: discard', () => {
  it('removes the item and hands it back, so its provisional rows can go too', async () => {
    const { outbox } = await freshOutbox();
    await outbox.enqueue(bag('b1'));
    const removed = await outbox.discard('b1');
    expect(removed.uuid).toBe('b1');
    expect(await outbox.list()).toEqual([]);
    expect(await outbox.discard('b1')).toBeNull();
  });
});

describe('outbox: persistence', () => {
  let dir;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = null; });

  // The device test in miniature: queue, "kill the app", reopen.
  it('survives closing and reopening the database', async () => {
    dir = mkdtempSync(join(tmpdir(), 'outbox-'));
    const path = join(dir, 'offline.db');
    const db1 = await open(path);
    await createOutbox(db1).enqueue(bag('b1', { comment: 'kept' }));
    db1.close();

    const db2 = await open(path); // migrate again, as every app start does
    const item = await createOutbox(db2).findByUuid('b1');
    expect(item).toMatchObject({ status: 'queued', payload: { comment: 'kept' } });
    db2.close();
  });

  /**
   * "Delete offline data" clears the mirror. The mirror can be refetched;
   * the outbox cannot — it is fieldwork the server has not got yet.
   */
  it("the mirror's clear() leaves the outbox alone", async () => {
    const { db, outbox } = await freshOutbox();
    const rowStore = createSqliteRowStore(db);
    await rowStore.replaceView('list_bags', [{ uuid: 'x' }]);
    await outbox.enqueue(bag('b1'));

    await rowStore.clear();

    expect(await rowStore.getRows('list_bags')).toEqual([]);
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['b1']);
  });
});
