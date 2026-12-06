/**
 * The offline write queue (Phase I.2, WP1): records created on the device
 * while offline, waiting to be sent to the server.
 *
 * Same database as the mirror (`sqliteRowStore.js` defines the `outbox`
 * table) and the same injected, `SQLiteDBConnection`-shaped `db`, but a
 * separate store, as `mediaStore.js` is: the mirror holds copies of server
 * data and can always be refetched, while this holds records that exist
 * *nowhere else yet*. That difference is why the mirror's `clear()` ("Delete
 * offline data") leaves this table alone.
 *
 * One item per record, keyed by its client-generated uuid:
 *
 *  - **Create** (`enqueue`): the payload a create form would have POSTed.
 *    Replayed as an idempotent upsert, `?on_conflict=uuid` with
 *    `resolution=ignore-duplicates`, proven on prod in WP0 — a repeat
 *    answers `201 []`. So re-sending an item whose reply was lost is always
 *    safe, which is what makes `recover()` below safe.
 *  - **Edit before sync** (`mergePayload`): the record does not exist on the
 *    server yet, so an edit is folded into the queued payload rather than
 *    queued as a PATCH (decision 1, amended 2026-10-10). Once an item has
 *    been sent it is gone from here, the record is a server record, and
 *    edits to it are online edits like any other.
 *
 * Order is FIFO by `id` (AUTOINCREMENT, so an id is never reused after a
 * discard). Creation order already respects dependencies — a bag cannot be
 * recorded in a context before the context is — so no dependency graph.
 *
 * Statuses: `queued` → `sending` → (deleted on success) | `failed`.
 * `failed` is not retried automatically: it means the server refused the
 * item (a 4xx), which retrying unchanged would repeat. A merge (the user
 * fixing the record) or `requeue` puts it back to `queued`.
 *
 * `runExclusive` is the lock between the flush and everything that edits or
 * removes an item. The flush runs each item's send inside it, so a merge
 * never lands on a payload that is already on the wire and then gets lost.
 * It is in-process only; there is one JS context per app.
 */

import { stripPending } from './provisional';

/**
 * Bumped when a queued payload written by an older build could no longer be
 * applied as-is (an `edit_*` view losing or renaming a column). A replay that
 * finds an older version must migrate the payload or surface it, never send
 * it blindly.
 */
export const OUTBOX_SCHEMA_VERSION = 1;

const COLUMNS = 'id, created_at, updated_at, view, uuid, payload, status, attempts, last_error, schema_version';

function toItem(r) {
  return {
    id: Number(r.id),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    view: r.view,
    uuid: r.uuid,
    payload: JSON.parse(r.payload),
    status: r.status,
    attempts: Number(r.attempts),
    lastError: r.last_error ?? null,
    schemaVersion: Number(r.schema_version),
  };
}

/**
 * @param {{execute: Function, run: Function, query: Function}} db
 * @param {{now?: () => string, onChange?: () => void}} [opts]
 *   `onChange` is called after every change to the queue (WP6: the sync
 *   status UI re-reads on it rather than polling), with `{op: 'add', uuid}`
 *   for a new item and `{op: 'change'}` for anything else.
 */
