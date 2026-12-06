/**
 * Turn an `api.offline_delta` response (or a first-ever sync) into a per-view
 * plan — row-level upsert or whole refetch — and give the "prepare for
 * offline" UI a size estimate before it commits to a download.
 *
 * Phase I.1's `viewsToRefetch` lived here, turning `api.offline_freshness`'s
 * per-view booleans into a refetch list. `planFromDelta` replaced it; if the
 * foreground poll (which is meant to probe the cheap freshness RPC before
 * calling the delta) ever needs that mapping back, it is in the history.
 *
 * One shared watermark for the whole snapshot, not one per view: a sync
 * cycle takes a single `since_xid` from `api.offline_sync_watermark()`,
 * checks every mirrored view against it, applies whatever changed, then
 * stores ONE new watermark for the whole snapshot — including views that
 * didn't change this round. That is safe (nothing happened on an unchanged
 * view between the old and new watermark, by definition) and far simpler
 * than tracking a separate "since" per view.
 */

/** Pass as `since_xid` for a view/snapshot that has never been synced — "everything changed". */
export const NEVER_SYNCED = 1;

/** Rows per page when refetching a view whole (`fetchAllRows`). */
export const ROWS_PER_PAGE = 1000;

/**
 * How many uuids fit in one `pk=in.(…)` URL. 40 — the same figure the old
 * chunked scope filters used, from the same measurement (2026-10-03, against
 * the deployed API: ~1.9 KB of URL is fine, ~3.7 KB returns 502, and 40
 * uuids is ~1.5 KB).
 */
export const UUIDS_PER_REQUEST = 40;

/**
 * Decide per view whether to apply a row-level delta or refetch the view
 * whole, given an `api.offline_delta` response (Phase I.3, migration 063).
 *
 * `mode: 'whole'` from the server is binding; `mode: 'rows'` is ADVISORY,
 * and this is where that advice gets taken or overruled. The server
 * deliberately does not make the call, because it does not know how many
 * rows each device holds and counting a view costs it real time (31 ms for
 * list_bags, 133 ms for list_objects, measured 2026-10-04) — whereas the
 * client already tracks row counts in `view_rows`.
 *
 * The comparison is round trips, not rows, because that is what actually
 * costs time on a receiver's hotspot: fetching N rows by pk takes
 * ceil(N / UUIDS_PER_REQUEST) requests, refetching the view takes
 * ceil(rows / ROWS_PER_PAGE). So the crossover falls out of the two
 * transport limits rather than being a tuned constant — about 4% of a
 * view, i.e. ~1,240 rows for list_bags (30,589 rows) and ~4,360 for
 * edit_object_pottery (108,479). A never-synced view has 0 cached rows, so
 * `wholeRequests` is 1 and any delta loses: a first sync fetches whole,
 * which is what we want.
 *
 * @param {{view_name: string, mode: string, touched: string[]|null, deleted: string[]|null}[]} deltaResults
 * @param {string[]} allViewNames every view the manifest expects a result for
 * @param {(view: string) => number} cachedRowCount rows currently held, per view
 * @returns {{view: string, action: 'none'|'rows'|'whole', touched: string[], deleted: string[]}[]}
 */
export function planFromDelta(deltaResults, allViewNames, cachedRowCount) {
  const byView = new Map(deltaResults.map((r) => [r.view_name, r]));
  const whole = (view) => ({ view, action: 'whole', touched: [], deleted: [] });

  return allViewNames.map((view) => {
    const result = byView.get(view);
    // A view the server didn't answer for is treated as changed, never as up
    // to date: a missing answer must never read as "nothing to do".
    if (!result || result.mode === 'whole') return whole(view);

    const touched = result.touched ?? [];
    const deleted = result.deleted ?? [];
    if (result.mode === 'none' || (touched.length === 0 && deleted.length === 0)) {
      return { view, action: 'none', touched: [], deleted: [] };
    }

    const byPkRequests = Math.ceil(touched.length / UUIDS_PER_REQUEST);
    const wholeRequests = Math.max(1, Math.ceil(cachedRowCount(view) / ROWS_PER_PAGE));
    if (byPkRequests >= wholeRequests) return whole(view);

    return { view, action: 'rows', touched, deleted };
  });
}

/** Fallback bytes-per-row when a view has no entry in `bytesPerRowByView` — Step 0's rough median. */
export const DEFAULT_BYTES_PER_ROW = 300;

/**
 * Rough payload estimate for the "prepare for offline" size display.
 * @param {Record<string, number>} rowCountByView from a cheap `count=exact&limit=0` probe per view
 * @param {Record<string, number>} [bytesPerRowByView] overrides, e.g. from Step 0's measurements
 * @returns {{ totalBytes: number, perView: Record<string, number> }}
 */
export function estimateDataSize(rowCountByView, bytesPerRowByView = {}) {
  const perView = {};
  let totalBytes = 0;
  for (const [view, count] of Object.entries(rowCountByView)) {
    const bytes = count * (bytesPerRowByView[view] ?? DEFAULT_BYTES_PER_ROW);
    perView[view] = bytes;
    totalBytes += bytes;
  }
  return { totalBytes, perView };
}

/**
 * Thumbnail-prefetch estimate. 18 kB is the measured mean of real
 * `!400,400` IIIF derivatives (2026-10-03, 5 random bag photos); Step 0's
 * earlier 36 kB figure was twice that and is superseded.
 * @param {number} photoCount
 * @param {number} [avgBytesPerThumbnail]
 */
export function estimateMediaSize(photoCount, avgBytesPerThumbnail = 18_000) {
  return photoCount * avgBytesPerThumbnail;
}
