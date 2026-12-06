/**
 * snapshotStrategy.js
 *
 * Implements the pull-side three-way merge for fields tagged with the
 * 'snapshot' upsert strategy in api/idig-sync/definitions.js.
 *
 * For each (uuid, snapshot field) we compare three values:
 *   BASE  = audit.idig_survey_state.last_survey ->> '<iDig key>'
 *           (the iDig value at the time of the previous successful sync)
 *   IDIG  = the freshly-pulled iDig HEAD value (lives in the staging
 *           import.idig_<project>_<trench> column for this field)
 *   IKAROS = the value currently in the prod target table
 *
 * Outcome matrix:
 *   | BASE          | iDig vs BASE | IKAROS vs BASE | Action                |
 *   |---------------|--------------|----------------|-----------------------|
 *   | NULL (1st run)| —            | —              | keep IKAROS           |
 *   | present       | unchanged    | —              | keep IKAROS           |
 *   | present       | changed      | unchanged      | overwrite from iDig   |
 *   | present       | changed      | changed        | keep IKAROS + log     |
 *
 * Implementation:
 *   1. Insert one row into audit.idig_field_conflict for every cell where
 *      both sides changed since BASE (the both-changed case). These rows
 *      reach a human via the conflict log; the bridge does NOT overwrite.
 *   2. UPDATE the staging table to NULL the snapshot column wherever the
 *      action is *not* "overwrite from iDig". After this pre-mask, the
 *      'snapshot' strategy in upsertRunner (`COALESCE(EXCLUDED, target)`)
 *      either applies the remaining iDig value or keeps prod untouched.
 *
 * v1 only handles the `description` field (text vs text). status (uuid vs
 * label) and geom (geometry vs CoverageXYZ string) need value adapters
 * and will be added once description is proven in the field. Add them by
 * extending SNAPSHOT_FIELDS in definitions.js and (for non-text columns)
 * the prodCompare expression below.
 */

'use strict';

const { SNAPSHOT_FIELDS } = require('./definitions');
const { _internal: { normaliseEntry } } = require('./upsertRunner');

/**
 * Walk a (resolved, non-dynamic) spec and return one entry per upsertMap
 * column whose strategy is 'snapshot'. Returns [] if none.
 *
 * @param {object} spec
 * @returns {Array<{prodCol:string, stagingCol:string, idigKey:string}>}
 */
function snapshotEntriesFor(spec) {
  const out = [];
  if (!spec || !spec.upsertMap) return out;
  for (const [prodCol, mapping] of Object.entries(spec.upsertMap)) {
    const { src: stagingCol, conflict: strategy } = normaliseEntry(prodCol, mapping);
    if (strategy !== 'snapshot') continue;
    const meta = SNAPSHOT_FIELDS[stagingCol];
    if (!meta) {
      throw new Error(
        `snapshotStrategy: column ${prodCol} (staging '${stagingCol}') ` +
        `is tagged 'snapshot' but missing from SNAPSHOT_FIELDS in definitions.js`
      );
    }
    out.push({ prodCol, stagingCol, idigKey: meta.idigKey });
  }
  return out;
}

/**
 * Strip an outer "WHERE ..." prefix so we can splice the predicate
 * into a larger statement using AND. Returns '' for empty inputs.
 *
 * @param {string} where
 * @returns {string} inner predicate (no leading WHERE), or ''
 */
function stripWhere(where) {
  if (!where) return '';
  return where.replace(/^\s*WHERE\s+/i, '').trim();
}

/**
 * For one resolved spec, log any (uuid, field) conflicts to
 * audit.idig_field_conflict, then pre-mask the staging column to NULL
 * everywhere the bridge must NOT overwrite prod.
 *
 * Returns the number of conflicts logged. Caller aggregates across specs
 * for audit.idig_sync_log.conflicts.
 *
 * @param {import('pg').PoolClient} client
 * @param {object} ctx     - { importTable, project, trench, toCommit }
 * @param {object} spec    - resolved (non-dynamic) spec
 * @returns {Promise<number>}
 */
