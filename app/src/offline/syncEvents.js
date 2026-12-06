/**
 * Tells the UI that the offline write state changed (Phase I.2, WP6), so the
 * sync status (top bar, queue list) can re-read it instead of polling.
 *
 *  - 'outbox': something was queued, edited, sent, failed, put back or discarded;
 *  - 'synced': a sync cycle finished (the mirror and "data as of" moved).
 *
 * Deliberately imports nothing: the outbox, the stores and the request layer
 * all reach it, and it must not close an import cycle between them.
 */
const listeners = new Set();

/** @param {(type: 'outbox'|'synced') => void} fn @returns {() => void} unsubscribe */
export function onSyncEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitSyncEvent(type) {
  for (const fn of listeners) {
    try { fn(type); } catch { /* a listener's failure is its own */ }
  }
}
