/**
 * stagingLoader.js
 *
 * Builds and populates the per-trench staging table
 * `import.idig_<project>_<trench>` from a list of survey rows produced
 * by `surveyToRow` + `enrichRows`.
 *
 * Mirrors the relevant parts of `migrate.py::main()`:
 *   1. CREATE TABLE with explicit Postgres types for typed columns;
 *      everything else is TEXT (the upserts cast as needed).
 *   2. COPY rows in via `pg-copy-streams` (text format).
 *   3. ALTER `coveragealtitude` (and any other numrange cols) to
 *      numrange.
 *   4. ALTER `geom` to `geometry(GEOMETRYZ, 32635)` with
 *      ST_Force3D / ST_Collect / ST_CollectionExtract handling for
 *      mixed-type WKT inputs.
 *
 * Caller is responsible for transactions.
 */

'use strict';

const { from: copyFrom } = require('pg-copy-streams');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');

const {
  DATETIME_COLS,
  INT_COLS,
  UUID_COLS,
  UUID_ARRAY_COLS,
  NUMERIC_COLS,
  NUMERIC_RANGE_COLS,
  VARCHAR_ARRAY_COLS,
  DERIVED_COLS,
} = require('./surveyToRow');

// ---------------------------------------------------------------------------
// Naming
// ---------------------------------------------------------------------------

/** Lower-case + non-word -> _ . Matches `re.sub(r'\W+', '_', s).lower()`. */
function slug(s) {
  return String(s).replace(/\W+/g, '_').toLowerCase().replace(/^_+|_+$/g, '');
}

/**
 * Compose `import.idig_<project>_<trench>`.
 * Project + trench are slugged the same way migrate.py slugged `source`.
 */
function stagingTableName(project, trench) {
  const p = slug(project);
  const t = slug(trench);
  if (!p || !t) throw new Error(`stagingTableName: empty slug for ${project}/${trench}`);
  return `import.idig_${p}_${t}`;
}

// ---------------------------------------------------------------------------
// Column-type resolution
// ---------------------------------------------------------------------------

const SET = (a) => new Set(a);
const DATETIME_SET     = SET(DATETIME_COLS);
const INT_SET          = SET(INT_COLS);
const UUID_SET         = SET(UUID_COLS);
const UUID_ARRAY_SET   = SET(UUID_ARRAY_COLS);
const NUMERIC_SET      = SET(NUMERIC_COLS);
const NUMRANGE_SET     = SET(NUMERIC_RANGE_COLS);
const VARCHAR_ARRAY_SET = SET(VARCHAR_ARRAY_COLS);

// Derived (computed by enrichRows). Mirrors the dtype overrides in
// migrate.py::main(): single-uuid + uuid[] columns.
const DERIVED_TYPE = Object.freeze({
  parent:             'uuid',
  parent_filldeposit: 'uuid',
  parent_surface:     'uuid',
  parent_section:     'uuid',
  parent_context:     'uuid[]',
  parent_asu:         'uuid[]',
  parent_find:        'uuid[]',
});

/**
 * Resolve the SQL type for a column. Returns one of:
 *   'timestamptz' | 'integer' | 'uuid' | 'uuid[]' | 'numeric'
 *   | 'text' (used as initial type for numrange/geom; ALTERed later)
 *   | 'varchar[]'
 */
function sqlTypeFor(col) {
  if (DATETIME_SET.has(col))      return 'timestamptz';
  if (INT_SET.has(col))           return 'integer';
  if (UUID_SET.has(col))          return 'uuid';
  if (UUID_ARRAY_SET.has(col))    return 'uuid[]';
  if (NUMERIC_SET.has(col))       return 'numeric';
  if (VARCHAR_ARRAY_SET.has(col)) return 'varchar[]';
  if (NUMRANGE_SET.has(col))      return 'text';   // ALTERed to numrange after COPY
  if (col === 'geom')             return 'text';   // ALTERed to geometry after COPY
  if (DERIVED_TYPE[col])          return DERIVED_TYPE[col];
  return 'text';
}

/**
 * Compute the column union across all rows, padded with derived
 * columns even if no row carries them yet. Returns an ordered array.
 */
function unionColumns(rows) {
  const seen = new Set();
  const order = [];
  // Stable: first occurrence wins.
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k)) { seen.add(k); order.push(k); }
    }
  }
  for (const k of DERIVED_COLS) {
    if (!seen.has(k)) { seen.add(k); order.push(k); }
  }
  return order;
}

// ---------------------------------------------------------------------------
// COPY-text serialisation
// ---------------------------------------------------------------------------