async function applyToSpec(client, ctx, spec) {
  const entries = snapshotEntriesFor(spec);
  if (entries.length === 0) return 0;

  const wherePred = stripWhere(spec.where);
  const wherePredAnd = wherePred ? `AND ${wherePred}` : '';
  let total = 0;

  // 1. Conflict logging --------------------------------------------------
  // For each snapshot field independently. Only fires when:
  //   - a snapshot exists (BASE present),
  //   - iDig HEAD differs from BASE,
  //   - prod differs from BASE,
  //   - prod also differs from the new iDig value (otherwise the
  //     three values are effectively the same and there's no real
  //     conflict).
  for (const { prodCol, stagingCol, idigKey } of entries) {
    const sql =
      `INSERT INTO audit.idig_field_conflict
         (project, trench, identifier_uuid, target_table, field_name,
          base_value, idig_value, ikaros_value, detected_commit)
       SELECT $1, $2, im.identifieruuid::uuid, $4, $5,
              s.last_survey ->> $5,
              im.${stagingCol}::text,
              p.${prodCol}::text,
              $3
         FROM ${ctx.importTable} im
         JOIN audit.idig_survey_state s
           ON s.project = $1 AND s.trench = $2
          AND s.identifier_uuid = im.identifieruuid::uuid
         JOIN ${spec.target} p
           ON p.uuid = im.identifieruuid::uuid
        WHERE s.last_survey IS NOT NULL
          AND s.last_survey ->> $5 IS DISTINCT FROM im.${stagingCol}::text
          AND s.last_survey ->> $5 IS DISTINCT FROM p.${prodCol}::text
          AND p.${prodCol}::text IS DISTINCT FROM im.${stagingCol}::text
          ${wherePredAnd}`;
    const res = await client.query(sql, [
      ctx.project, ctx.trench, ctx.toCommit || null, spec.target, idigKey,
    ]);
    total += res.rowCount || 0;
  }

  // 2. Pre-mask staging --------------------------------------------------
  // One UPDATE per spec covering all snapshot fields. For each field,
  // KEEP the staging value only when (a) we have a BASE snapshot AND
  // (b) iDig changed since BASE AND (c) IKAROS did NOT change. In any
  // other case set staging to NULL so the upsert (snapshot strategy =
  // COALESCE(EXCLUDED, target)) leaves prod untouched.
  const setClauses = entries.map(({ prodCol, stagingCol, idigKey }) => {
    // SQL string literal: single-quoted, with embedded quotes doubled.
    // (Do NOT use JSON.stringify here — that produces double quotes,
    // which Postgres parses as an identifier, yielding the unhelpful
    // "column \"Description\" does not exist".)
    const k = `'${String(idigKey).replace(/'/g, "''")}'`;
    return `${stagingCol} = CASE
      WHEN s.last_survey IS NOT NULL
       AND s.last_survey ->> ${k} IS DISTINCT FROM im.${stagingCol}::text
       AND s.last_survey ->> ${k} IS NOT DISTINCT FROM p.${prodCol}::text
      THEN im.${stagingCol}
      ELSE NULL
    END`;
  }).join(',\n      ');

  const maskSql =
    `UPDATE ${ctx.importTable} im
        SET ${setClauses}
       FROM audit.idig_survey_state s
       LEFT JOIN ${spec.target} p ON p.uuid = s.identifier_uuid
      WHERE s.project = $1 AND s.trench = $2
        AND s.identifier_uuid = im.identifieruuid::uuid
        ${wherePredAnd}`;
  await client.query(maskSql, [ctx.project, ctx.trench]);

  return total;
}

/**
 * Apply snapshot-strategy logic across a resolved list of specs.
 * Dynamic sub-specs (sampleSpec) are expanded by the caller before
 * being passed in.
 *
 * @param {import('pg').PoolClient} client
 * @param {object} ctx
 * @param {Array<object>} specs - resolved, dynamic-expanded specs
 * @returns {Promise<{conflicts: number}>}
 */
async function applyAll(client, ctx, specs) {
  let conflicts = 0;
  for (const spec of specs) {
    if (spec.dynamic) continue; // expand-then-call expected; defensive guard
    conflicts += await applyToSpec(client, ctx, spec);
  }
  return { conflicts };
}

/**
 * Expand any dynamic specs so caller can iterate uniformly.
 * Static specs pass through unchanged.
 */
async function expandSpecs(client, ctx, specs) {
  const out = [];
  for (const spec of specs) {
    if (spec.dynamic) {
      const sub = await spec.dynamic(client, ctx);
      out.push(...sub);
    } else {
      out.push(spec);
    }
  }
  return out;
}

/**
 * Auto-resolve previously-logged conflicts that have since converged
 * (prod and iDig HEAD now hold the same value, regardless of how they
 * got there — outbox push, manual iPad edit, manual prod edit + later
 * iPad echo). Run AFTER writeProvenance, so the freshly-pulled iDig
 * value is sitting in audit.idig_survey_state.last_survey.
 *
 * Marks unresolved rows in audit.idig_field_conflict as
 * (resolved_at = now(), resolution = 'converged: <value>'). Returns
 * the number of conflicts resolved.
 *
 * @param {import('pg').PoolClient} client
 * @param {object} ctx     - { project, trench }
 * @param {Array<object>} specs - dynamic-expanded specs
 * @returns {Promise<number>}
 */
async function reconcileConflicts(client, ctx, specs) {
  let resolved = 0;
  for (const spec of specs) {
    if (spec.dynamic) continue;
    const entries = snapshotEntriesFor(spec);
    if (entries.length === 0) continue;
    for (const { prodCol, idigKey } of entries) {
      const k = `'${String(idigKey).replace(/'/g, "''")}'`;
      const sql =
        `UPDATE audit.idig_field_conflict c
            SET resolved_at = now(),
                resolution  = 'converged: ' || COALESCE(p.${prodCol}::text, '<null>')
           FROM ${spec.target} p
           JOIN audit.idig_survey_state s
             ON s.identifier_uuid = p.uuid
            AND s.project = $1 AND s.trench = $2
          WHERE c.project = $1 AND c.trench = $2
            AND c.identifier_uuid = p.uuid
            AND c.target_table    = $3
            AND c.field_name      = $4
            AND c.resolved_at IS NULL
            AND s.last_survey ->> ${k} IS NOT DISTINCT FROM p.${prodCol}::text`;
      const res = await client.query(sql, [
        ctx.project, ctx.trench, spec.target, idigKey,
      ]);
      resolved += res.rowCount || 0;
    }
  }
  return resolved;
}

module.exports = {
  snapshotEntriesFor,
  applyToSpec,
  applyAll,
  expandSpecs,
  reconcileConflicts,
  // for tests
  _internal: { stripWhere },
};
