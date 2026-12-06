/**
 * Which PostgREST views the offline snapshot mirrors, and the primary key of
 * each.
 *
 * **Full mirror (Phase I.3 decision, 2026-10-04).** Every row of every view
 * below is mirrored, unscoped. Measured footprint: 440.9 MB of row JSON
 * across 611,321 rows (exact, not sampled — see the Phase I.3 notes in
 * [[Ikaros iOS App]]). Phase I.1 instead mirrored only what the device's
 * Data Scope filter selected, which is why this file used to carry a
 * `strategy` per view (`scoped`, `trench`, `trenchArray`, `parentIds`,
 * `all`), a column to filter on, a `sourceView` for views with no trench
 * column, an ordering constraint between them, and `inFilterChunks` to keep
 * the resulting URLs under the API's limit. All of that is gone.
 *
 * Why the trade is worth it, beyond the deleted code: scoping and row-level
 * sync cancelled each other's main objection. Scoping's cost was that any
 * change refetched whole views; the row-level delta fixes that. The delta's
 * nastiest edge case was scope membership — moving a context to another
 * trench is an UPDATE, so the row appears in the delta, the by-pk refetch
 * applies the scope filter, and PostgREST returns *zero rows*, which has to
 * mean "delete locally" rather than "no change". A full mirror removes the
 * concept, so "asked for these pks, got fewer back" unambiguously means
 * deleted.
 *
 * It also removed a trap. `useExcavationData` fetches `list_projects`,
 * `list_areas` and `list_trenches` with `X-Skip-Scope: 1` precisely so the
 * Settings picker can *widen* the scope, and all three are in `SCOPE_MAP`.
 * Serving those from a scoped mirror would have handed the picker a filtered
 * list with no way back. `applyScopeToQuery` still runs ahead of the cache
 * lookup exactly as before, so scoped reads filter correctly against the
 * full mirror and `X-Skip-Scope` reads see everything — correct by
 * construction rather than by special case.
 *
 * Deferred, not forgotten:
 *  - `view_audit` (`v_audit` in MIMA) — per-record change history, always
 *    fetched `row_uuid=eq.<id>` for one open record (`Audit.jsx`).
 *  - `stats_bags_by_day` — a dashboard chart aggregation
 *    (`PotteryIntakeChart.jsx`), not a field-recording browsing need.
 *  - write-only `edit_*` views (`edit_geometry`, `edit_relationships`,
 *    `edit_notes`, `edit_object_vessel`) — only PATCHed/POSTed.
 *
 * The list below was built from the Phase I.1 Step 0 candidate set and then
 * corrected against real traffic: a dev build with `devRecorder.js` active,
 * clicked through Field Entry, Bag/Context/Find, Relationships, Vessels and
 * the maps (2026-10-02) — which surfaced `list_relationships`,
 * `list_vessels`, `list_vessel_objects` and `list_bags_lookup`, none of
 * which are in `SCOPE_MAP`.
 */
import { SCOPE_MAP } from 'services/scopeFilter';

/**
 * The scope-aware list views. Still derived from `SCOPE_MAP` rather than
 * hand-listed — not because scoping affects the mirror any more (it does
 * not), but because it remains a maintained list of the app's main list
 * views, so a new one is mirrored without anyone remembering to add it here.
 */
const SCOPED_LIST_VIEWS = Object.keys(SCOPE_MAP);

/** Small and/or inherently global lookups and lists. */
const UNSCOPED_VIEWS = [
  'list_terms',
  'list_phases',
  'list_relations',
  'list_equipment',
  'list_topo',
  'edit_actor',
  'list_relationships',
  'list_vessels',
  'list_vessel_objects',
  'list_bags_lookup',
];

/**
 * Apothiki (#55, step 6): what the Bag check, crate, location and record
 * Apothiki sheets read. 46.6k rows, almost all of them `list_apothiki_items`
 * (one per bag and find, ~30 MB); the rest are tiny. `apothiki_lookup` is
 * not here on purpose: it is answered from these (offline/apothiki.js).
 */
