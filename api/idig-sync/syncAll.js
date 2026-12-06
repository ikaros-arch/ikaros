/**
 * api/idig-sync/syncAll.js
 *
 * Iterate every (project, trench) bare repo under IDIG_SERVER_DIR and
 * call syncTrench for each. Used by the manual `POST /api/idig-sync/run`
 * route (when invoked without {project, trench}) and, in the future,
 * by a cron tick.
 *
 * Discovery convention: repos live two directories deep:
 *   <IDIG_SERVER_DIR>/<project>/<trench>/HEAD
 *
 * A directory is considered a bare repo iff it contains a `HEAD` file.
 * Anything else (e.g. `.git`, lockfiles, hidden dirs) is skipped
 * silently.
 *
 * Each trench runs in series — the upsert SQL on a single trench can
 * already exercise enough Postgres I/O that running several at once
 * gives no real win and complicates error handling.
 */

'use strict';

const fs   = require('node:fs/promises');
const path = require('node:path');

const { syncTrench } = require('./syncTrench');
const { load }       = require('./config');

/**
 * Yield every (project, trench) under `baseDir` whose directory looks
 * like a bare git repo (has a HEAD file).
 */
async function discoverTrenches(baseDir) {
  const out = [];
  let projects;
  try {
    projects = await fs.readdir(baseDir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return out;
    throw e;
  }
  for (const p of projects) {
    if (!p.isDirectory() || p.name.startsWith('.')) continue;
    const projDir = path.join(baseDir, p.name);
    let trenches;
    try {
      trenches = await fs.readdir(projDir, { withFileTypes: true });
    } catch { continue; }
    for (const t of trenches) {
      if (!t.isDirectory() || t.name.startsWith('.')) continue;
      const trenchDir = path.join(projDir, t.name);
      try {
        await fs.access(path.join(trenchDir, 'HEAD'));
        out.push({ project: p.name, trench: t.name });
      } catch { /* not a bare repo, skip */ }
    }
  }
  return out;
}

/**
 * Sync every trench (or only those matching the given filter).
 *
 * @param {object} args
 * @param {import('pg').Pool} args.pool
 * @param {string} [args.baseDir]              - default: config.repoBase
 * @param {string} [args.onlyProject]
 * @param {string} [args.onlyTrench]           - requires onlyProject
 * @returns {Promise<Array<{project,trench,result?,error?}>>}
 */
async function syncAll({ pool, baseDir, onlyProject, onlyTrench }) {
  const cfg = load();
  baseDir = baseDir || cfg.repoBase;
  if (!baseDir) throw new Error('IDIG_SERVER_DIR is not configured');

  let targets;
  if (onlyProject && onlyTrench) {
    targets = [{ project: onlyProject, trench: onlyTrench }];
  } else {
    targets = await discoverTrenches(baseDir);
    if (onlyProject) targets = targets.filter(t => t.project === onlyProject);
  }

  // Optional pilot gate: when IDIG_PULL_ALLOWLIST_ONLY=1, only pull
  // trenches that are listed in audit.idig_sync_enabled. This lets us
  // turn on full two-way sync (pull + outbox push) for one trench at a
  // time during the rollout without dragging every legacy trench into
  // the new merge logic on every webhook tick. Explicit
  // {project, trench} from the caller (manual /run, CLI, webhook with
  // a payload) always bypasses the gate.
  if (
    process.env.IDIG_PULL_ALLOWLIST_ONLY === '1' &&
    !(onlyProject && onlyTrench)
  ) {
    const { rows } = await pool.query(
      `SELECT project, trench FROM audit.idig_sync_enabled`
    );
    const allow = new Set(rows.map(r => `${r.project}\x00${r.trench}`));
    const before = targets.length;
    targets = targets.filter(t => allow.has(`${t.project}\x00${t.trench}`));
    if (before !== targets.length) {
      console.log(
        `[idig-sync] pull allowlist active: ${targets.length}/${before} trench(es)`
      );
    }
  }

  const results = [];
  for (const { project, trench } of targets) {
    try {
      const result = await syncTrench({ pool, baseDir, project, trench });
      results.push({ project, trench, result });
    } catch (e) {
      // syncTrench already wrote an 'error' row to audit.idig_sync_log
      // before re-throwing; just record it for the HTTP caller.
      results.push({ project, trench, error: e.message || String(e) });
    }
  }
  return results;
}

module.exports = { syncAll, discoverTrenches };
