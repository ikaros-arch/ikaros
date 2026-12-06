/**
 * Phase I.3 step 7: serve the small, near-static lookup views from the local
 * mirror even when online.
 *
 * The win is startup. `useExcavationData` refetches a dozen lookups on *every*
 * app start before the UI is usable, and the mirror already holds all of them
 * — so on the iPad that round trip is pure latency. These are the views that
 * change rarely, are never edited mid-session by the person reading them, and
 * are small enough that a whole-view revalidation costs little.
 *
 * **Stale-while-revalidate, not cache-first.** The cached rows are returned
 * immediately and a freshness-checked refresh runs behind the read, so the
 * *next* read is current. `makeRequest` resolves once and has no way to push a later value to
 * its caller — there is no react-query here — so a caller that has already
 * rendered keeps the rows it got. For near-static vocabularies that is the
 * right trade; it would not be for a bag list.
 *
 * **What is deliberately NOT here:**
 *  - `list_projects`, `list_areas`, `list_trenches` — the Settings scope
 *    picker's sources, fetched with `X-Skip-Scope` precisely so the user can
 *    *widen* a scope. A full mirror means the cache would answer those
 *    correctly (that was the objection under scoping, and it is gone), but a
 *    trench created since the last sync would be absent, and a trench missing
 *    from the picker is a trap: the user cannot scope to it at all, and
 *    nothing on screen explains why. Live until there is a reason otherwise.
 *  - `edit_actor`. It looks like a lookup and was briefly listed as one, but
 *    it carries the reader's own `settings`, and `settings.menuAccess` decides
 *    which buttons are enabled. Two things make caching it actively wrong.
 *    It is mutable per-user state, so staleness is confusing in the way a
 *    vocabulary's is not — the user changes a setting and the app ignores
 *    them. And migration 061 excluded `settings` from `prod.actor`'s audit
 *    trigger (to stop a settings save dirtying 35 MB of joined views), which
 *    means a settings change produces *no audit event at all*: the freshness
 *    probe below would answer "unchanged" forever and the cached row would
 *    never refresh. Frozen settings, no symptom, no recovery short of a full
 *    resync. It is one small request; read it live.
 *  - the `list_*` record lists and `edit_*` record views — the next two
 *    increments in the Phase I.3 priority order, and the ones where staleness
 *    actually misleads.
 *
 * **Write-through is the caller's job.** Nine call sites run
 * `refreshExcavationData()` immediately after creating a record; served from
 * cache, those would hand back rows without the new record and the user would
 * watch their own context fail to appear in a picker. `useExcavationData`
 * therefore takes `{ live: true }` for exactly that case, which sets
 * `X-Live-Only` and bypasses everything here.
 */
import { parseTableName } from 'services/scopeFilter';
import { OFFLINE_VIEWS_BY_NAME } from './manifest';
import { NEVER_SYNCED } from './plan';

/**
 * Views safe to answer from the mirror while online. Every one is global
 * (nothing in `SCOPE_MAP` whose rows depend on the active scope), effectively
 * append-only in practice, and small — the largest, `list_context_asu`, is
 * 2,943 rows.
 */
export const LOOKUP_VIEWS = new Set([
  'list_terms',
  'list_phases',
  'list_relations',
  'list_equipment',
  'list_finds_lookup',
  'list_bags_lookup',
  'list_context',
  'list_context_asu',
]);

/** Does this query string address a view we will answer from the mirror? */
export function isLookupView(tableQuery) {
  return LOOKUP_VIEWS.has(parseTableName(tableQuery));
}

/**
 * Views with a refresh in flight. The only guard needed: it stops concurrent
 * reads of the same view stacking refreshes, which is a real race rather
 * than a guess about read frequency.
 *
 * There is deliberately no time-based throttle. An earlier version refused
 * to refresh a view more than once every five minutes, which was wrong twice
 * over: the number was arbitrary, and it meant a term added by a colleague
 * could stay invisible for five minutes. It was defending against a read
 * pattern this app does not have — each of these views is read from exactly
 * one place (`hooks/getData.js`, one `Promise.all` per `fetchData`), and
 * components read the result from Zustand rather than re-querying. What
 * makes a refresh cheap is `api.offline_freshness`, not refusing to do it.
 */
const inFlight = new Set();

/** Test seam: forget what is in flight. */
export function resetRevalidationState() {
  inFlight.clear();
}

/** How many rows a lookup refresh will accept before it distrusts its own assumption. */
export const LOOKUP_PAGE_CAP = 10000;

/**
 * Bring one lookup up to date in the mirror, behind the read it followed.
 *
 * **Asks before fetching.** `api.offline_freshness` answers "did anything
 * behind this view change since my watermark?" with one indexed probe —
 * measured at ~1.3 ms server-side — so the overwhelmingly common case, where
 * nothing changed, costs a single small request and no data transfer. Only a
 * view that actually moved is refetched. That is the difference between
 * caching lookups and merely deferring the same traffic off the critical
 * path, which is all an unconditional refetch would have achieved.
 *
 * `request` is injected rather than imported: the live request lives in
 * `services/query.jsx`, which imports this module, so importing it back
 * would close a cycle. It must skip both the cache and the scope filter —
 * the mirror stores every row unscoped, so a scoped refetch would replace a
 * complete view with a filtered one.
 *
 * Failure is swallowed on purpose. This runs detached from the read that
 * triggered it, so a rejection has nobody to report to and must not surface
 * as an unhandled rejection; the cached rows stay as they were and the next
 * read tries again. Nothing is lost either way, because the next real sync
 * refreshes the view regardless.
 *
 * @param {{view: string, request: Function, getRowStore: Function,
 *   onError?: Function}} opts
 * @returns {Promise<boolean>} whether rows were actually replaced
 */
export async function revalidateLookup({
  view, request, getRowStore, onError = () => {},
}) {
  const entry = OFFLINE_VIEWS_BY_NAME[view];
  if (!entry || inFlight.has(view)) return false;

  inFlight.add(view);
  try {
    const rowStore = await getRowStore();
    const meta = await rowStore.getMeta(view);
    const sinceXid = meta?.syncedAtXid ?? NEVER_SYNCED;

    const freshness = await request('post', 'rpc/offline_freshness', {
      p_views: [view], p_since_xid: sinceXid,
    });
    // Only skip on an explicit "nothing changed". A missing or malformed
    // answer is treated as changed, never as up to date.
    if (freshness?.[0]?.changed === false) return false;

    // Taken before the fetch, so a commit landing mid-refetch is caught by
    // the next probe rather than silently missed by this one.
    const [watermark] = await request('post', 'rpc/offline_sync_watermark', {});
    const rows = await request('get', `${view}?order=${entry.pk}&limit=${LOOKUP_PAGE_CAP}`);

    // A full page back means the view outgrew the single-page assumption.
    // Replacing would silently truncate the mirror, so leave it alone and
    // let the real sync, which pages properly, handle it.
    if (!Array.isArray(rows) || rows.length >= LOOKUP_PAGE_CAP) return false;

    await rowStore.replaceView(view, rows, entry.pk);
    // Advance the xid so the next probe can answer "unchanged", but keep the
    // old `syncedAt`: that drives the "data as of ..." chip, and refreshing
    // a vocabulary must not claim the whole dataset is current.
    await rowStore.setMeta(view, {
      syncedAtXid: watermark.since_xid,
      syncedAt: meta?.syncedAt ?? '',
    });
    return true;
  } catch (error) {
    onError(error);
    return false;
  } finally {
    inFlight.delete(view);
  }
}
