/**
 * provenanceWriter.js
 *
 * Persist per-survey blob SHAs to `audit.idig_survey_state` and update
 * the per-trench cursor in `audit.idig_sync_state`. Also records each
 * sync attempt in `audit.idig_sync_log`.
 *
 * All functions accept a pg client and assume the caller controls
 * the surrounding transaction.
 */

'use strict';

// Known iDig quirk: for surveys of Type='Plan', IdentifierUUID is not
// a UUID at all but a free-form string (e.g. "kav1_wk3"). Every other
// type uses a real UUID. The audit.idig_survey_state.identifier_uuid
// column is uuid-typed, so we drop Plan rows here. They are also
// safe to drop from provenance: no upsert spec targets Type='Plan',
// so they never reach prod.* either.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = s => typeof s === 'string' && UUID_RE.test(s);

/**
 * Load the previous-state map for a trench:
 *   Map<identifier_uuid, blob_sha>
 * Only rows with last_status='present' are returned (tombstones are
 * treated as absent, mirroring `gitReader.classifySurveys` semantics).
 */
async function loadPreviousState(client, project, trench) {
  const { rows } = await client.query(
    `SELECT identifier_uuid, blob_sha
       FROM audit.idig_survey_state
      WHERE project = $1 AND trench = $2 AND last_status = 'present'`,
    [project, trench]
  );
  const m = new Map();
  for (const r of rows) m.set(r.identifier_uuid, r.blob_sha);
  return m;
}

/**
 * Upsert provenance rows after a successful sync.
 *
 * @param {Array<{uuid:string, blobSha:string, survey?:object}>} present
 *        surveys seen at toCommit. If `survey` is provided it is
 *        persisted into audit.idig_survey_state.last_survey as the
 *        BASE for future three-way diffs (see migration 024).
 * @param {string[]} deletedUuids - surveys missing from toCommit
 */
async function writeProvenance(client, { project, trench, toCommit, present, deletedUuids }) {
  // Drop non-UUID identifiers — see UUID_RE comment above.
  present      = present.filter(p => isUuid(p.uuid));
  deletedUuids = deletedUuids.filter(isUuid);

  if (present.length > 0) {
    // Build a single multi-VALUES upsert. UUIDs are uuid-typed so we
    // can pass them as text; pg will cast.
    const values = [];
    const params = [];
    let p = 1;
    for (const { uuid, blobSha, survey } of present) {
      values.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, 'present', $${p++}::jsonb)`);
      params.push(
        project, trench, uuid, blobSha, toCommit,
        survey ? JSON.stringify(survey) : null
      );
    }
    await client.query(
      `INSERT INTO audit.idig_survey_state
         (project, trench, identifier_uuid, blob_sha, last_seen_commit, last_status, last_survey)
       VALUES ${values.join(', ')}
       ON CONFLICT (project, trench, identifier_uuid) DO UPDATE SET
         blob_sha         = EXCLUDED.blob_sha,
         last_seen_commit = EXCLUDED.last_seen_commit,
         last_status      = 'present',
         last_survey      = COALESCE(EXCLUDED.last_survey, audit.idig_survey_state.last_survey)`,
      params
    );
  }

  if (deletedUuids.length > 0) {
    await client.query(
      `UPDATE audit.idig_survey_state
          SET blob_sha    = NULL,
              last_status = 'deleted',
              last_seen_commit = $3
        WHERE project = $1 AND trench = $2
          AND identifier_uuid = ANY($4::uuid[])`,
      [project, trench, toCommit, deletedUuids]
    );
  }
}

/**
 * Load a single survey snapshot (last imported survey JSON) for a
 * specific UUID. Returns null when no snapshot exists — either the
 * UUID has never been synced, or it predates migration 024.
 *
 * Callers (notably the outbox drainer) use this to compute IKAROS-side
 * deltas against the BASE that iDig last agreed on.
 */
async function loadSnapshot(client, project, trench, identifierUuid) {
  if (!isUuid(identifierUuid)) return null;
  const { rows } = await client.query(
    `SELECT last_survey
       FROM audit.idig_survey_state
      WHERE project = $1 AND trench = $2 AND identifier_uuid = $3::uuid`,
    [project, trench, identifierUuid]
  );
  return rows[0]?.last_survey || null;
}

/**
 * Update the per-trench cursor.
 */
async function writeCursor(client, { project, trench, toCommit, status, error, surveyCount, warning }) {
  await client.query(
    `INSERT INTO audit.idig_sync_state
       (project, trench, last_commit, last_synced_at, last_status, last_error, last_survey_count, last_warning)
     VALUES ($1, $2, $3, now(), $4, $5, $6, $7)
     ON CONFLICT (project, trench) DO UPDATE SET
       last_commit       = COALESCE(EXCLUDED.last_commit, audit.idig_sync_state.last_commit),
       last_synced_at    = EXCLUDED.last_synced_at,
       last_status       = EXCLUDED.last_status,
       last_error        = EXCLUDED.last_error,
       last_survey_count = COALESCE(EXCLUDED.last_survey_count, audit.idig_sync_state.last_survey_count),
       last_warning      = EXCLUDED.last_warning`,
    [project, trench, toCommit || null, status, error || null, surveyCount ?? null, warning ?? null]
  );
}

/**
 * Append one row to audit.idig_sync_log. Returns the new id so the
 * caller can correlate further events (push retries, etc.).
 */
async function startLog(client, { project, trench, direction, fromCommit }) {
  const { rows } = await client.query(
    `INSERT INTO audit.idig_sync_log
       (project, trench, direction, from_commit, status)
     VALUES ($1, $2, $3, $4, 'in-progress')
     RETURNING id`,
    [project, trench, direction, fromCommit || null]
  );
  return rows[0].id;
}

async function finishLog(client, id, {
  toCommit, status, error,
  surveysAdded, surveysChanged, surveysUnchanged, surveysDeleted,
  rowsUpserted, conflicts, warnings,
}) {
  await client.query(
    `UPDATE audit.idig_sync_log
        SET finished_at      = now(),
            to_commit        = $2,
            status           = $3,
            error            = $4,
            surveys_added    = $5,
            surveys_changed  = $6,
            surveys_unchanged = $7,
            surveys_deleted  = $8,
            rows_upserted    = $9,
            conflicts        = COALESCE($10, conflicts),
            warnings         = COALESCE($11, warnings)
      WHERE id = $1`,
    [
      id,
      toCommit || null,
      status,
      error || null,
      surveysAdded ?? null,
      surveysChanged ?? null,
      surveysUnchanged ?? null,
      surveysDeleted ?? null,
      rowsUpserted ? JSON.stringify(rowsUpserted) : null,
      conflicts ?? null,
      warnings ?? null,
    ]
  );
}

module.exports = {
  loadPreviousState,
  loadSnapshot,
  writeProvenance,
  writeCursor,
  startLog,
  finishLog,
};
