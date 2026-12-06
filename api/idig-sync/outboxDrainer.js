/**
 * outboxDrainer.js
 *
 * Postgres → iDig writeback path. Drains pending rows from
 * `import.idig_outbox`, groups them by (project, trench), assembles a
 * full SyncTrench payload (current trench surveys with patches applied
 * in-memory), and POSTs to idig-server.
 *
 * Per-row outcomes:
 *   - 'applied'   : iDig accepted the push; resulting_commit recorded.
 *                   The new commit will be picked up by the next pull
 *                   (idig-server's webhook fires StatusPushed → bridge
 *                   pulls → audit.idig_sync_state advances).
 *   - 'stale-base': iDig HEAD has moved past the row's base_commit AND
 *                   one auto-rebase attempt also returned `pull` /
 *                   touched the same survey. Left for human triage.
 *   - 'error'     : Network / forbidden / missing-attachment / other.
 *                   `last_error` records the message; `attempts` bumps.
 *
 * Concurrency: the drainer holds a transaction-scoped advisory lock
 * per (project, trench) so two concurrent /drain calls can't both push
 * the same trench. Other trenches drain in parallel.
 *
 * Geometry: `geom` patches are expected to be WKT strings. They are
 * written verbatim into iDig's `CoverageXYZ` field. Other patches are
 * coerced with String().
 */

'use strict';

const { getReader } = require('./readers');
const { PUSHABLE_TO_IDIG, assertPushable } = require('./pushable');
const { syncTrench: idigSyncTrench } = require('./idigClient');
const { loadSnapshot } = require('./provenanceWriter');

const gitReader = getReader();

// 32-bit hash for pg_try_advisory_xact_lock. Same algo as Java
// String#hashCode; collisions across trenches are harmless because
// drains for different trenches don't conflict logically — the lock
// is just a politeness against double-push.
function hashKey(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return h;
}

// ---------------------------------------------------------------------------
// Patch application
// ---------------------------------------------------------------------------

/**
 * Apply a single field_patch to an in-memory survey object (CamelCase
 * keys, as read from a `.survey` blob). Returns a new object; does not
 * mutate the input.
 */
function applyPatchToSurvey(survey, fieldPatch) {
  const out = { ...survey };
  for (const [col, value] of Object.entries(fieldPatch)) {
    const camel = PUSHABLE_TO_IDIG[col];
    if (!camel) {
      // assertPushable should have caught this earlier; defensive.
      throw new Error(`outboxDrainer: column '${col}' has no iDig mapping`);
    }
    if (value === null || value === undefined) {
      delete out[camel];
    } else {
      out[camel] = String(value);
    }
  }
  return out;
}

/**
 * Compare a queued field_patch against the BASE snapshot (= the iDig
 * survey JSON we last imported for this UUID). Returns:
 *   {
 *     effective: { col: value, ... } // patch entries that actually
 *                                    // differ from BASE (the real
 *                                    // IKAROS-side delta)
 *     noop:      [col, ...]          // entries equal to BASE
 *     concurrent:[col, ...]          // entries where HEAD's value
 *                                    // also differs from BASE (= iPad
 *                                    // edited the same field since
 *                                    // last sync). The push will
 *                                    // still go; iDig's three-way
 *                                    // merge UI lets the iPad user
 *                                    // pick a winner.
 *   }
 * If `snapshot` is null (pre-024 row, or never-synced UUID) the
 * function falls back to {effective: fieldPatch, noop: [], concurrent: []}
 * — i.e. existing behaviour, no dedup, no conflict logging.
 */
