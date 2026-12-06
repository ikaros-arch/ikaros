/**
 * Does the cache actually match the server? Diagnostic for Phase I.3's
 * row-level sync.
 *
 * This exists because of one specific failure mode. Every other way the
 * delta can be wrong is loud: a bad URL 400s, a missing view throws, a
 * truncate or an unaudited table falls back to a whole refetch. But if
 * `api.offline_base_columns` reports the wrong column set for a view — the
 * bug that migration 062's header documents, where mapping inheritance
 * children by `attnum` silently attributed the wrong column names — then
 * `api.offline_delta` concludes an UPDATE touched nothing the view reads,
 * reports `mode: 'none'`, and the cached rows go quietly stale. Nothing
 * errors. Nobody notices until a field tablet shows a vocabulary label that
 * was renamed three weeks ago.
 *
 * So: fetch each view whole, compare it against what is cached, and report
 * every difference. A whole refetch is correct by construction, which makes
 * it the yardstick. Note that this must cover views the delta reported as
 * *unchanged* — those are precisely where the silent failure hides — so a
 * meaningful run downloads everything (measured 440.9 MB across the 66
 * manifest views). Pass a subset of `views` for a cheaper, narrower check.
 *
 * Both sides stream, and the only state kept per view is a `pk -> hash` map
 * (see `rowHash`), because the first version held the serialised rows and
 * auditing two views was enough to kill the WebView. Even so, a 66-view run
 * builds a 611,321-entry map, so audit in batches on a device rather than
 * all at once.
 *
 * This reports rather than asserts. Someone editing records while the audit
 * runs produces real differences that are not bugs, so the result carries
 * `concurrentWrites`: the server watermark is read before and after, and a
 * change means at least one commit landed mid-audit and the differences
 * below may be innocent. Run it when the system is quiet, or re-run it to
 * see which differences persist.
 *
 * What to do with a finding:
 *  - `stale` (cached and server rows differ) — the delta missed an update.
 *    Suspect the view's column set: re-run section 5 of
 *    `scripts/offline-cache/008_row_level_sync_feasibility.sql` and check
 *    whether the columns that actually differ are in it.
 *  - `missing` (on the server, not cached) — an insert the delta never
 *    resolved, or a row that re-entered the view.
 *  - `extra` (cached, not on the server) — a delete that never propagated.
 *    Check 008 section 6b: a view that denormalises a label without
 *    exposing the corresponding uuid cannot be resolved row-wise.
 */
import { OFFLINE_VIEW_NAMES, OFFLINE_VIEWS_BY_NAME } from './manifest';
import { fetchPages, fetchWatermark, liveRequest } from './snapshot';
import { PENDING_FIELD } from './provisional';

/** Cached rows read per page. Only hashes are kept, so this bounds the live set, not the result. */
const CACHE_PAGE = 2000;

/**
 * A 64-bit content hash of a row, as a short string.
 *
 * Why a hash and not the canonical JSON it replaces: the comparison needs
 * one entry per cached row held in memory at once, and keeping the
 * serialised row made the audit unusable on device. `edit_bag_pottery`
 * averages 4,920 B/row, so 7,781 rows is ~38 MB of strings — plus a
 * canonicalised copy of every row allocated to build them. Auditing two
 * views took down the Web Inspector and left the iPad unresponsive
 * (2026-10-04). This folds the row into ~40 bytes without allocating an
 * intermediate object or string at all.
 *
 * Keys are walked in sorted order at every level, because key order is not
 * part of a row's meaning and nothing guarantees PostgREST preserves it
 * across requests. It has to recurse: `geom_contexts` and the photo views
 * carry nested GeoJSON, so a flat key sort would miss a difference inside a
 * geometry. Type is mixed in alongside the value so `1` and `"1"` differ,
 * and the structural markers keep `{a:{b:1}}` apart from `{a:1,b:1}`.
 *
 * Comparing hashes of parsed rows is fair, which is less obvious than it
 * looks: a cached row has been through `JSON.parse` → `JSON.stringify` →
 * `parse` while a freshly fetched one has only been parsed once. That
 * cannot introduce a difference, because any loss already happened in the
 * first parse both share — `1.50` becomes the double 1.5 either way, and a
 * `numeric` wider than a double loses the same precision on both paths.
 *
 * 64 bits, compared only between rows with the same pk, puts a false
 * "unchanged" at around 1e-19 per row. A hash collision is not the thing to
 * worry about here.
 */
