/**
 * Which records exist only on this device right now (Phase I.2): the uuids
 * in the outbox, held in memory so the request layer can ask on every GET.
 *
 * Why the request layer needs it: online, reads go to the server — and a
 * record that is still queued, or that the server refused, is not there. Its
 * page then found nothing and fell back to the overview (WP6 device test,
 * 2026-10-11: a failed context could not be opened to fix it). So a GET that
 * names one of these uuids is answered from the mirror instead, online too.
 *
 * Kept current from the outbox's change signal (offlineStore.js). An add is
 * applied at once, so a record is findable the instant it is queued; other
 * changes re-read the queue. A record lingering here briefly after it was
 * sent is harmless: the mirror still has its provisional rows until the next
 * sync replaces them.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

let pending = new Set();

export function addPending(uuid) {
  if (uuid) pending.add(String(uuid).toLowerCase());
}

export function setPending(uuids) {
  pending = new Set(uuids.map((u) => String(u).toLowerCase()));
}

export function hasPending() {
  return pending.size > 0;
}

/**
 * Does this query name a record that exists only on the device — as the
 * record itself (`uuid=eq.X`) or as a parent (`parent_filldeposit=eq.X`,
 * `context=eq.X`, …)? Only the part after `?` counts.
 */
export function queryRefersToPending(queryString) {
  if (!pending.size) return false;
  const q = String(queryString);
  const i = q.indexOf('?');
  if (i < 0) return false;
  const matches = decodeURIComponent(q.slice(i + 1)).match(UUID) ?? [];
  return matches.some((u) => pending.has(u.toLowerCase()));
}
