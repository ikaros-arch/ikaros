/**
 * api/idig-sync/errorCatcher.js
 *
 * Per-row failure capture for upsert specs. The fast path runs the
 * spec's bulk INSERT inside a SAVEPOINT; on any pg error we ROLLBACK
 * TO that savepoint and replay the spec one identifieruuid at a time
 * to attribute the failure(s) to specific rows.
 *
 * Each captured failure is logged to audit.idig_sync_row_error with
 * an SQLSTATE + constraint name + a friendly hint pulled from
 * KNOWN_CONSTRAINTS. Successful rows in the same spec are still
 * applied (they re-run cleanly during replay).
 *
 * Keep the bulk INSERT path unchanged on the happy path so trenches
 * with no errors pay no per-row cost.
 */

'use strict';

const upsertRunner = require('./upsertRunner');

/**
 * Map known constraint names → human-friendly hints. Surfaced via the
 * /idig-sync/errors route so excavators see actionable advice rather
 * than raw SQL chatter.
 *
 * Add entries here as new common iDig recording mistakes surface.
 */
const KNOWN_CONSTRAINTS = {
  check_single_parent:
    'ASU is missing a parent relationship. Open this Partition record in iDig and check that it has exactly one "belongs to" relationship pointing at a fill/deposit, surface, or section context.',
};

function hintFor(constraintName) {
  if (!constraintName) return null;
  return KNOWN_CONSTRAINTS[constraintName] || null;
}

/**
 * Build the same upsert SQL the runner uses, but constrained to a
 * single import row by uuid. We reuse buildUpsertSql by appending the
 * filter to the existing WHERE clause.
 */
function buildSingleRowSql(spec, importColumns, importTable) {
  const extra = "im.identifieruuid::uuid = $1::uuid";
  const where = spec.where && spec.where.trim()
    ? `${spec.where} AND ${extra}`
    : `WHERE ${extra}`;
  return upsertRunner.buildUpsertSql({
    importTable,
    importColumns,
    upsertMap:      spec.upsertMap,
    targetTable:    spec.target,
    whereClause:    where,
    inclusionsExpr: spec.inclusions || '',
  });
}

/**
 * Collect the candidate uuids for a spec — i.e. every import row that
 * matches the spec's WHERE. Used to drive row-by-row replay.
 *
 * Returns [{uuid, identifier}], identifier is best-effort
 * (im.identifier if the column exists, else null).
 */
async function listCandidateRows(client, spec, importTable, importColumns) {
  const idCol = importColumns.has('identifier') ? 'im.identifier' : 'NULL';
  const sql =
    `SELECT im.identifieruuid::uuid AS uuid, ${idCol} AS identifier
       FROM ${importTable} im
       ${spec.where || ''}`;
  const { rows } = await client.query(sql);
  return rows;
}

/**
 * Run a single spec inside a savepoint. On error, replay row-by-row
 * and log every failure to audit.idig_sync_row_error. Returns the
 * effective row count (sum of successful single-row inserts on the
 * fallback path).
 *
 * `errorSink` = { project, trench } — the table requires both.
 */
async function runSpecWithCapture(client, ctx, spec, importColumns, errorSink) {
  const sp = 'idig_spec_' + Math.random().toString(36).slice(2, 10);
  await client.query(`SAVEPOINT ${sp}`);

  try {
    const sql = upsertRunner.buildUpsertSql({
      importTable:    ctx.importTable,
      importColumns,
      upsertMap:      spec.upsertMap,
      targetTable:    spec.target,
      whereClause:    spec.where || '',
      inclusionsExpr: spec.inclusions || '',
    });
    const res = await client.query(sql);
    await client.query(`RELEASE SAVEPOINT ${sp}`);
    return res.rowCount || 0;
  } catch (bulkErr) {
    // Roll back the failed bulk attempt; the outer tx is still alive.
    await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);

    const candidates = await listCandidateRows(client, spec, ctx.importTable, importColumns);
    const singleSql  = buildSingleRowSql(spec, importColumns, ctx.importTable);

    let okCount   = 0;
    let failCount = 0;
    for (const cand of candidates) {
      const rowSp = 'idig_row_' + Math.random().toString(36).slice(2, 10);
      await client.query(`SAVEPOINT ${rowSp}`);
      try {
        const r = await client.query(singleSql, [cand.uuid]);
        okCount += r.rowCount || 0;
        await client.query(`RELEASE SAVEPOINT ${rowSp}`);
      } catch (rowErr) {
        await client.query(`ROLLBACK TO SAVEPOINT ${rowSp}`);
        failCount += 1;
        await client.query(
          `INSERT INTO audit.idig_sync_row_error
             (project, trench, target_table, spec_label,
              identifier_uuid, identifier,
              sqlstate, constraint_name, message, hint, detail)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            errorSink.project,
            errorSink.trench,
            spec.target,
            spec.name || spec.label || null,
            cand.uuid,
            cand.identifier,
            rowErr.code || '00000',
            rowErr.constraint || null,
            rowErr.message || String(rowErr),
            hintFor(rowErr.constraint),
            rowErr.detail || rowErr.where || rowErr.table
              ? {
                  pg_detail: rowErr.detail || null,
                  pg_where:  rowErr.where  || null,
                  pg_table:  rowErr.table  || null,
                  pg_column: rowErr.column || null,
                  pg_schema: rowErr.schema || null,
                }
              : null,
          ]
        );
      }
    }

    if (failCount > 0) {
      console.warn(
        `[idig-sync] ${spec.target}: ${failCount} row(s) failed, ${okCount} succeeded ` +
        `(see audit.idig_sync_row_error). First error: ${bulkErr.message}`
      );
    }
    return okCount;
  }
}

module.exports = { runSpecWithCapture, KNOWN_CONSTRAINTS, hintFor };
