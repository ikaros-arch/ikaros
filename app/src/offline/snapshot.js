/**
 * The "prepare / update offline data" flow: take a watermark, ask the server
 * what changed since the last one, apply it, store the new watermark for
 * everything (see `plan.js`'s header for why one shared watermark, not one
 * per view).
 *
 * Phase I.3 changed what "apply it" means. `api.offline_freshness` reported
 * change per view, so any change refetched that view whole; `api.offline_delta`
 * reports it per row, so most syncs now upsert a handful of records. The
 * whole-view path remains for everything the delta cannot address — a
 * TRUNCATE, an unaudited base table, a view with no uuid pk, an iDig bulk
 * import past the server's cap, or simply a delta so large that fetching it
 * by pk would cost more round trips than refetching the view (`planFromDelta`
 * makes that last call, since only the client knows its own row counts).
 *
 * Phase I.3 also made the mirror unscoped — see `manifest.js`'s header for
 * why scoping and row-level sync cancelled each other's main objection. This
 * file therefore no longer resolves trench ids, builds chunked `in.(…)`
 * filters, orders views so a `parentIds` view follows its source, or records
 * the scope a snapshot was taken under. `applyScopeToQuery` still scopes
 * *reads* in `services/query.jsx`, exactly as before; it just has the full
 * mirror to filter against.
 *
 * `request`/`requestRaw` are injected (default: the real `makeRequest`/
 * `makeRequestRaw`) so this is testable without the Zustand store or axios —
 * same pattern as `gps/tcpSource.js` taking an injectable client.
 */
import { makeRequest, makeRequestRaw, LIVE_ONLY_HEADER } from 'services/query';
import { OFFLINE_VIEWS, OFFLINE_VIEW_NAMES, OFFLINE_VIEWS_BY_NAME } from './manifest';
import { withCheckinAggregates } from './apothiki';
import {
  NEVER_SYNCED, estimateDataSize, planFromDelta, ROWS_PER_PAGE, UUIDS_PER_REQUEST,
} from './plan';

const SNAPSHOT_KEY = 'snapshot';

/**
 * The currently running sync, if any.
 *
 * Two callers now write the mirror: the Settings card's Update button and the
 * background poll (`offline/poll.js`), and they live in different components,
 * so no local state can coordinate them. The guard belongs here anyway —
 * `prepareSnapshot` is the thing that must not overlap itself, whoever calls
 * it. Overlapping matters because a whole refetch clears a view before
 * streaming it back: a concurrent delta upserting into that gap would leave
 * rows the clearing pass then wipes, with a current watermark on top.
 */
let inFlight = null;

/** Whether a sync is running right now — for a UI that wants to show it. */
export function isSyncing() {
  return inFlight !== null;
}

/**
 * Headers every sync request carries.
 *
 * `X-Live-Only`: sync traffic must reach the network and fail loudly — never
 * be answered from the cache it is filling.
 *
 * `X-Skip-Scope`: without this the mirror is not actually full.
 * `makeRequest` applies `applyScopeToQuery` to every view in `SCOPE_MAP`, so
 * the 12 list views would still be filtered by whatever Data Scope the
 * device has set, while `snapshotKey` no longer records the scope — meaning
 * a later scope change would leave the cache quietly incomplete with nothing
 * to trigger a refetch. The mirror has to be fetched unscoped and filtered
 * on read; see `manifest.js`'s header.
 */
const SYNC_HEADERS = { [LIVE_ONLY_HEADER]: '1', 'X-Skip-Scope': '1' };

export const liveRequest = (method, table, data = {}, headers = {}) => (
  makeRequest(method, table, data, { ...headers, ...SYNC_HEADERS })
);
const liveRequestRaw = (method, table, data = {}, headers = {}) => (
  makeRequestRaw(method, table, data, { ...headers, ...SYNC_HEADERS })
);

/**
 * What a stored snapshot was built from. A changed manifest (new views, a
 * different pk) means rows the server's delta can't tell us about, so it
 * forces a full refetch. The scope used to be part of this key — it no
 * longer is, because the mirror is unscoped, which means changing the Data
 * Scope is now free: it re-filters the same cached rows instead of
 * invalidating the whole snapshot.
 */
export function snapshotKey() {
  return JSON.stringify({ views: OFFLINE_VIEWS });
}