function diffPatchAgainstSnapshot(fieldPatch, snapshot, headSurvey) {
  if (!snapshot) {
    return { effective: { ...fieldPatch }, noop: [], concurrent: [] };
  }
  const effective = {};
  const noop = [];
  const concurrent = [];
  for (const [col, value] of Object.entries(fieldPatch)) {
    const camel = PUSHABLE_TO_IDIG[col];
    if (!camel) { effective[col] = value; continue; }
    const baseVal = snapshot[camel];
    const proposed = (value === null || value === undefined) ? undefined : String(value);
    const baseStr  = (baseVal === null || baseVal === undefined) ? undefined : String(baseVal);
    if (proposed === baseStr) {
      noop.push(col);
      continue;
    }
    effective[col] = value;
    if (headSurvey) {
      const headVal = headSurvey[camel];
      const headStr = (headVal === null || headVal === undefined) ? undefined : String(headVal);
      if (headStr !== baseStr) {
        concurrent.push(col);
      }
    }
  }
  return { effective, noop, concurrent };
}

// ---------------------------------------------------------------------------
// Per-trench drain
// ---------------------------------------------------------------------------

/**
 * Drain all pending outbox rows for one (project, trench). Internal —
 * called by drainOutbox after grouping.
 */
async function drainTrench({
  client, baseDir, idigBaseUrl, idigUser, idigPassword, idigDevice,
  project, trench, rows, log,
}) {
  // Politeness lock — best-effort.
  const lockKey = hashKey(`idig-drain:${project}/${trench}`);
  const lockRes = await client.query(
    'SELECT pg_try_advisory_xact_lock($1) AS got', [lockKey]
  );
  if (!lockRes.rows[0].got) {
    log(`[${project}/${trench}] another drain holds the lock; skipping`);
    return { project, trench, skipped: rows.length, reason: 'locked' };
  }

  // Snapshot iDig HEAD + load surveys + preferences.
  const headSha = await gitReader.headCommit({ baseDir, project, trench });
  if (!headSha) {
    // No repo / empty repo. Mark all rows as error so they don't loop.
    for (const r of rows) {
      await markRow(client, r.id, 'error', `trench has no HEAD commit`);
    }
    return { project, trench, applied: 0, errors: rows.length };
  }

  const listed = await gitReader.listSurveys({ baseDir, project, trench, commit: headSha });
  // iDig stores survey filenames as UPPER-CASE UUIDs. Postgres uuid
  // values come back lower-case. Normalise both sides to upper-case
  // for the lookup so casing differences don't cause false misses.
  const byUuid = new Map();
  for (const s of listed) byUuid.set(s.uuid.toUpperCase(), s);

  // Cache parsed surveys lazily — most patches will only touch a few.
  const parsedCache = new Map();
  async function loadSurvey(uuid) {
    const key = String(uuid).toUpperCase();
    if (parsedCache.has(key)) return parsedCache.get(key);
    const meta = byUuid.get(key);
    if (!meta) return null;
    const obj = await gitReader.readSurvey({
      baseDir, project, trench, blobSha: meta.blobSha,
    });
    parsedCache.set(key, obj);
    return obj;
  }

  // First pass: apply every row to its survey copy. Rows targeting an
  // unknown UUID fail fast (no point shipping them). Rows whose
  // field_patch is a no-op against the BASE snapshot (= iDig already
  // has the value we want, we are just echoing what we imported) are
  // marked applied without contacting iDig — this breaks pull/push
  // ping-pong loops.
  const appliedRows = [];
  for (const r of rows) {
    try {
      assertPushable(r.field_patch);
    } catch (e) {
      await markRow(client, r.id, 'error', `whitelist: ${e.message}`);
      continue;
    }
    const current = await loadSurvey(r.identifier_uuid);
    if (!current) {
      await markRow(client, r.id, 'error',
        `survey ${r.identifier_uuid} is not present in trench HEAD`);
      continue;
    }
    const snapshot = await loadSnapshot(client, project, trench, r.identifier_uuid);
    const { effective, noop, concurrent } =
      diffPatchAgainstSnapshot(r.field_patch, snapshot, current);

    if (Object.keys(effective).length === 0) {
      // Every patched field already matches BASE — nothing to push.
      // Mark applied and record the no-op for traceability.
      const note = `no-op vs snapshot (fields: ${noop.join(', ')})`;
      await markRow(client, r.id, 'applied', note, headSha);
      log(`[${project}/${trench}] outbox row ${r.id}: ${note}; skipping push`);
      continue;
    }

    if (concurrent.length > 0) {
      // Specialist and iPad both edited the same field(s) since the
      // last sync. Push goes ahead; iDig's three-way merge will
      // surface the diff to the iPad user on their next sync.
      log(`[${project}/${trench}] outbox row ${r.id}: concurrent iDig edit on `
        + `${concurrent.join(', ')} — push will trigger iDig merge UI`);
    }

    const patched = applyPatchToSurvey(current, effective);
    parsedCache.set(String(r.identifier_uuid).toUpperCase(), patched);
    // Stash the effective patch so rebaseAndRetry uses the same
    // (deduped) field set rather than re-pushing no-ops.
    r._effective_patch = effective;
    appliedRows.push(r);
  }

  if (appliedRows.length === 0) {
    return { project, trench, applied: 0, errors: rows.length };
  }

  // Build the full surveys array (every survey at HEAD, with patches
  // applied where relevant). iDig diffs against its own HEAD, so this
  // is cheap regardless of trench size.
  const surveys = [];
  for (const meta of listed) {
    surveys.push(parsedCache.get(meta.uuid) || await loadSurvey(meta.uuid));
  }
  const preferences = await gitReader.readPreferences({
    baseDir, project, trench, commit: headSha,
  });

  // Compose a human-readable commit message.
  const message = `IKAROS bridge: ${appliedRows.length} field correction(s)`;

  let resp;
  try {
    resp = await idigSyncTrench({
      baseUrl: idigBaseUrl, user: idigUser, password: idigPassword,
      project, trench,
      head: headSha,
      device: idigDevice,
      message,
      surveys,
      preferences,
    });
  } catch (e) {
    // Network / HTTP failure — bump attempts on every row, leave them
    // pending for retry on the next drain tick.
    for (const r of appliedRows) {
      await client.query(
        `UPDATE import.idig_outbox
            SET attempts = attempts + 1, last_error = $2
          WHERE id = $1`,
        [r.id, e.message]
      );
    }
    return { project, trench, applied: 0, errors: appliedRows.length, transport: e.message };
  }

  // Handle response status.
  if (resp.status === 'pushed' || resp.status === 'ok') {
    const newCommit = resp.version || null;
    for (const r of appliedRows) {
      await markRow(client, r.id, 'applied', null, newCommit);
    }
    log(`[${project}/${trench}] pushed ${appliedRows.length} rows → ${newCommit}`);
    return { project, trench, applied: appliedRows.length, errors: 0, commit: newCommit };
  }

  if (resp.status === 'pull') {
    // iDig HEAD moved underneath us. Auto-rebase ONCE: re-read HEAD,
    // re-apply patches, retry. If it still says 'pull' we mark the
    // rows stale-base.
    log(`[${project}/${trench}] received 'pull' (server version ${resp.version}); auto-rebasing`);
    return await rebaseAndRetry({
      client, baseDir, idigBaseUrl, idigUser, idigPassword, idigDevice,
      project, trench, appliedRows, log,
    });
  }

  if (resp.status === 'missing') {
    const detail = `iDig reports missing attachments: ${(resp.missing || []).join(', ')}`;
    for (const r of appliedRows) {
      await markRow(client, r.id, 'error', detail);
    }
    return { project, trench, applied: 0, errors: appliedRows.length, missing: resp.missing };
  }

  if (resp.status === 'forbidden') {
    const detail = `iDig user '${idigUser}' lacks write access to ${project}/${trench}`;
    for (const r of appliedRows) {
      await markRow(client, r.id, 'error', detail);
    }
    return { project, trench, applied: 0, errors: appliedRows.length, forbidden: true };
  }

  // Unknown status.
  const detail = `iDig returned unknown status '${resp.status}'`;
  for (const r of appliedRows) {
    await markRow(client, r.id, 'error', detail);
  }
  return { project, trench, applied: 0, errors: appliedRows.length, unknown: resp.status };
}

