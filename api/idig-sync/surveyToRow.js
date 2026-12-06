/**
 * surveyToRow.js
 *
 * Convert one iDig survey (a flat `{ FieldName: stringValue }` object,
 * loaded from `surveys/<uuid>.survey`) into a row dictionary suitable
 * for bulk-loading into the K25 staging table
 * `import.idig_<project>_<trench>`.
 *
 * Behaviour mirrors `idig_to_postgres/migrate.py`:
 *
 *   1. Lower-case all keys.
 *   2. Replace empty strings / whitespace-only cells with null.
 *   3. Coerce columns by category (datetime / int / uuid / uuid[] /
 *      numeric / numrange / varchar[]).
 *   4. If `coveragexyz` is set, copy it (verbatim WKT) into a `geom`
 *      column for downstream PostGIS conversion.
 *   5. Compute `parent_uuid`, `parent_context`, `parent_asu`,
 *      `parent_find` columns the same way migrate.py does.
 *   6. Optionally fix mixed-dimension geometry collections.
 *
 * Column lists are taken verbatim from `migrate.py::main()`.
 *
 * The staging-table column set is the UNION of all fields ever seen
 * across all surveys in a trench, plus the derived columns above.
 * Callers (stagingLoader.js) build a row per survey but pad missing
 * keys with null at COPY time.
 */

'use strict';

// ---------------------------------------------------------------------------
// Column-type categories. Lower-case to match canonicalised survey keys.
// Source: idig_to_postgres/migrate.py::main()  (do not edit independently).
// ---------------------------------------------------------------------------

const DATETIME_COLS = Object.freeze([
  'dateearliestiso8601',
  'datelatestiso8601',
  'datemodified',
]);

const INT_COLS = Object.freeze([
  'formattedimageheight',
]);

const UUID_COLS = Object.freeze([
  'identifieruuid',
]);

const UUID_ARRAY_COLS = Object.freeze([
  'relationincludesuuid',
  'relationbelongstouuid',
  'relationisaboveuuid',
  'relationisafteruuid',
  'relationisbelowuuid',
  'relationisbeforeuuid',
  'relationiscoevalwithuuid',
  'relationisnexttouuid',
]);

const NUMERIC_COLS = Object.freeze([
  'coveragearea',
]);

const NUMERIC_RANGE_COLS = Object.freeze([
  'coveragealtitude',
]);

const VARCHAR_ARRAY_COLS = Object.freeze([
  'relationbelongsto',
  'relationincludes',
  'relationisabove',
  'relationisafter',
  'relationisbelow',
  'relationisbefore',
  'relationiscoevalwith',
  'relationisnextto',
]);

// Derived columns produced by enrichRows() (cross-row, two-pass over
// the whole trench). Kept here so stagingLoader.js can build the right
// CREATE TABLE statement without re-deriving the list.
const DERIVED_COLS = Object.freeze([
  'parent',              // uuid    -- single parent UUID (Partition / Find)
  'parent_filldeposit',  // uuid
  'parent_surface',      // uuid
  'parent_section',      // uuid
  'parent_context',      // uuid[]  -- Image's context-like parents
  'parent_asu',          // uuid[]
  'parent_find',         // uuid[]
]);

const ALL_TYPED_COLS = Object.freeze({
  datetime:     DATETIME_COLS,
  int:          INT_COLS,
  uuid:         UUID_COLS,
  uuid_array:   UUID_ARRAY_COLS,
  numeric:      NUMERIC_COLS,
  numeric_range: NUMERIC_RANGE_COLS,
  varchar_array: VARCHAR_ARRAY_COLS,
  derived:      DERIVED_COLS,
});