export function rowHash(row) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const mix = (s) => {
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x85ebca6b);
    }
  };
  const walk = (v) => {
    if (v === null || v === undefined) { mix('\x1cnull\x1c'); return; }
    if (Array.isArray(v)) {
      mix('\x1c[');
      for (const item of v) walk(item);
      mix('\x1c]');
      return;
    }
    if (typeof v === 'object') {
      mix('\x1c{');
      for (const k of Object.keys(v).sort()) {
        mix(k);
        mix('\x1c:');
        walk(v[k]);
      }
      mix('\x1c}');
      return;
    }
    mix(typeof v);
    mix('\x1c');
    mix(String(v));
  };
  walk(row);
  return `${h1 >>> 0}:${h2 >>> 0}`;
}

/** pk -> content hash, the only per-row state the comparison keeps. */
export function hashIndex(rows, pk) {
  const index = new Map();
  for (const row of rows) index.set(String(row[pk]), rowHash(row));
  return index;
}

/**
 * An incremental comparison: both sides stream a page at a time, and the only
 * state kept is one content hash per cached pk (see `rowHash`). On a full
 * mirror, holding either side whole is what gets the WebView killed.
 */
export function createDiff(view, pk, cachedHashes, sampleLimit = 5) {
  const cached = cachedHashes;
  const cachedCount = cached.size; // captured now: entries are consumed below
  const missing = [];
  const stale = [];
  let server = 0;

  return {
    /**
     * Matched rows are *deleted* from the cached map as they arrive, so
     * whatever remains at the end is by definition what the server never
     * sent — the `extra` set. That avoids a second structure holding every
     * server pk alongside the first holding every cached one, which halves
     * the per-view peak: `list_objects` has 124,765 rows, and a Set of 36-
     * character uuid strings is not cheap.
     *
     * Views have unique pks (verified across all 66, 2026-10-04), so a pk
     * cannot legitimately arrive twice; if one did, the second would be
     * reported as `missing`.
     */
    addServerRows(rows) {
      for (const row of rows) {
        const id = String(row[pk]);
        server += 1;
        const hash = cached.get(id);
        if (hash === undefined) missing.push(id);
        else {
          if (hash !== rowHash(row)) stale.push(id);
          cached.delete(id);
        }
      }
    },
    result() {
      const extra = [...cached.keys()];
      return {
        view,
        ok: missing.length === 0 && extra.length === 0 && stale.length === 0,
        cached: cachedCount,
        server,
        // Counts matter; a full pk dump of a 124k-row view does not. Keep a
        // handful of examples to look up by hand.
        missingCount: missing.length,
        extraCount: extra.length,
        staleCount: stale.length,
        missing: missing.slice(0, sampleLimit),
        extra: extra.slice(0, sampleLimit),
        stale: stale.slice(0, sampleLimit),
      };
    },
  };
}

/**
 * Compare one view's cached rows against a freshly fetched copy, both in
 * memory. The same logic `auditDelta` streams — kept for callers and tests
 * that already hold both sides, and small enough to afford it.
 */
export function diffRows(view, pk, cachedRows, serverRows, sampleLimit = 5) {
  const diff = createDiff(view, pk, hashIndex(cachedRows, pk), sampleLimit);
  diff.addServerRows(serverRows);
  return diff.result();
}