/**
 * The views a new manifest only *adds* to the stored one, or null if it
 * changed in any other way (a view dropped, a pk changed) — which still
 * forces the full refetch. Pure.
 *
 * Why it matters: adding a view used to change the key and re-download the
 * whole ~460 MB mirror on every device at its next sync, in the field too.
 * The views already held are still exactly right; only the new ones are
 * missing (Phase I.2 WP8 added the four `edit_photo_*`, 2026-10-11).
 */
export function addedViews(storedKey, currentViews = OFFLINE_VIEWS) {
  let stored;
  try { stored = JSON.parse(storedKey)?.views; } catch { return null; }
  if (!Array.isArray(stored)) return null;
  const current = new Map(currentViews.map((v) => [v.view, v.pk]));
  if (stored.some((v) => current.get(v.view) !== v.pk)) return null;
  const had = new Set(stored.map((v) => v.view));
  const added = currentViews.filter((v) => !had.has(v.view)).map((v) => v.view);
  return added.length ? added : null;
}

/** The lowest `syncedAtXid` across the given views — the safe "since" baseline for a sync cycle. */
export async function getGlobalWatermark(rowStore, viewNames) {
  // One batched read: the poll calls this every tick (see getMetaMany).
  const metas = await rowStore.getMetaMany(viewNames);
  let min = null;
  for (const view of viewNames) {
    const xid = metas.get(view)?.syncedAtXid ?? NEVER_SYNCED;
    if (min === null || xid < min) min = xid;
  }
  return min ?? NEVER_SYNCED;
}

/**
 * The most recent `syncedAt` across the manifest, for the "data as of …" UI
 * (the top bar chip, `OfflineDataCard.jsx`) — `null` if nothing has ever
 * synced. ISO-8601 timestamps sort lexically, so a plain string max works.
 */
export async function getLastSyncedAt(rowStore, viewNames = OFFLINE_VIEW_NAMES) {
  const metas = await rowStore.getMetaMany(viewNames);
  let latest = null;
  for (const meta of metas.values()) {
    if (meta?.syncedAt && (latest === null || meta.syncedAt > latest)) latest = meta.syncedAt;
  }
  return latest;
}

/** @returns {Promise<{sinceXid: number, serverTime: string}>} */
export async function fetchWatermark(request = liveRequest) {
  const [row] = await request('post', 'rpc/offline_sync_watermark', {});
  return { sinceXid: row.since_xid, serverTime: row.server_time };
}

/**
 * Which rows changed, per view (migration 063). Replaces the per-view
 * boolean of `api.offline_freshness`.
 * @returns {Promise<{view_name: string, mode: string, touched: string[]|null,
 *   deleted: string[]|null, unaudited_tables: string[]|null}[]>}
 */
export async function fetchDelta(viewNames, sinceXid, request = liveRequest) {
  return request('post', 'rpc/offline_delta', { p_views: viewNames, p_since_xid: sinceXid });
}

/**
 * The cheap "did anything change?" probe (migration 058): one boolean per
 * view from a single indexed lookup, ~1.3 ms server-side.
 *
 * `api.offline_delta` supersedes this for *applying* a change, not for
 * *detecting* one. Resolving a delta costs 23-1,130 ms per view (measured
 * 2026-10-04), so asking all 66 views what changed is far more expensive
 * than asking whether anything did. The foreground poll probes with this and
 * calls the delta only for the views it flags — see `offline/poll.js`.
 *
 * @returns {Promise<{view_name: string, changed: boolean, unaudited_tables: string[]|null}[]>}
 */
export async function fetchFreshness(viewNames, sinceXid, request = liveRequest) {
  return request('post', 'rpc/offline_freshness', { p_views: viewNames, p_since_xid: sinceXid });
}

/**
 * Page through a view, handing each page to `onPage` and keeping none of it.
 *
 * This is the memory-safe shape, and under a full mirror it is the only
 * viable one. `api.edit_object_pottery` is 108,479 rows: accumulating it as
 * parsed JS objects, then building one `INSERT OR REPLACE` statement per row
 * for a single `replaceView`, peaks at several hundred MB for that one view
 * — enough for WKWebView to be killed, which surfaces to the app as an
 * axios "Network Error" on whatever request was in flight rather than as
 * anything resembling an out-of-memory condition. Scoping used to keep every
 * view small enough to hide this.
 *
 * Deep `OFFSET` is not the problem it often is here: measured 2026-10-04,
 * `edit_object_pottery` costs 3.5 ms at offset 0 and 64 ms at offset 100,000,
 * because the planner walks the pk index. So plain offset paging is fine and
 * keyset pagination would be premature.
 */
