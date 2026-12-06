/**
 * upsertRunner.js
 *
 * Port of `import_definitions.build_upsert_sql` (idig_to_postgres). Given
 * a spec describing the target table, the per-target-column mapping, an
 * optional inclusions JSONB expression, and a where-clause, produces the
 * full `INSERT ... ON CONFLICT (uuid) DO UPDATE SET ...` statement
 * targeting `prod.<target>` and reading from
 * `import.idig_<project>_<trench>` (referenced as `im` inside expressions).
 *
 * Conflict strategies (per target column) match the legacy semantics:
 *   - 'preserve' : keep existing target value when not null
 *   - 'merge'    : concatenate target + EXCLUDED with ' ' separator,
 *                  collapsing duplicates
 *   - 'timestamp': keep the more recent of the two
 *   - 'always'   : EXCLUDED wins (default)
 *
 * `runAll(client, ctx, specs)` resolves each spec into SQL, executes
 * them in order inside the caller's transaction, and returns
 * `{ table: rowCount, ... }` — the same shape the legacy logger printed.
 *
 * No I/O happens here beyond the queries the caller's pg client makes:
 * the entire module is reproducible from (importColumns, specs).
 */

'use strict';

const VALID_STRATEGIES = new Set(['preserve', 'merge', 'timestamp', 'always', 'snapshot']);

/**
 * Normalise an upsert_map entry into { src, expr, join, conflict }.
 *
 * Accepts the same 2/3/4-element shapes as the Python helper:
 *   [src, expr]
 *   [src, expr, join]
 *   [src, expr, conflict]   // disambiguated by VALID_STRATEGIES
 *   [src, expr, join, conflict]
 */
function normaliseEntry(tgtCol, mapping) {
  if (!Array.isArray(mapping)) {
    throw new TypeError(`upsert_map[${tgtCol}] must be an array`);
  }
  if (mapping.length === 2) {
    const [src, expr] = mapping;
    return { src, expr, join: null, conflict: 'always' };
  }
  if (mapping.length === 3) {
    const [src, expr, third] = mapping;
    if (VALID_STRATEGIES.has(third)) {
      return { src, expr, join: null, conflict: third };
    }
    return { src, expr, join: third, conflict: 'always' };
  }
  if (mapping.length === 4) {
    const [src, expr, join, conflict] = mapping;
    if (!VALID_STRATEGIES.has(conflict)) {
      throw new Error(
        `upsert_map[${tgtCol}]: invalid conflict strategy '${conflict}'`
      );
    }
    return { src, expr, join, conflict };
  }
  throw new Error(
    `upsert_map[${tgtCol}] has invalid length ${mapping.length} (expected 2-4)`
  );
}

function conflictExpr(targetTable, col, strategy) {
  switch (strategy) {
    case 'preserve':
      return (
        `${col} = CASE WHEN ${targetTable}.${col} IS NULL ` +
        `THEN EXCLUDED.${col} ELSE ${targetTable}.${col} END`
      );
    case 'merge':
      return (
        `${col} = CASE ` +
        `WHEN ${targetTable}.${col} IS NULL THEN EXCLUDED.${col} ` +
        `WHEN EXCLUDED.${col} IS NULL THEN ${targetTable}.${col} ` +
        `WHEN ${targetTable}.${col} = EXCLUDED.${col} THEN ${targetTable}.${col} ` +
        `ELSE ${targetTable}.${col} || ' ' || EXCLUDED.${col} END`
      );
    case 'timestamp':
      return (
        `${col} = CASE ` +
        `WHEN ${targetTable}.${col} IS NULL OR EXCLUDED.${col} > ${targetTable}.${col} ` +
        `THEN EXCLUDED.${col} ELSE ${targetTable}.${col} END`
      );
    case 'always':
    default:
      return `${col} = EXCLUDED.${col}`;
    case 'snapshot':
      return (
        `${col} = COALESCE(EXCLUDED.${col}, ${targetTable}.${col})`
      );
  }
}

/**
 * Build one upsert SQL string.
 *
 * @param {object} args
 * @param {string} args.importTable     - e.g. 'import.idig_keros_p'
 * @param {Set<string>} args.importColumns - lower-case column names actually present
 * @param {object} args.upsertMap       - {target_col: [src, expr, ...]}
 * @param {string} args.targetTable     - e.g. 'prod.context_filldeposit'
 * @param {string} [args.whereClause]
 * @param {string} [args.inclusionsExpr] - optional JSONB blob (built externally)
 * @returns {string}
 */
