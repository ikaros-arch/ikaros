/**
 * syncTrench.js
 *
 * Per-trench pull orchestrator.
 *
 *   1. Resolve current HEAD commit of the bare git repo.
 *   2. Load previous (uuid -> blob_sha) state from audit.idig_survey_state.
 *   3. List surveys at HEAD; classify added/changed/unchanged/deleted.
 *   4. If nothing changed -> log 'no-change' and bail.
 *   5. Open a Postgres transaction:
 *        a. Read every present survey blob (added + changed + unchanged
 *           need to be in the staging table because the upserts join
 *           against the entire trench, not just the delta).
 *        b. enrichRows + loadStaging.
 *        c. runAll(spec list) + insertRelationships.
 *        d. writeProvenance + writeCursor.
 *        e. finishLog.
 *      On error: ROLLBACK, then writeCursor + finishLog with status='error'
 *      in a fresh tx.
 *
 * The bridge connects as the `idig_sync` role (see migration 022).
 */

'use strict';

const { getReader }    = require('./readers');
const { surveyToRow, enrichRows } = require('./surveyToRow');
const { loadStaging }  = require('./stagingLoader');
const { getUpsertSpecs } = require('./definitions');
const upsertRunner     = require('./upsertRunner');
const snapshotStrategy = require('./snapshotStrategy');
const provenance       = require('./provenanceWriter');

const gitReader = getReader();

/**
 * @param {object} args
 * @param {import('pg').Pool} args.pool   - Postgres pool (idig_sync role)
 * @param {string} args.baseDir           - process.env.IDIG_SERVER_DIR
 * @param {string} args.project
 * @param {string} args.trench
 * @returns {Promise<{status:string, fromCommit:string|null, toCommit:string|null,
 *                    counts:Record<string,number>, classification:object}>}
 */