export async function fetchPages(view, pk, request = liveRequest, onPage = () => {}) {
  let offset = 0;
  let total = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- pages must be sequential (offset depends on the previous page)
    const page = await request('get', `${view}?order=${pk}&limit=${ROWS_PER_PAGE}&offset=${offset}`);
    total += page.length;
    // eslint-disable-next-line no-await-in-loop -- the point is to finish with this page before fetching the next
    if (page.length) await onPage(page);
    if (page.length < ROWS_PER_PAGE) break;
    offset += ROWS_PER_PAGE;
  }
  return total;
}

/**
 * All rows of one view, in memory. Convenient for small views and tests;
 * prefer `fetchPages` for anything that might be large — see its header for
 * what accumulating a big view costs on a device.
 */
export async function fetchAllRows(view, pk, request = liveRequest) {
  const rows = [];
  // Spreading is safe here only because a page is bounded at ROWS_PER_PAGE;
  // spreading a whole view would exceed the engine's argument-count limit
  // (the "Maximum call stack size exceeded" crash seen on device 2026-10-03).
  await fetchPages(view, pk, request, (page) => { rows.push(...page); });
  return rows;
}

/**
 * Just the named rows of a view, for a row-level delta. Chunked to keep each
 * URL under the API's limit — see `UUIDS_PER_REQUEST`.
 */
export async function fetchRowsByPk(view, pk, pks, request = liveRequest) {
  let rows = [];
  for (let i = 0; i < pks.length; i += UUIDS_PER_REQUEST) {
    const chunk = pks.slice(i, i + UUIDS_PER_REQUEST);
    // concat, not push(...page): consistent with fetchAllRows, where a page
    // can be large enough to exceed the engine's argument-count limit.
    // eslint-disable-next-line no-await-in-loop -- chunks are few; sequential keeps server load predictable
    rows = rows.concat(await request('get', `${view}?${pk}=in.(${chunk.join(',')})`));
  }
  return rows;
}

/**
 * How many rows `probeView` pulls to measure a view's row size.
 *
 * 25, not 5: row sizes are skewed enough that a 5-row sample is badly
 * biased. Measured exactly against every row of the live views
 * (2026-10-04, `scripts/offline-cache/008_row_level_sync_feasibility.sql`),
 * `api.edit_bag_pottery` averages 4,920 B/row — p25 1,009 B, median
 * 3,623 B, p99 48,534 B — while its first five rows in *physical* order
 * average 1,007 B, i.e. the estimate was ~5× low. Raising the sample alone
 * does not fix that: 500 rows in physical order still gave 979 B, because
 * the physically-early rows are the sparsely-filled old ones. Ordering is
 * what fixes it (see `probeView`); 25 then lands within ~15% on every view
 * tried, and 100 was not measurably better for 4× the payload.
 *
 * Cost of the whole estimate pass at this size: ~1.3 MB across the 66
 * manifest views, against ~0.3 MB at 5 rows.
 */
const SAMPLE_ROWS = 25;

/**
 * One request per view answering both "how many rows?" and "how big is a
 * row?": `Prefer: count=exact` puts the total in `Content-Range`, and the
 * sample rows it returns are measured for the size estimate. Measuring
 * beats the flat `DEFAULT_BYTES_PER_ROW`, which was out by up to 35×
 * (2026-10-04: `list_phases` 64 B/row, `edit_bag_pottery` 4.9 kB/row).
 *
 * `order=<pk>` is not cosmetic — it is what makes the sample unbiased.
 * Without it PostgREST returns whatever rows come first physically, which
 * correlates with age and therefore with how completely a record was
 * filled in. The pks here are `gen_random_uuid()` v4 values, so ordering
 * by one is uncorrelated with row content: a cheap quasi-random sample.
 * (If these tables ever move to time-ordered uuids — v7 or similar — that
 * property is lost and this needs revisiting.) The seven views keyed by
 * `type`/`value` instead of `uuid` do order by a meaningful value, so some
 * bias survives there, but all of them are small enough
 * (`list_relations` 9 rows, `list_terms` 82, `list_equipment` 135) that
 * the sample is a large fraction of the view anyway.
 *
 * @param {string} view
 * @param {Function} requestRaw
 * @param {number} sampleRows  0 to skip the size sample and only count
 * @param {string} pk       column to order the sample by; see above
 * @returns {Promise<{count: number, bytesPerRow: number|null}>}
 */