/**
 * One-shot rebase: re-read HEAD, re-apply patches on top of the new
 * surveys, push again. Either succeeds or marks rows 'stale-base'.
 */
async function rebaseAndRetry({
  client, baseDir, idigBaseUrl, idigUser, idigPassword, idigDevice,
  project, trench, appliedRows, log,
}) {
  const headSha = await gitReader.headCommit({ baseDir, project, trench });
  const listed = await gitReader.listSurveys({ baseDir, project, trench, commit: headSha });
  const byUuid = new Map();
  for (const s of listed) byUuid.set(s.uuid.toUpperCase(), s);

  const parsedCache = new Map();
  async function loadSurvey(uuid) {
    const key = String(uuid).toUpperCase();
    if (parsedCache.has(key)) return parsedCache.get(key);
    const meta = byUuid.get(key);
    if (!meta) return null;
    const obj = await gitReader.readSurvey({
      baseDir, project, trench, blobSha: meta.blobSha,
    });
    parsedCache.set(key, obj);
    return obj;
  }

  for (const r of appliedRows) {
    const cur = await loadSurvey(r.identifier_uuid);
    if (!cur) {
      await markRow(client, r.id, 'error',
        `survey ${r.identifier_uuid} disappeared during rebase`);
      continue;
    }
    // Use the snapshot-deduped patch from the first pass when present
    // (rebase keeps the same effective field set; a fresh BASE diff
    // would re-include fields the new HEAD just changed and risk
    // clobbering the iPad's intent).
    const patch = r._effective_patch || r.field_patch;
    parsedCache.set(String(r.identifier_uuid).toUpperCase(), applyPatchToSurvey(cur, patch));
  }

  const surveys = [];
  for (const meta of listed) {
    surveys.push(parsedCache.get(meta.uuid) || await loadSurvey(meta.uuid));
  }
  const preferences = await gitReader.readPreferences({
    baseDir, project, trench, commit: headSha,
  });

  let resp;
  try {
    resp = await idigSyncTrench({
      baseUrl: idigBaseUrl, user: idigUser, password: idigPassword,
      project, trench,
      head: headSha,
      device: idigDevice,
      message: `IKAROS bridge: ${appliedRows.length} field correction(s) [rebased]`,
      surveys,
      preferences,
    });
  } catch (e) {
    for (const r of appliedRows) {
      await client.query(
        `UPDATE import.idig_outbox
            SET attempts = attempts + 1, last_error = $2
          WHERE id = $1`,
        [r.id, `rebase: ${e.message}`]
      );
    }
    return { project, trench, applied: 0, errors: appliedRows.length, transport: e.message };
  }

  if (resp.status === 'pushed' || resp.status === 'ok') {
    const newCommit = resp.version || null;
    for (const r of appliedRows) {
      await markRow(client, r.id, 'applied', null, newCommit);
    }
    log(`[${project}/${trench}] rebased push → ${newCommit}`);
    return { project, trench, applied: appliedRows.length, errors: 0, commit: newCommit, rebased: true };
  }

  // Still 'pull' (or worse) — give up.
  const detail = `stale-base: iDig HEAD moved twice during drain (status=${resp.status}, version=${resp.version})`;
  for (const r of appliedRows) {
    await markRow(client, r.id, 'stale-base', detail);
  }
  return { project, trench, applied: 0, errors: 0, staleBase: appliedRows.length };
}

