/**
 * api/idig-sync/config.js
 *
 * Single source of truth for the bridge's runtime configuration.
 * Reads environment variables once on first call and caches the
 * result. Also owns the singleton `pg.Pool` used by every code path
 * (routes, syncAll, syncTrench, the future outbox drainer).
 *
 * Env vars (see README.md "Operational notes"):
 *   IDIG_SERVER_DIR        - path to the bare git repos
 *   IDIG_BASE_URL          - HTTP base URL of idig-server (push path, future)
 *   IDIG_USER / _PASSWORD  - basic-auth creds (push path, future)
 *   IDIG_WEBHOOK_SECRET    - HMAC secret shared with idig-server
 *   IDIG_SYNC_API_TOKEN    - bearer token for POST /run, GET /status
 *   IDIG_SYNC_PG_HOST / _PORT / _DB / _USER / _PASSWORD
 *                          - Postgres connection (falls back to PG* / POSTGRES_*)
 *
 * Anything optional is left undefined; callers decide what to do.
 * Anything required by a particular code path is checked there, not
 * here, so partial deployments (e.g. pull-only without push creds)
 * remain possible.
 */

'use strict';

const path = require('node:path');
const { Pool } = require('pg');

let cached = null;
let pool   = null;

function load() {
  if (cached) return cached;
  const env = process.env;

  const pickFirst = (...keys) => {
    for (const k of keys) {
      if (env[k] !== undefined && env[k] !== '') return env[k];
    }
    return undefined;
  };

  cached = {
    repoBase:       env.IDIG_SERVER_DIR,
    idigBaseUrl:    env.IDIG_BASE_URL,
    idigUser:       env.IDIG_USER,
    idigPassword:   env.IDIG_PASSWORD,
    webhookSecret:  env.IDIG_WEBHOOK_SECRET,
    apiToken:       env.IDIG_SYNC_API_TOKEN,
    pg: {
      host:     pickFirst('IDIG_SYNC_PG_HOST', 'PGHOST', 'POSTGRES_HOST') || 'localhost',
      port: +(  pickFirst('IDIG_SYNC_PG_PORT', 'PGPORT', 'POSTGRES_PORT') || 5432),
      database: pickFirst('IDIG_SYNC_PG_DB',   'PGDATABASE', 'POSTGRES_DB') || 'data',
      user:     pickFirst('IDIG_SYNC_PG_USER', 'PGUSER', 'POSTGRES_USER') || 'idig_sync',
      password: pickFirst('IDIG_SYNC_PG_PASSWORD', 'PGPASSWORD', 'POSTGRES_PASSWORD') || '',
    },
  };
  return cached;
}

/**
 * Return the singleton pool. Created lazily on first call so importing
 * this module (e.g. from tests) doesn't open connections.
 */
function getPool() {
  if (!pool) {
    const { pg } = load();
    pool = new Pool(pg);
    pool.on('error', err => {
      console.error('[idig-sync] idle pg client error:', err.message);
    });
  }
  return pool;
}

/**
 * For tests: drop the cached config + pool. Does NOT close the pool;
 * callers that have a handle to it must close it themselves.
 */
function _reset() { cached = null; pool = null; }

/**
 * Resolve the on-disk path for a (project, trench) bare repo.
 * Trench names with spaces are kept as-is — the OS handles them.
 */
function repoPathFor(project, trench) {
  const cfg = load();
  if (!cfg.repoBase) {
    throw new Error('IDIG_SERVER_DIR is not configured');
  }
  return path.join(cfg.repoBase, project, trench);
}

module.exports = { load, getPool, repoPathFor, _reset };