// ---------------------------------------------------------------------------
// Helpers — narrow, side-effect-free coercions. Each returns either the
// converted value or null on failure (logging is the caller's job).
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isBlank(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

function toDatetime(v) {
  if (isBlank(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toInt(v) {
  if (isBlank(v)) return null;
  const n = Number.parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : null;
}

function toNumeric(v) {
  if (isBlank(v)) return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function toUuid(v) {
  if (isBlank(v)) return null;
  const s = String(v).trim().toLowerCase();
  return UUID_RE.test(s) ? s : null;
}

/** iDig serialises arrays as `"a; b; c"`. Empty -> []. */
function splitMulti(v) {
  if (isBlank(v)) return [];
  return String(v)
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0);
}

function toUuidArray(v) {
  return splitMulti(v).map(toUuid).filter(u => u !== null);
}

function toVarcharArray(v) {
  return splitMulti(v);
}

/**
 * Parse iDig's `[min TO max]` numeric range.
 * Returned as a Postgres int4range / numrange literal string
 * (`"[a,b]"`) so that pg can pass it through as text and we can
 * ALTER COLUMN ... USING numrange(...) downstream.
 *
 * Returns null on any parse failure.
 */
function toNumericRange(v) {
  if (isBlank(v)) return null;
  const m = /^\s*\[\s*(-?[\d.]+)\s+TO\s+(-?[\d.]+)\s*\]\s*$/i.exec(String(v));
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return `[${lo},${hi}]`;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Convert a single iDig survey object into a staging row.
 *
 * @param {Record<string,string>} survey - parsed `surveys/<uuid>.survey` JSON.
 * @returns {Record<string,*>} row keyed by lower-case column names.
 */
function surveyToRow(survey) {
  if (!survey || typeof survey !== 'object') {
    throw new TypeError('surveyToRow: expected a plain object');
  }

  // Step 1+2: lower-case keys, blank -> null.
  /** @type {Record<string,*>} */
  const row = {};
  for (const [rawKey, rawVal] of Object.entries(survey)) {
    const key = rawKey.toLowerCase();
    row[key] = isBlank(rawVal) ? null : rawVal;
  }

  // Step 3: typed coercions (only touch columns present on the row).
  for (const c of DATETIME_COLS)      if (c in row) row[c] = toDatetime(row[c]);
  for (const c of INT_COLS)           if (c in row) row[c] = toInt(row[c]);
  for (const c of UUID_COLS)          if (c in row) row[c] = toUuid(row[c]);
  for (const c of UUID_ARRAY_COLS)    if (c in row) row[c] = toUuidArray(row[c]);
  for (const c of NUMERIC_COLS)       if (c in row) row[c] = toNumeric(row[c]);
  for (const c of NUMERIC_RANGE_COLS) if (c in row) row[c] = toNumericRange(row[c]);
  for (const c of VARCHAR_ARRAY_COLS) if (c in row) row[c] = toVarcharArray(row[c]);

  // Step 4: copy CoverageXYZ -> geom (verbatim WKT). The actual cast to
  // a PostGIS geometry happens in stagingLoader.js after the COPY, since
  // we need to ALTER COLUMN ... USING ST_GeomFromText(...) anyway.
  if ('coveragexyz' in row && !isBlank(row.coveragexyz)) {
    row.geom = row.coveragexyz;
  } else {
    row.geom = null;
  }

  return row;
}

/**
 * Add the `parent_uuid` column for a single row, given that row's
 * `relationbelongstouuid` array (already coerced to uuid[] by
 * surveyToRow). The first non-null UUID wins, matching
 * migrate.py::add_parent_uuid_column.
 *
 * Mutates `row` and returns it for chaining.
 */
function addParentUuid(row) {
  const arr = Array.isArray(row.relationbelongstouuid)
    ? row.relationbelongstouuid
    : [];
  row.parent_uuid = arr.length > 0 ? arr[0] : null;
  return row;
}

// ---------------------------------------------------------------------------
// Cross-row enrichment. These passes need the whole trench in memory.
// Mirror migrate.py::add_parent_uuid_column + add_image_parent_columns.
// ---------------------------------------------------------------------------

const CONTEXT_TYPES_FOR_PARTITION = new Set(['Context', 'Event', 'Section']);
const CONTEXT_TYPES_FOR_IMAGE     = new Set(['Context', 'Interface', 'Event', 'Feature', 'Section']);
const ASU_TYPES_FOR_IMAGE         = new Set(['Partition']);
const FIND_TYPES_FOR_IMAGE        = new Set(['Sample', 'Artifact']);
const FIND_PARENT_TYPES           = new Set(['Sample', 'Artifact']);

/**
 * Walk every row in a trench and populate the seven parent columns:
 *   parent              uuid    -- generic single-parent (Partition/Find)
 *   parent_filldeposit  uuid    -- Partition's Context parent
 *   parent_surface      uuid    -- Partition's Event parent
 *   parent_section      uuid    -- Partition's Section parent
 *   parent_context      uuid[]  -- Image's Context-like parents
 *   parent_asu          uuid[]  -- Image's Partition parents
 *   parent_find         uuid[]  -- Image's Find parents
 *
 * Mutates `rows` in place. Idempotent.
 */
function enrichRows(rows) {
  // Pass 1: uuid -> type map.
  const typeMap = new Map();
  for (const row of rows) {
    if (row.identifieruuid && row.type) {
      typeMap.set(row.identifieruuid, row.type);
    }
  }

  // Pass 2: per-row classification.
  for (const row of rows) {
    row.parent             = null;
    row.parent_filldeposit = null;
    row.parent_surface     = null;
    row.parent_section     = null;
    row.parent_context     = [];
    row.parent_asu         = [];
    row.parent_find        = [];

    const belongs = Array.isArray(row.relationbelongstouuid)
      ? row.relationbelongstouuid
      : [];
    if (belongs.length === 0) continue;

    if (row.type === 'Partition') {
      for (const u of belongs) {
        const t = typeMap.get(u);
        if (CONTEXT_TYPES_FOR_PARTITION.has(t)) {
          row.parent = u;
          if (t === 'Context') row.parent_filldeposit = u;
          else if (t === 'Event')   row.parent_surface     = u;
          else if (t === 'Section') row.parent_section     = u;
          break;
        }
      }
    } else if (FIND_PARENT_TYPES.has(row.type)) {
      // Sample / Artifact -> Partition parent
      for (const u of belongs) {
        if (typeMap.get(u) === 'Partition') {
          row.parent = u;
          break;
        }
      }
    } else if (row.type === 'Image') {
      for (const u of belongs) {
        const t = typeMap.get(u);
        if      (CONTEXT_TYPES_FOR_IMAGE.has(t)) row.parent_context.push(u);
        else if (ASU_TYPES_FOR_IMAGE.has(t))     row.parent_asu.push(u);
        else if (FIND_TYPES_FOR_IMAGE.has(t))    row.parent_find.push(u);
      }
    }
  }
  return rows;
}

module.exports = {
  surveyToRow,
  addParentUuid,
  enrichRows,
  ALL_TYPED_COLS,
  DATETIME_COLS,
  INT_COLS,
  UUID_COLS,
  UUID_ARRAY_COLS,
  NUMERIC_COLS,
  NUMERIC_RANGE_COLS,
  VARCHAR_ARRAY_COLS,
  DERIVED_COLS,
  // exported for unit tests
  _internal: {
    isBlank,
    toDatetime, toInt, toNumeric, toUuid,
    toUuidArray, toVarcharArray, toNumericRange,
    splitMulti,
  },
};