async function syncTrench({ pool, baseDir, project, trench }) {
  const headSha = await gitReader.headCommit({ baseDir, project, trench });
  if (!headSha) {
    return {
      status: 'no-change', fromCommit: null, toCommit: null,
      counts: {}, classification: { added: 0, changed: 0, unchanged: 0, deleted: 0 },
    };
  }

  // Open a connection up-front so cursor reads + tx writes share state.
  const client = await pool.connect();
  let logId = null;
  let fromCommit = null;
  try {
    // Look up the previous cursor (read-only, no tx needed).
    const cursor = await client.query(
      `SELECT last_commit FROM audit.idig_sync_state
        WHERE project = $1 AND trench = $2`,
      [project, trench]
    );
    fromCommit = cursor.rows[0]?.last_commit ?? null;

    if (fromCommit === headSha) {
      // Cheap fast-path: still log it for visibility but skip work.
      logId = await provenance.startLog(client, {
        project, trench, direction: 'pull', fromCommit,
      });
      await provenance.finishLog(client, logId, {
        toCommit: headSha, status: 'no-change',
        surveysAdded: 0, surveysChanged: 0, surveysUnchanged: 0, surveysDeleted: 0,
        rowsUpserted: {},
      });
      return {
        status: 'no-change', fromCommit, toCommit: headSha,
        counts: {}, classification: { added: 0, changed: 0, unchanged: 0, deleted: 0 },
      };
    }

    logId = await provenance.startLog(client, {
      project, trench, direction: 'pull', fromCommit,
    });

    // Enumerate + classify (cheap, no blob reads yet).
    const current = await gitReader.listSurveys({ baseDir, project, trench, commit: headSha });
    const previous = await provenance.loadPreviousState(client, project, trench);
    const classed = gitReader.classifySurveys(current, previous);

    // Read every present survey blob. Upserts read the full trench, not
    // just the delta, because relationship + parent computation needs
    // to see all rows. Unchanged blobs are still cheap to read (git
    // memoises by SHA).
    const rows = [];
    // Keep surveys parallel to `current` so we can persist snapshots
    // alongside provenance below. Surveys with non-UUID identifiers
    // (Type='Plan') are filtered out by writeProvenance itself.
    const surveyByUuid = new Map();
    for (const s of current) {
      const survey = await gitReader.readSurvey({
        baseDir, project, trench, blobSha: s.blobSha,
      });
      surveyByUuid.set(s.uuid, survey);
      rows.push(surveyToRow(survey));
    }
    enrichRows(rows);

    // Transactional load + upsert + provenance.
    await client.query('BEGIN');
    try {
      const staging = await loadStaging(client, { project, trench, rows });
      const importColumns = await upsertRunner.getImportColumns(client, staging.table);
      const specs = getUpsertSpecs(importColumns);

      // Three-way merge: log conflicts and pre-mask staging BEFORE the
      // upsert. After this step the staging table holds only iDig values
      // the bridge is authorised to apply (iDig changed since BASE AND
      // IKAROS did not). Everywhere else the snapshot column is NULL,
      // and the 'snapshot' strategy in upsertRunner keeps prod untouched.
      // See api/idig-sync/snapshotStrategy.js for the full matrix.
      const snapCtx = {
        importTable: staging.table, project, trench, toCommit: headSha,
      };
      const expandedSpecs = await snapshotStrategy.expandSpecs(client, snapCtx, specs);
      const { conflicts } = await snapshotStrategy.applyAll(client, snapCtx, expandedSpecs);

      const counts = await upsertRunner.runAll(
        client,
        { importTable: staging.table, errorSink: { project, trench } },
        specs
      );
      const relsInserted = await upsertRunner.insertRelationships(
        client,
        { importTable: staging.table }
      );
      if (relsInserted > 0) counts['prod.relationship'] = relsInserted;

      // Detect bag/sample title-changes: a row that just landed in a
      // *different* concrete child of prod.bag_parent than the previous
      // sync left behind. Both rows are kept (cleanup tooling lives in
      // scripts/cleanup/) — we only log so an operator notices. See
      // user request: "the new row should be written though, as it will
      // be easier for a user to check and clean up".
      const orphanWarnings = await detectBagTableChanges(client, {
        importTable: staging.table, project, trench,
      });

      await provenance.writeProvenance(client, {
        project, trench, toCommit: headSha,
        present: current.map(s => ({
          uuid: s.uuid,
          blobSha: s.blobSha,
          survey: surveyByUuid.get(s.uuid),
        })),
        deletedUuids: classed.deleted,
      });

      // Auto-resolve any previously-logged field conflicts that have
      // since converged (prod and iDig HEAD now hold the same value).
      // Cheap query, runs after writeProvenance so last_survey reflects
      // the iDig value we just ingested.
      const reconciled = await snapshotStrategy.reconcileConflicts(
        client, { project, trench }, expandedSpecs
      );
      if (reconciled > 0) {
        // eslint-disable-next-line no-console
        console.log(`[idig-sync] ${project}/${trench}: auto-resolved ${reconciled} converged conflict(s)`);
      }
      await provenance.writeCursor(client, {
        project, trench, toCommit: headSha, status: 'ok',
        surveyCount: current.length,
        warning: orphanWarnings.summary,
      });
      await provenance.finishLog(client, logId, {
        toCommit: headSha, status: 'ok',
        surveysAdded:    classed.added.length,
        surveysChanged:  classed.changed.length,
        surveysUnchanged: classed.unchanged.length,
        surveysDeleted:  classed.deleted.length,
        rowsUpserted:    counts,
        conflicts,
        warnings:        orphanWarnings.count,
      });
      await client.query('COMMIT');

      return {
        status: 'ok', fromCommit, toCommit: headSha,
        counts,
        classification: {
          added:    classed.added.length,
          changed:  classed.changed.length,
          unchanged: classed.unchanged.length,
          deleted:  classed.deleted.length,
        },
      };
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    }
  } catch (err) {
    // Best-effort error recording in a fresh tx (the previous one,
    // if any, has already rolled back).
    try {
      await provenance.writeCursor(client, {
        project, trench, toCommit: null, status: 'error',
        error: String(err && err.message || err),
      });
      if (logId !== null) {
        await provenance.finishLog(client, logId, {
          toCommit: null, status: 'error',
          error: String(err && err.message || err),
        });
      }
    } catch (_) { /* swallow: we're already on the error path */ }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { syncTrench };

/**
 * Detect rows whose iDig title now routes them to a different child of
 * prod.bag_parent than the existing prod row (i.e. category was edited
 * on the iPad after the bag was first ingested). The bridge writes the
 * new row regardless; this only emits a warning so an operator can
 * remove the stale sibling via scripts/cleanup/.
 *
 * Returns { count, summary }: count is the number of orphan-producing
 * uuids; summary is a short human-readable line for
 * audit.idig_sync_state.last_warning (or null when count = 0).
 */
async function detectBagTableChanges(client, { importTable, project, trench }) {
  // Read-only against prod.bag_parent. The idig_sync role has SELECT
  // (granted by migration 027) but no INSERT/UPDATE/DELETE on the
  // abstract parent — writes always go to a concrete child table.
  const { rows } = await client.query(
    `WITH bp AS (
        SELECT uuid, tableoid::regclass::text AS tbl
          FROM prod.bag_parent
     ), dups AS (
        SELECT uuid, array_agg(tbl ORDER BY tbl) AS tbls
          FROM bp GROUP BY uuid HAVING count(*) > 1
     )
     SELECT d.uuid, d.tbls
       FROM dups d
       JOIN ${importTable} im ON im.identifieruuid::uuid = d.uuid
      WHERE im.subtype ILIKE 'SampleOrBag'`,
  );
  const count = rows.length;
  if (count === 0) return { count: 0, summary: null };
  const sample = rows.slice(0, 3)
    .map(r => `${r.uuid} in [${r.tbls.join(', ')}]`).join('; ');
  const summary =
    `${count} bag/sample uuid(s) appear in multiple bag_parent children` +
    ` (likely category change on iPad). e.g. ${sample}.` +
    ` Use scripts/cleanup/09_detect_bag_orphans.sql to triage.`;
  // eslint-disable-next-line no-console
  console.warn(`[idig-sync] ${project}/${trench}: ${summary}`);
  return { count, summary };
}