function buildUpsertSql({
  importTable,
  importColumns,
  upsertMap,
  targetTable,
  whereClause = '',
  inclusionsExpr = '',
}) {
  const insertCols = [];
  const selectExprs = [];
  const joins = [];
  const seenJoins = new Set(); // dedupe identical join clauses
  const strategies = {};

  for (const [tgtCol, mapping] of Object.entries(upsertMap)) {
    const { src, expr, join, conflict } = normaliseEntry(tgtCol, mapping);
    insertCols.push(tgtCol);
    if (importColumns.has(src.toLowerCase())) {
      selectExprs.push(expr);
      if (join && !seenJoins.has(join)) {
        joins.push(join);
        seenJoins.add(join);
      }
    } else {
      selectExprs.push('NULL');
    }
    strategies[tgtCol] = conflict;
  }

  if (inclusionsExpr) {
    insertCols.push('inclusions');
    selectExprs.push(inclusionsExpr);
    strategies.inclusions = 'always';
  }

  // updated_at is appended last in the legacy builder; we preserve the
  // order the caller gave us (it is already last in every upsertMap).
  const updateAssignments = insertCols.map(col =>
    conflictExpr(targetTable, col, strategies[col] || 'always')
  );

  return (
    `INSERT INTO ${targetTable} (\n  ${insertCols.join(', ')}\n)\n` +
    `SELECT\n  ${selectExprs.join(',\n  ')}\n` +
    `FROM ${importTable} im\n` +
    (joins.length ? joins.join('\n') + '\n' : '') +
    (whereClause ? whereClause + '\n' : '') +
    `ON CONFLICT (uuid) DO UPDATE SET\n  ${updateAssignments.join(',\n  ')}`
  );
}

/**
 * Fetch the lower-cased set of column names in `import.<table>`.
 */
async function getImportColumns(client, importTable) {
  const [schema, table] = importTable.split('.');
  if (!schema || !table) {
    throw new Error(`importTable must be 'schema.table'; got '${importTable}'`);
  }
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2`,
    [schema, table]
  );
  return new Set(rows.map(r => r.column_name.toLowerCase()));
}

/**
 * Run every spec in `specs` against the same import table, in order,
 * inside the caller's transaction. Returns a `{targetTable: rowCount}`
 * object so callers can write it into audit.idig_sync_log.rows_upserted.
 *
 * Each spec is one of:
 *   { name, target, where, upsertMap, inclusions? }    -- static
 *   { name, dynamic: async (client, ctx) => [...] }    -- runtime-expanded
 *                                                         (used for samples)
 */
async function runAll(client, ctx, specs) {
  const importColumns = await getImportColumns(client, ctx.importTable);
  /** @type {Record<string, number>} */
  const counts = {};

  // Lazy-loaded so the runner stays usable in unit tests without a
  // real audit schema. Only required when ctx.errorSink is provided.
  let errorCatcher = null;

  for (const spec of specs) {
    const concrete = spec.dynamic ? await spec.dynamic(client, ctx) : [spec];
    for (const s of concrete) {
      let rowCount;
      if (ctx.errorSink) {
        if (!errorCatcher) errorCatcher = require('./errorCatcher');
        rowCount = await errorCatcher.runSpecWithCapture(
          client, ctx, s, importColumns, ctx.errorSink
        );
      } else {
        const sql = buildUpsertSql({
          importTable:    ctx.importTable,
          importColumns,
          upsertMap:      s.upsertMap,
          targetTable:    s.target,
          whereClause:    s.where || '',
          inclusionsExpr: s.inclusions || '',
        });
        const res = await client.query(sql);
        rowCount = res.rowCount || 0;
      }
      const key = s.label || s.target;
      counts[key] = (counts[key] || 0) + rowCount;
    }
  }
  return counts;
}

/**
 * Insert relationship edges into prod.relationship from the staging
 * table's relation*uuid arrays. Skips fields that aren't present in
 * the import table. ON CONFLICT DO NOTHING — see plan v1 caveat.
 */
async function insertRelationships(client, ctx) {
  const importColumns = await getImportColumns(client, ctx.importTable);
  const fields = [
    ['relationisaboveuuid',      'is above'],
    ['relationisafteruuid',      'is after'],
    ['relationiscoevalwithuuid', 'is coeval with'],
    ['relationisnexttouuid',     'is next to'],
  ];
  let inserted = 0;
  for (const [field, label] of fields) {
    if (!importColumns.has(field)) continue;
    const res = await client.query(
      `INSERT INTO prod.relationship (parent, relation, child, relationship_type)
         SELECT
           im.identifieruuid::uuid AS parent,
           (SELECT value FROM vocab.relations WHERE label_active = $1 LIMIT 1) AS relation,
           child_uuid::uuid AS child,
           CASE WHEN im.type ILIKE 'Partition' THEN 'asu' ELSE 'context' END
         FROM ${ctx.importTable} im,
              unnest(im.${field}) AS child_uuid
         WHERE im.type ILIKE ANY(ARRAY['Feature','Event','Interface',
                                       'Context','Section','Partition'])
           AND im.${field} IS NOT NULL
         ON CONFLICT (parent, relation, child) DO NOTHING`,
      [label]
    );
    inserted += res.rowCount || 0;
  }
  return inserted;
}

module.exports = {
  buildUpsertSql,
  runAll,
  insertRelationships,
  getImportColumns,
  // internals exposed for golden-diff tests
  _internal: { normaliseEntry, conflictExpr },
};