// Postgres COPY text format escape map. \N is null.
function escapeText(s) {
  return String(s)
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

// Array literal: `{a,b,c}` with internal quoting per element type.
function encodeArray(values, elemType) {
  if (!Array.isArray(values) || values.length === 0) return '{}';
  const parts = values.map(v => {
    if (v === null || v === undefined) return 'NULL';
    if (elemType === 'uuid') return String(v); // uuid never needs quoting
    // varchar element: quote with double quotes; escape \ and "
    const s = String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${s}"`;
  });
  return `{${parts.join(',')}}`;
}

/**
 * Encode a single cell into Postgres COPY-text representation.
 * `\N` for null. Other types follow standard text format.
 */
function encodeCell(value, sqlType) {
  if (value === null || value === undefined) return '\\N';
  switch (sqlType) {
    case 'uuid[]':
      return escapeText(encodeArray(value, 'uuid'));
    case 'varchar[]':
      return escapeText(encodeArray(value, 'varchar'));
    case 'integer':
      return String(value);
    case 'numeric':
      return String(value);
    case 'timestamptz':
      // surveyToRow already produces ISO strings.
      return escapeText(value);
    case 'uuid':
      return String(value);
    case 'text':
    default:
      return escapeText(value);
  }
}

function rowToCopyLine(row, columns, types) {
  const cells = new Array(columns.length);
  for (let i = 0; i < columns.length; i++) {
    cells[i] = encodeCell(row[columns[i]], types[i]);
  }
  return cells.join('\t') + '\n';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Drop+recreate the staging table and bulk-load `rows` into it.
 *
 * Returns `{ table, columns, count }` for the caller's logging.
 *
 * The staging table is recreated each sync — it is a transient working
 * copy, not a long-lived store. Per-survey provenance lives in
 * audit.idig_survey_state.
 */
async function loadStaging(client, { project, trench, rows }) {
  const table = stagingTableName(project, trench);
  const columns = unionColumns(rows);
  if (columns.length === 0) {
    throw new Error('loadStaging: no columns to create staging table');
  }
  const types = columns.map(sqlTypeFor);

  // 1. DROP + CREATE.
  const colDefs = columns
    .map((c, i) => `"${c}" ${types[i]}`)
    .join(',\n  ');
  await client.query(`DROP TABLE IF EXISTS ${table}`);
  await client.query(`CREATE TABLE ${table} (\n  ${colDefs}\n)`);

  // 2. COPY rows in via text format.
  if (rows.length > 0) {
    const colList = columns.map(c => `"${c}"`).join(', ');
    const copyStream = client.query(copyFrom(
      `COPY ${table} (${colList}) FROM STDIN`
    ));
    const src = Readable.from((function* () {
      for (const row of rows) yield rowToCopyLine(row, columns, types);
    })());
    await pipeline(src, copyStream);
  }

  // 3. ALTER numrange columns from text -> numrange (only if present).
  for (const col of NUMERIC_RANGE_COLS) {
    if (!columns.includes(col)) continue;
    await client.query(`
      ALTER TABLE ${table}
      ALTER COLUMN "${col}" TYPE numrange
      USING CASE WHEN "${col}" IS NULL THEN NULL ELSE "${col}"::numrange END
    `);
  }

  // 4. ALTER geom from text -> geometry(GEOMETRYZ, 32635) with the same
  //    USING clause migrate.py applied: ST_Collect of the per-dimension
  //    extractions, wrapped in ST_Force3D so mixed 2D/3D collections
  //    end up consistent.
  if (columns.includes('geom')) {
    await client.query(`
      ALTER TABLE ${table}
      ALTER COLUMN "geom" DROP DEFAULT
    `);
    await client.query(`
      ALTER TABLE ${table}
      ALTER COLUMN "geom" TYPE geometry(GEOMETRYZ, 32635)
      USING (
        CASE
          WHEN "geom" IS NULL OR trim("geom") = '' THEN NULL
          ELSE
            ST_Force3D(
              ST_SetSRID(
                ST_Collect(ARRAY[
                  ST_CollectionExtract(ST_GeomFromText("geom"), 1),
                  ST_CollectionExtract(ST_GeomFromText("geom"), 2),
                  ST_CollectionExtract(ST_GeomFromText("geom"), 3)
                ]), 32635)
            )
        END
      )
    `);
  }

  // 5. Index on identifieruuid (used as PK conceptually — many upserts
  //    look it up). Not declared as a constraint because the legacy
  //    code doesn't either, and we want to tolerate duplicate rows in
  //    the staging table (the upsert ON CONFLICT logic handles dupes
  //    against prod).
  if (columns.includes('identifieruuid')) {
    await client.query(
      `CREATE INDEX IF NOT EXISTS ${slug(project)}_${slug(trench)}_idu_idx ` +
      `ON ${table} (identifieruuid)`
    );
  }

  return { table, columns, count: rows.length };
}

module.exports = {
  loadStaging,
  stagingTableName,
  // exported for tests
  _internal: {
    slug, sqlTypeFor, unionColumns, rowToCopyLine,
    encodeCell, encodeArray, escapeText,
  },
};