export function createOutbox(db, { now = () => new Date().toISOString(), onChange = () => {} } = {}) {
  let tail = Promise.resolve();
  const changed = (event = { op: 'change' }) => {
    try { onChange(event); } catch { /* the UI's problem, not the queue's */ }
  };

  /**
   * Run `fn` with the outbox to itself. Not re-entrant: calling a locked
   * method (`mergePayload`, `discard`) from inside `fn` deadlocks; use the
   * plain ones (`markDone`, `markFailed`, …) there.
   */
  function runExclusive(fn) {
    const result = tail.then(() => fn());
    tail = result.catch(() => {});
    return result;
  }

  async function findByUuid(uuid) {
    const { values } = await db.query(`SELECT ${COLUMNS} FROM outbox WHERE uuid = ?`, [uuid]);
    return values.length ? toItem(values[0]) : null;
  }

  async function setStatus(id, status, { lastError = null, attempt = false } = {}) {
    await db.run(
      `UPDATE outbox SET status = ?, last_error = ?, attempts = attempts + ?, updated_at = ? WHERE id = ?`,
      [status, lastError, attempt ? 1 : 0, now(), id]
    );
    changed();
  }

  return {
    runExclusive,
    findByUuid,

    /**
     * Queue a create. Refuses a uuid that is already queued: a second create
     * for the same record is a bug upstream, and silently replacing the first
     * payload would lose what it held.
     */
    async enqueue({ view, uuid, payload }) {
      if (!view || !uuid) throw new Error('outbox.enqueue needs a view and a uuid');
      if (await findByUuid(uuid)) throw new Error(`outbox: ${uuid} is already queued`);
      const at = now();
      await db.run(
        'INSERT INTO outbox (created_at, updated_at, view, uuid, payload, status, attempts, schema_version) '
        + "VALUES (?, ?, ?, ?, ?, 'queued', 0, ?)",
        [at, at, view, uuid, JSON.stringify({ ...stripPending(payload), uuid }), OUTBOX_SCHEMA_VERSION]
      );
      changed({ op: 'add', uuid });
      return findByUuid(uuid);
    },

    /** Every item, oldest first — for the sync-status list (WP6). */
    async list() {
      const { values } = await db.query(`SELECT ${COLUMNS} FROM outbox ORDER BY id`, []);
      return values.map(toItem);
    },

    /**
     * The oldest `queued` item, or null: what the flush sends next.
     * `excluding`: ids the flush has decided to hold back this run (a record
     * waiting on one that failed), so it can move on past them.
     */
    async next({ excluding = [] } = {}) {
      const ids = excluding.map(Number).filter(Number.isFinite);
      const notIn = ids.length ? ` AND id NOT IN (${ids.map(() => '?').join(',')})` : '';
      const { values } = await db.query(
        `SELECT ${COLUMNS} FROM outbox WHERE status = 'queued'${notIn} ORDER BY id LIMIT 1`, ids
      );
      return values.length ? toItem(values[0]) : null;
    },

    /** `{queued, sending, failed, total}` — the pending badge. */
    async counts() {
      const { values } = await db.query('SELECT status, count(*) AS n FROM outbox GROUP BY status', []);
      const c = { queued: 0, sending: 0, failed: 0, total: 0 };
      for (const r of values) { c[r.status] = Number(r.n); c.total += Number(r.n); }
      return c;
    },

    /**
     * Fold an edit into a record that has not reached the server yet.
     * Returns the updated item, or null when there is no item for this uuid
     * — it has been sent (or never was queued), so the caller should treat
     * the edit as an ordinary online one. Waits out a send in progress.
     *
     * The view must match: the record page PATCHes the same `edit_*` view the
     * create form POSTed to, and a mismatch means something routed the edit
     * wrongly, which would otherwise be replayed into the wrong table.
     */
    mergePayload(uuid, view, patch) {
      return runExclusive(async () => {
        const item = await findByUuid(uuid);
        if (!item) return null;
        if (item.view !== view) {
          throw new Error(`outbox: edit to ${uuid} targets ${view}, but it was queued for ${item.view}`);
        }
        // stripPending: an edit saves the whole row the page loaded, which
        // for a pending record is the provisional row with its mark.
        const payload = { ...item.payload, ...stripPending(patch), uuid };
        await db.run(
          "UPDATE outbox SET payload = ?, status = 'queued', last_error = NULL, updated_at = ? WHERE id = ?",
          [JSON.stringify(payload), now(), item.id]
        );
        changed();
        return findByUuid(uuid);
      });
    },

    /**
     * Drop a queued or failed record. Returns the removed item (so the
     * caller can remove its provisional rows), or null if there was none.
     * Refusing to discard a parent with pending children is the caller's
     * job (WP4): only it knows which fields point at which records.
     */
    discard(uuid) {
      return runExclusive(async () => {
        const item = await findByUuid(uuid);
        if (!item) return null;
        await db.run('DELETE FROM outbox WHERE id = ?', [item.id]);
        changed();
        return item;
      });
    },

    // The flush's steps. Call these from inside `runExclusive`.
    markSending: (id) => setStatus(id, 'sending'),
    /** Sent and acknowledged (a row back, or `[]` for "already there"): forget it. */
    markDone: async (id) => {
      await db.run('DELETE FROM outbox WHERE id = ?', [id]);
      changed();
    },
    /** The server refused it. Spends an attempt; kept for the user to fix or discard. */
    markFailed: (id, error) => setStatus(id, 'failed', { lastError: String(error ?? ''), attempt: true }),
    /**
     * Back to `queued` without spending an attempt: the network failed or
     * there was no real session, so the server never judged the item.
     */
    requeue: (id, reason = null) => setStatus(id, 'queued', { lastError: reason }),

    /**
     * Run once at start-up. An item left `sending` means the app died
     * mid-send, and whether the server got it is unknown. Re-sending is safe
     * because replay is idempotent, so it simply goes back in the queue.
     * Returns how many were recovered.
     */
    async recover() {
      const { changes } = await db.run(
        "UPDATE outbox SET status = 'queued', updated_at = ? WHERE status = 'sending'", [now()]
      );
      const n = Number(changes?.changes ?? 0);
      if (n) changed();
      return n;
    },
  };
}