export async function probeView(
  view, requestRaw = liveRequestRaw, sampleRows = SAMPLE_ROWS, pk = 'uuid',
) {
  const parts = [
    // No ordering when we are not sampling: it would make the server sort
    // a whole view to return nothing.
    sampleRows > 0 && pk ? `order=${pk}` : '',
    `limit=${sampleRows}`,
  ].filter(Boolean);
  const res = await requestRaw(
    'get', `${view}?${parts.join('&')}`, {}, { Prefer: 'count=exact' }
  );
  const match = /\/(\d+)$/.exec(res.headers?.['content-range'] ?? '');
  const rows = Array.isArray(res.data) ? res.data : [];
  return {
    count: match ? Number(match[1]) : 0,
    bytesPerRow: rows.length ? Math.round(JSON.stringify(rows).length / rows.length) : null,
  };
}


/**
* The "how big would this be?" figure shown before committing to a download.
 * One probe per view now that the mirror is unscoped — no filters to build,
 * no source-view uuids to resolve first. Row size is sampled per view rather
 * than assumed; see `probeView` for why the sample is ordered.
 */
export async function estimateSnapshotSize(
  viewNames = OFFLINE_VIEW_NAMES,
  requestRaw = liveRequestRaw,
) {
  const rowCountByView = {};
  const bytesPerRowByView = {};
  for (const view of viewNames) {
    // eslint-disable-next-line no-await-in-loop -- one small request per view; sequential keeps server load predictable
    const probe = await probeView(view, requestRaw, SAMPLE_ROWS, OFFLINE_VIEWS_BY_NAME[view].pk);
    rowCountByView[view] = probe.count;
    if (probe.bytesPerRow !== null) bytesPerRowByView[view] = probe.bytesPerRow;
  }
  // rowCountByView comes back too: the photo views are in here already, so the caller
  // gets the thumbnail count without a second round of count requests.
  return { ...estimateDataSize(rowCountByView, bytesPerRowByView), rowCountByView };
}

/** Rows currently held per view, for `planFromDelta`'s rows-vs-whole decision. */
async function cachedRowCounts(rowStore) {
  const counts = {};
  // One grouped query, not one getRows() per view — parsing 441 MB of JSON to
  // count rows would cost more than the sync it is deciding about.
  const { byView = [] } = await rowStore.stats();
  for (const { view, rows } of byView) counts[view] = rows;
  return counts;
}

/**
 * Run one sync cycle: apply whatever changed, leave everything else as is,
 * advance every view's watermark to the new one regardless (see header).
 *
 * @param {{ rowStore: import('./rowStore').RowStore, onProgress?: (p: object) => void,
 *   request?: Function, requestRaw?: Function }} opts
 * @returns {Promise<{refetched: string[], upserted: string[], syncedAtXid: number, syncedAt: string}>}
 *   `refetched` = views pulled whole, `upserted` = views that took a row-level delta.
 */
