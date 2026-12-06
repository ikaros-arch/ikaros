/**
 * Global data-scope filter
 * ------------------------
 * The user can narrow all list reads to a subset of Projects, Areas
 * and Trenches via the Settings page. The selection is persisted in
 * `prod.actor.settings` under the keys `scopeProjects`, `scopeAreas`,
 * `scopeTrenches` (each is a uuid array; empty = no filter on that
 * dimension).
 *
 * This module owns:
 *   - SCOPE_MAP   — whitelist of PostgREST tables/views that are
 *                   scope-aware, and which column on the view
 *                   carries each dimension's uuid.
 *   - applyScopeToQuery() — rewrites a query string by appending
 *                   `<col>=in.(uuid,...)` filters for any active
 *                   dimension that the table supports.
 *   - getScope()  — vanilla, non-hook accessor for the current scope
 *                   selection, suitable for use inside makeRequest().
 *
 * Tables not in SCOPE_MAP are passed through unchanged. This is
 * deliberate so inherently global lookups (vocabularies, actors,
 * the scope picker itself, etc.) keep working.
 */

import { useStore } from '@/stores/store';

/** Dimensions of the global scope filter. */
export const SCOPE_DIMENSIONS = ['project', 'area', 'trench'];

/** Map a dimension name to its key in `userSettings`. */
export const SCOPE_SETTING_KEY = {
  project: 'scopeProjects',
  area: 'scopeAreas',
  trench: 'scopeTrenches',
};

/**
 * Which PostgREST tables/views are scope-aware, and which of their
 * columns carries each dimension. A dimension absent from an entry
 * means that table cannot be filtered on that dimension and the
 * filter is silently skipped.
 *
 * Migration 041 added `project_uuid` and `area_uuid` to all
 * trench-aware views so a Project / Area pick can be applied
 * directly without cascading into a long list of trench UUIDs.
 *
 * The base table name is matched against the part of the query
 * string before the `?` (so `list_bags?context=eq.X` resolves to
 * `list_bags`).
 */
export const SCOPE_MAP = {
  list_projects:    { project: 'uuid' },
  list_areas:       { area: 'uuid' },
  list_trenches:    { project: 'project_uuid', area: 'area', trench: 'uuid' },
  list_context:     { project: 'project_uuid', area: 'area',      trench: 'trench' },
  list_context_parent: { project: 'project_uuid', area: 'area', trench: 'trench_uuid' },
  geom_contexts:    { project: 'project_uuid', area: 'area_uuid', trench: 'trench_uuid' },
  list_context_asu: { project: 'project_uuid', area: 'area_uuid', trench: 'trench' },
  list_bags:        { project: 'project_uuid', area: 'area_uuid', trench: 'trench' },
  list_finds:       { project: 'project_uuid', area: 'area_uuid', trench: 'trench_uuid' },
  list_finds_lookup:{ project: 'project_uuid', area: 'area_uuid', trench: 'trench_uuid' },
  list_objects:     { project: 'project_uuid', area: 'area_uuid', trench: 'trench_uuid' },
  list_media_parent:{ project: 'project_uuid', area: 'area_uuid', trench: 'trench_uuid' },
};

/** Extract the base table name from a PostgREST query string. */
export const parseTableName = (tableQuery) => {
  if (!tableQuery) return '';
  const q = String(tableQuery);
  const qIx = q.indexOf('?');
  return qIx === -1 ? q : q.slice(0, qIx);
};

/**
 * Append scope filters to a PostgREST query string.
 *
 * @param {string} tableQuery e.g. "list_bags?order=identifier"
 * @param {{project?:string[], area?:string[], trench?:string[]}} scope
 * @returns {string} the rewritten query (or the original if no
 *                   filters apply).
 */
export const applyScopeToQuery = (tableQuery, scope) => {
  if (!tableQuery || !scope) return tableQuery;

  const base = parseTableName(tableQuery);
  const cols = SCOPE_MAP[base];
  if (!cols) return tableQuery;

  const params = [];
  for (const dim of SCOPE_DIMENSIONS) {
    const col = cols[dim];
    const values = scope[dim];
    if (!col || !Array.isArray(values) || values.length === 0) continue;
    const list = values.map((v) => String(v)).join(',');
    params.push(`${col}=in.(${list})`);
  }

  if (params.length === 0) return tableQuery;
  const sep = tableQuery.includes('?') ? '&' : '?';
  return `${tableQuery}${sep}${params.join('&')}`;
};

/**
 * Read the current scope from the Zustand store without subscribing
 * (safe to call from non-React code paths such as makeRequest()).
 *
 * Since migration 041 every scope-aware view exposes `project_uuid`
 * and `area_uuid` directly, so we can pass the user's raw picks
 * straight through — no need to cascade a Project selection into
 * its trench UUIDs client-side.
 */
export const getScope = () => {
  const settings = useStore.getState().userSettings || {};
  return {
    project: Array.isArray(settings.scopeProjects) ? settings.scopeProjects : [],
    area:    Array.isArray(settings.scopeAreas)    ? settings.scopeAreas    : [],
    trench:  Array.isArray(settings.scopeTrenches) ? settings.scopeTrenches : [],
  };
};

/** True if any dimension has at least one selected uuid. */
export const hasActiveScope = (scope) => {
  const s = scope || getScope();
  return SCOPE_DIMENSIONS.some((d) => Array.isArray(s[d]) && s[d].length > 0);
};

/**
 * Form-prefill defaults derived from the active scope.
 *
 * Returns an object with `project`, `area` and/or `trench` keys
 * — but only for the dimensions where exactly one value is
 * selected (an unambiguous default). Multi-selections and empty
 * dimensions are omitted so callers can spread the result into
 * their initial formData without overwriting fields with the
 * "wrong" single pick.
 *
 *   const defaults = scopeDefaults();  // { trench: '<uuid>' }
 *   const [formData, setFormData] = useState({ ...base, ...defaults });
 */
export const scopeDefaults = (scope) => {
  const s = scope || getScope();
  const out = {};
  for (const dim of SCOPE_DIMENSIONS) {
    const values = s[dim];
    if (Array.isArray(values) && values.length === 1) {
      out[dim] = values[0];
    }
  }
  return out;
};