const APOTHIKI_VIEWS = [
  'list_apothiki_items',
  'list_checkins',
  'list_crates',
  'list_locations',
  'edit_crate',
  'edit_location',
];

export const BAG_SUBTYPES = [
  'pottery', 'obsidian', 'bone_animal', 'bone_human', 'fish', 'shell', 'flotation', 'seeds',
  'charcoal', 'micromorphology', 'residue', 'radiocarbon', 'phytolith', 'soil_chemistry', 'metal',
];

/**
 * Record views, plus the per-type object and photo lists. Every record page
 * loads its detail through `useDataLoader`'s `<edit_view>?uuid=eq.<id>`, so
 * without these an offline record page stays blank.
 */
const RECORD_VIEWS = [
  'edit_trench',
  ...['filldeposit', 'cut', 'surface', 'structure', 'section'].map((t) => `edit_context_${t}`),
  'edit_bag',
  ...BAG_SUBTYPES.map((t) => `edit_bag_${t}`),
  'edit_find',
  'edit_vessel',
  'edit_vessel_pottery',
  // Per-type object lists (Analysis type tabs, a bag/context's sherd list).
  ...['pottery', 'obsidian', 'shell', 'metal'].map((t) => `list_object_${t}`),
  'edit_object_pottery',
  'edit_object_obsidian',
  'edit_object_shell',
  'edit_object_bone_human',
  'edit_object_metal',
  // Photo lists — the rows behind every thumbnail the app shows (sheets, map popups).
  ...['bag', 'find', 'field', 'vessel'].map((t) => `list_photo_${t}`),
  // Photo record pages (Media → a photo), and photos taken offline (Phase
  // I.2 WP8). ~27,600 rows, ~18 MB, measured 2026-10-11. Was deferred in I.1.
  ...['bag', 'find', 'field', 'vessel'].map((t) => `edit_photo_${t}`),
  'edit_topo',
  'edit_context_asu',
  'edit_area',
  'edit_project',
  'edit_term',
  'edit_chronology',
];

/** Primary key column per view — verified 2026-10-02 against `api.*` via
 * `information_schema.columns` (a first guess of "uuid everywhere except
 * list_terms" shipped with a real bug: `list_context` has no `uuid` column
 * at all, nor did the `list_terms` override actually match its real column).
 * Lookup-style views (`value`/`label`, same shape the app's autocomplete
 * inputs expect) use `value` instead of `uuid`; `list_terms` is keyed by
 * `type`. Re-verify this list if a new view is added to the manifest.
 *
 * These seven are also exactly the views `api.offline_delta` cannot sync by
 * row, because none of them exposes a uuid-typed `uuid` column for a
 * base-table uuid to address (verified 2026-10-04 — the other 59 all do).
 * The server derives that itself rather than being told, so this map and the
 * delta cannot drift apart. All seven are small, so refetching them whole
 * costs little. */
const PK_OVERRIDES = {
  list_terms: 'type',
  list_context: 'value',
  list_context_asu: 'value',
  list_equipment: 'value',
  list_relations: 'value',
  list_bags_lookup: 'value',
  list_finds_lookup: 'value',
};
function pkColumnFor(view) {
  return PK_OVERRIDES[view] ?? 'uuid';
}

export const OFFLINE_VIEWS = [
  ...SCOPED_LIST_VIEWS,
  ...UNSCOPED_VIEWS,
  ...RECORD_VIEWS,
  ...APOTHIKI_VIEWS,
].map((view) => ({ view, pk: pkColumnFor(view) }));

/** `{ view -> manifest entry }`, for quick lookup. */
export const OFFLINE_VIEWS_BY_NAME = Object.fromEntries(OFFLINE_VIEWS.map((v) => [v.view, v]));

/** Every mirrored view name, as passed to `api.offline_delta`. */
export const OFFLINE_VIEW_NAMES = OFFLINE_VIEWS.map((v) => v.view);