export async function prepareSnapshot(opts) {
  // A background tick asks to be skipped rather than queued (staying current
  // is the goal; a backlog cannot do that better). A user pressing Update
  // waits instead — the button must not silently do nothing.
  if (inFlight) {
    if (opts.skipIfBusy) return { refetched: [], upserted: [], skipped: true };
    await inFlight.catch(() => {}); // its failure is its own caller's to report
  }
  inFlight = runSnapshot(opts);
  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

async function runSnapshot({
  rowStore, onProgress = () => {}, request = liveRequest,
}) {
  // Always the whole manifest. A subset is tempting for the background poll
  // — only sync what a freshness probe flagged — but it cannot work: the
  // watermark is shared (see plan.js), and `getGlobalWatermark` takes the
  // MINIMUM across all views. Advancing only a subset leaves that minimum
  // where it was, so the next probe asks the same question from the same xid
  // and re-detects the same views, forever. Observed on the iPad 2026-10-05
  // as `edit_actor` being refetched on every single tick. The probe gates
  // whether to sync; it does not get to choose what.
  const viewNames = OFFLINE_VIEW_NAMES;
  const key = snapshotKey();
  const storedKey = await rowStore.getSyncMeta(SNAPSHOT_KEY);
  // Views new to the manifest are fetched whole; the rest carry on from
  // their watermark (see addedViews). Anything else that changed the
  // manifest still means refetching everything.
  const added = storedKey && storedKey !== key ? addedViews(storedKey) : null;
  const manifestChanged = storedKey !== key && !added;
  const deltaViews = added ? viewNames.filter((v) => !added.includes(v)) : viewNames;
  const sinceXid = manifestChanged ? NEVER_SYNCED : await getGlobalWatermark(rowStore, deltaViews);
  // Taken before the delta/fetch, so a commit landing mid-sync is caught by
  // the *next* cycle rather than silently missed by this one.
  const { sinceXid: newXid } = await fetchWatermark(request);

  // Nothing cached (first sync, or a manifest change invalidating what is):
  // every view has to be fetched whole regardless, so do not ask the server
  // what changed. Besides being pointless, the question is expensive —
  // `p_since_xid = NEVER_SYNCED` means "everything since the beginning of
  // time", and answering it for all 66 views used to run past the API
  // proxy's read timeout and surface as a bare "Network Error" (iPad,
  // 2026-10-04). Migration 064 made the RPC bound that work, but not asking
  // is still both cheaper and clearer.
  const delta = sinceXid === NEVER_SYNCED
    ? viewNames.map((v) => ({ view_name: v, mode: 'whole', touched: null, deleted: null }))
    : [
      ...await fetchDelta(deltaViews, sinceXid, request),
      ...(added ?? []).map((v) => ({ view_name: v, mode: 'whole', touched: null, deleted: null })),
    ];

  const counts = await cachedRowCounts(rowStore);
  const plan = planFromDelta(withCheckinAggregates(delta), viewNames, (view) => counts[view] ?? 0)
    .filter((p) => p.action !== 'none');

  onProgress({ phase: 'start', total: plan.length });
  const refetched = [];
  const upserted = [];
  let done = 0;
  for (const { view, action, touched, deleted } of plan) {
    onProgress({ phase: 'view', view, done, total: plan.length });
    const { pk } = OFFLINE_VIEWS_BY_NAME[view];

    if (action === 'whole') {
      // Streamed page by page rather than fetched whole then stored, because
      // a full mirror makes some views too big to hold in memory (see
      // `fetchPages`). The cost is that the replace is no longer one atomic
      // swap: an interruption leaves the view half-written. So mark it
      // never-synced first — `getGlobalWatermark` takes the minimum across
      // views, so a crash here forces the next sync to refetch everything
      // rather than letting a partial view look current and never heal.
      // The real watermark is written once, after every view has landed.
      // eslint-disable-next-line no-await-in-loop
      const prior = await rowStore.getMeta(view);
      // eslint-disable-next-line no-await-in-loop
      await rowStore.setMeta(view, { syncedAtXid: NEVER_SYNCED, syncedAt: prior?.syncedAt ?? '' });
      // eslint-disable-next-line no-await-in-loop -- clear, then stream; views are kept sequential for predictable, cancellable progress
      await rowStore.replaceView(view, [], pk);
      // eslint-disable-next-line no-await-in-loop
      await fetchPages(view, pk, request, (page) => rowStore.upsertRows(view, page, pk));
      refetched.push(view);
    } else {
      // eslint-disable-next-line no-await-in-loop
      const rows = touched.length ? await fetchRowsByPk(view, pk, touched, request) : [];
      // Asked for these pks and got fewer back: with an unscoped mirror there
      // is no filter left to explain the difference, so they are gone from the
      // view — whether deleted outright or moved out of its own WHERE clause.
      // The server's `deleted` cannot see that second case, which is why this
      // diff exists rather than trusting `deleted` alone.
      const returned = new Set(rows.map((r) => String(r[pk])));
      const missing = touched.filter((id) => !returned.has(String(id)));
      // eslint-disable-next-line no-await-in-loop
      if (rows.length) await rowStore.upsertRows(view, rows, pk);
      const gone = [...deleted, ...missing];
      // eslint-disable-next-line no-await-in-loop
      if (gone.length) await rowStore.deleteRows(view, gone);
      upserted.push(view);
    }
    done += 1;
  }

  const syncedAt = new Date().toISOString();
  for (const view of viewNames) {
    // eslint-disable-next-line no-await-in-loop
    await rowStore.setMeta(view, { syncedAtXid: newXid, syncedAt });
  }
  await rowStore.setSyncMeta(SNAPSHOT_KEY, key);
  // A manifest change rewrote every view, leaving the old rows as free pages
  // the file would otherwise keep forever.
  if (manifestChanged) await rowStore.compact();
  onProgress({ phase: 'done', total: plan.length, done });

  return { refetched, upserted, syncedAtXid: newXid, syncedAt };
}
