/**
 * Sending the outbox (Phase I.2, WP3), and tidying up after it.
 *
 * Each item is replayed as an idempotent upsert, proven on prod in WP0:
 *     POST /<view>?on_conflict=uuid
 *     Prefer: resolution=ignore-duplicates,return=representation
 * A first send returns the row; a repeat (the reply to an earlier send was
 * lost) returns `[]`. Both mean the server has it.
 *
 * What a failure means decides what happens next:
 *  - **No connection, a 5xx, or a 401** (token expired): the server did not
 *    judge the item. It goes back in the queue *without* spending an attempt,
 *    and the flush stops — the next items would only fail the same way, and
 *    FIFO order must hold.
 *  - **Any other 4xx** (400, 403, 409, …): the server refused this item. It is
 *    marked failed, kept for the user to fix or discard, and the flush moves
 *    on: one bad record must not hold up the rest.
 *  - **Waiting on a failed record** (WP4): an item that points at a record
 *    that failed — or at one held back for that reason — is not sent; the
 *    server would refuse it for the missing parent. It stays `queued`, is
 *    skipped for the rest of this run, and goes as soon as the parent does.
 *    FIFO means a parent is always ahead of its children, so one pass sees
 *    every chain.
 *
 * Nothing is sent without a real signed-in session. An offline cold start
 * runs on a stand-in with no token (`offlineKeycloak.js`) and stays pinned
 * offline until the user signs in again, so this is a second guard, not the
 * only one.
 *
 * Injected `send` and `hasSession`, like `poll.js`: testable without the
 * network, Keycloak or the store.
 */
import { isConnectivityError } from './networkError';
import { dependsOn } from './offlineWrites';

/** The replay request for an outbox item: `{table, body, prefer}`. */
export function replayRequest(item) {
  return {
    table: `${item.view}?on_conflict=uuid`,
    body: item.payload,
    prefer: 'resolution=ignore-duplicates,return=representation',
  };
}

/** @returns {'retry'|'refused'} */
export function classifySendError(error) {
  // Only a *request* that got no answer is a connection problem. Any other
  // error without a response is something failing on the device — e.g. a
  // queued photo file that cannot be read — and must be shown, not retried
  // silently forever (WP8 device test, 2026-10-11: every photo stuck at
  // "Will be sent with the next sync" with no reason anywhere).
  if (error?.isAxiosError && isConnectivityError(error)) return 'retry';
  const status = error?.response?.status;
  if (status === 401 || (status >= 500 && status < 600)) return 'retry';
  if (status >= 400 && status < 500) return 'refused';
  // Not an HTTP answer and not a dropped connection: a bug on our side.
  // Treated as refused so it is surfaced, rather than retried forever.
  return 'refused';
}

function describe(error) {
  const status = error?.response?.status;
  const msg = error?.response?.data?.message ?? error?.message ?? String(error);
  return status ? `${status} ${msg}` : msg;
}

let running = null;

/**
 * Items sent since the last duplicate check (WP5). Kept until a sync has
 * actually run after them — the check needs what others recorded meanwhile —
 * then taken by `takeSentForCheck`.
 */
let sentForCheck = [];

/** Hand over (and forget) the items sent since the last call. */
export function takeSentForCheck() {
  const items = sentForCheck;
  sentForCheck = [];
  return items;
}

/**
 * Send queued items, oldest first, until the queue is empty or something
 * says to stop. Concurrent calls share one run.
 *
 * @param {{outbox: object, send: (item: object) => Promise<any>,
 *   hasSession: () => boolean, onItem?: (event: object) => void}} opts
 * @returns {Promise<{sent: number, failed: number, blocked: number, stopped: null|'no-session'|'retry'}>}
 */
export function flushOutbox(opts) {
  running ??= runFlush(opts).finally(() => { running = null; });
  return running;
}

async function runFlush({ outbox, send, hasSession, onItem = () => {} }) {
  const result = { sent: 0, failed: 0, blocked: 0, stopped: null };
  // Records a child must not be sent ahead of: failed ones, and (as the run
  // goes) ones held back for that reason. Held-back ids are skipped by next().
  const unavailable = new Set((await outbox.list()).filter((i) => i.status === 'failed').map((i) => i.uuid));
  const heldBack = [];
  if (!hasSession()) {
    // Only worth saying if there is something waiting.
    if ((await outbox.counts()).queued) result.stopped = 'no-session';
    return result;
  }

  for (;;) {
    // One item at a time, each inside the outbox lock, so an edit to it
    // waits until it has been sent or put back (see outbox.js).
    // eslint-disable-next-line no-await-in-loop
    const step = await outbox.runExclusive(async () => {
      const item = await outbox.next({ excluding: heldBack });
      if (!item) return { done: true };
      const waitsOn = [...unavailable].find((uuid) => dependsOn(item, uuid));
      if (waitsOn) {
        heldBack.push(item.id);
        unavailable.add(item.uuid);
        return { event: { type: 'blocked', item, error: `waits for ${waitsOn}, which has not been sent` } };
      }
      await outbox.markSending(item.id);
      try {
        await send(item);
        await outbox.markDone(item.id);
        return { event: { type: 'sent', item } };
      } catch (error) {
        if (classifySendError(error) === 'retry') {
          // Keep the reason, without spending an attempt, so the queue can say why.
          await outbox.requeue(item.id, `last try: ${describe(error)}`);
          return { stop: true, event: { type: 'retry', item, error: describe(error) } };
        }
        await outbox.markFailed(item.id, describe(error));
        unavailable.add(item.uuid);
        return { event: { type: 'failed', item, error: describe(error) } };
      }
    });
    if (step.done) break;
    if (step.event.type === 'sent') {
      result.sent += 1;
      sentForCheck.push(step.event.item);
    }
    if (step.event.type === 'failed') result.failed += 1;
    if (step.event.type === 'blocked') result.blocked += 1;
    try { onItem(step.event); } catch { /* a listener must not stop the flush */ }
    if (step.stop) { result.stopped = 'retry'; break; }
  }
  return result;
}

/** The uuids in the outbox right now. Take it just before a sync starts; see `tidyProvisional`. */
export async function queuedUuids(outbox) {
  return new Set((await outbox.list()).map((i) => i.uuid));
}

/**
 * Remove provisional rows whose record has left the outbox. Run after a sync:
 * the server's rows have replaced the provisional ones wherever the server
 * has them, so what is left is a projection its views do not contain, which
 * would otherwise linger marked pending forever. Returns how many records
 * were tidied.
 *
 * `queuedBeforeSync` (from `queuedUuids`, taken as the sync started) is what
 * makes that true. A record sent *during* the sync — by a flush running
 * beside it — may have reached the server after the sync read it; its
 * provisional rows are all the device has of it until the next sync, so they
 * stay. Only records already gone when the sync started are tidied.
 */
export async function tidyProvisional({ rowStore, outbox, queuedBeforeSync }) {
  const queued = await queuedUuids(outbox);
  const stale = (await rowStore.provisionalRecords())
    .filter((uuid) => !queued.has(uuid) && !queuedBeforeSync.has(uuid));
  for (const uuid of stale) {
    // eslint-disable-next-line no-await-in-loop
    await rowStore.deleteProvisional(uuid);
  }
  return stale.length;
}