async function markRow(client, id, status, errorMsg, resultingCommit = null) {
  await client.query(
    `UPDATE import.idig_outbox
        SET status = $2,
            attempts = attempts + 1,
            last_error = $3,
            processed_at = now(),
            resulting_commit = COALESCE($4, resulting_commit)
      WHERE id = $1`,
    [id, status, errorMsg, resultingCommit]
  );
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Drain pending outbox rows, optionally filtered to one (project,
 * trench). Each trench's rows are processed inside a single
 * transaction (so the advisory lock holds for the duration). Errors
 * in one trench do not abort others.
 *
 * @param {object} args
 * @param {import('pg').Pool} args.pool
 * @param {string} args.baseDir              - IDIG_SERVER_DIR
 * @param {string} args.idigBaseUrl
 * @param {string} args.idigUser
 * @param {string} args.idigPassword
 * @param {string} [args.idigDevice='ikaros-bridge']
 * @param {string} [args.project]            - filter
 * @param {string} [args.trench]             - filter
 * @param {number} [args.maxRows=500]        - per drain call
 * @param {(s:string)=>void} [args.log]      - default console.log
 * @returns {Promise<{results: Array, totals:{applied:number, errors:number, staleBase:number}}>}
 */
async function drainOutbox(args) {
  const {
    pool, baseDir, idigBaseUrl, idigUser, idigPassword,
    idigDevice = 'ikaros-bridge',
    project, trench, maxRows = 500,
    log = (m) => console.log('[idig-drain]', m),
  } = args;

  if (!baseDir)     throw new Error('drainOutbox: baseDir is required');
  if (!idigBaseUrl) throw new Error('drainOutbox: idigBaseUrl is required');
  if (!idigUser)    throw new Error('drainOutbox: idigUser is required');
  if (!idigPassword) throw new Error('drainOutbox: idigPassword is required');

  // Pull pending rows. FOR UPDATE SKIP LOCKED so a concurrent drain
  // claims a different slice.
  const where = ['status = $1'];
  const params = ['pending'];
  if (project) { params.push(project); where.push(`project = $${params.length}`); }
  if (trench)  { params.push(trench);  where.push(`trench  = $${params.length}`); }
  params.push(maxRows);

  const results = [];
  const totals = { applied: 0, errors: 0, staleBase: 0 };

  // One outer connection so we can hold the row-level locks across
  // per-trench transactions. Each trench gets its own BEGIN/COMMIT so
  // advisory locks release between trenches.
  const claimer = await pool.connect();
  let claimed;
  try {
    await claimer.query('BEGIN');
    claimed = await claimer.query(
      `SELECT id, project, trench, identifier_uuid, field_patch, base_commit,
              requested_by, requested_at
         FROM import.idig_outbox
        WHERE ${where.join(' AND ')}
        ORDER BY id
        LIMIT $${params.length}
        FOR UPDATE SKIP LOCKED`,
      params
    );
    // We don't update inside this tx; release the row locks immediately.
    // Per-row updates happen in the per-trench tx below using normal
    // row-level locking (writes always lock).
    await claimer.query('COMMIT');
  } catch (e) {
    await claimer.query('ROLLBACK').catch(() => {});
    claimer.release();
    throw e;
  } finally {
    claimer.release();
  }

  // Group by trench.
  const groups = new Map();
  for (const r of claimed.rows) {
    const key = `${r.project}\u0000${r.trench}`;
    if (!groups.has(key)) groups.set(key, { project: r.project, trench: r.trench, rows: [] });
    groups.get(key).rows.push(r);
  }

  for (const g of groups.values()) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const r = await drainTrench({
        client, baseDir, idigBaseUrl, idigUser, idigPassword, idigDevice,
        project: g.project, trench: g.trench, rows: g.rows, log,
      });
      await client.query('COMMIT');
      results.push(r);
      totals.applied   += r.applied   || 0;
      totals.errors    += r.errors    || 0;
      totals.staleBase += r.staleBase || 0;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      log(`[${g.project}/${g.trench}] drain failed: ${e.message}`);
      results.push({
        project: g.project, trench: g.trench,
        applied: 0, errors: g.rows.length, fatal: e.message,
      });
      totals.errors += g.rows.length;
    } finally {
      client.release();
    }
  }

  return { results, totals };
}

module.exports = {
  drainOutbox,
  // exported for tests
  _internal: { applyPatchToSurvey, hashKey },
};