/**
 * Audit the cache against the server, view by view.
 *
 * @param {{rowStore: import('./rowStore').RowStore, views?: string[],
 *   request?: Function, sampleLimit?: number, onProgress?: (p: object) => void}} opts
 * @returns {Promise<{ok: boolean, concurrentWrites: boolean, checkedAt: string,
 *   views: object[]}>}
 */
export async function auditDelta({
  rowStore,
  views = OFFLINE_VIEW_NAMES,
  request = liveRequest,
  sampleLimit = 5,
  onProgress = () => {},
  onView = () => {},
}) {
  const { sinceXid: startXid } = await fetchWatermark(request);
  const results = [];

  onProgress({ phase: 'start', total: views.length });
  for (const [i, view] of views.entries()) {
    onProgress({ phase: 'view', view, done: i, total: views.length });
    const { pk } = OFFLINE_VIEWS_BY_NAME[view] ?? {};
    if (!pk) {
      results.push({ view, ok: false, error: 'not in the offline manifest' });
      // eslint-disable-next-line no-continue
      continue;
    }
    // Both sides stream. The cached side is read a page at a time and
    // reduced to one hash per pk as it goes, so neither the parsed rows nor
    // their serialised form is ever held for a whole view.
    const cached = new Map();
    for (let offset = 0; ; offset += CACHE_PAGE) {
      // eslint-disable-next-line no-await-in-loop -- pages must be sequential
      const page = await rowStore.getRowsPage(view, CACHE_PAGE, offset);
      for (const row of page) {
        // A provisional row (Phase I.2) is a record the server has not got
        // yet, so it would always show as `extra`. Leave it out: the audit
        // compares only what the server could have.
        // eslint-disable-next-line no-continue
        if (row[PENDING_FIELD]) continue;
        cached.set(String(row[pk]), rowHash(row));
      }
      if (page.length < CACHE_PAGE) break;
    }

    const diff = createDiff(view, pk, cached, sampleLimit);
    // Sequential on purpose — this downloads entire views and should not
    // hammer the API.
    // eslint-disable-next-line no-await-in-loop
    await fetchPages(view, pk, request, (page) => diff.addServerRows(page));
    const result = diff.result();
    results.push(result);
    // Reported as each view finishes, not only at the end: auditing
    // everything is heavy enough to die partway on a device, and a run that
    // crashes having told you nothing is worth very little.
    onView(result);

    // Yield between views. Everything this view allocated is unreachable by
    // now, but a tight await-loop never returns to the event loop, so on a
    // device the collector may not get a window before the next view starts
    // allocating — and this is the run that has to survive 441 MB of JSON.
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }
  onProgress({ phase: 'done', total: views.length, done: views.length });

  const { sinceXid: endXid } = await fetchWatermark(request);

  return {
    ok: results.every((r) => r.ok),
    concurrentWrites: endXid !== startXid,
    checkedAt: new Date().toISOString(),
    views: results,
  };
}

/** One-line-per-problem summary, for reading in a device console. */
export function formatAudit(audit) {
  const bad = audit.views.filter((v) => !v.ok);
  const lines = [
    `audit ${audit.ok ? 'PASS' : 'FAIL'} — ${audit.views.length} views, ${bad.length} with differences`,
  ];
  if (audit.concurrentWrites) {
    lines.push('NOTE: the server watermark moved during the audit, so some differences may be live edits rather than sync bugs');
  }
  for (const v of bad) {
    if (v.error) {
      lines.push(`  ${v.view}: ${v.error}`);
    } else {
      lines.push(
        `  ${v.view}: cached ${v.cached} / server ${v.server}`
        + ` — missing ${v.missingCount}, extra ${v.extraCount}, stale ${v.staleCount}`
        + (v.stale.length ? `  e.g. stale ${v.stale[0]}` : '')
        + (v.missing.length ? `  e.g. missing ${v.missing[0]}` : '')
        + (v.extra.length ? `  e.g. extra ${v.extra[0]}` : '')
      );
    }
  }
  return lines.join('\n');
}
