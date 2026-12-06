/**
 * api/idig-sync/routes.js
 *
 * Express router exposing the bridge over HTTP. Mounted by api/index.js
 * at /api/idig-sync.
 *
 *   GET  /status                  - cursor + recent log rows
 *   POST /run                     - manually trigger a pull (all or one trench)
 *   POST /webhook                 - HMAC-signed trigger from idig-server
 *
 * Auth model:
 *   - /run and /status require a bearer token matching IDIG_SYNC_API_TOKEN.
 *     Without that env var set, both routes refuse all requests.
 *   - /webhook requires an HMAC-SHA256 of the raw body keyed with
 *     IDIG_WEBHOOK_SECRET, sent as `X-IDig-Signature: sha256=<hex>`.
 *     Without IDIG_WEBHOOK_SECRET set, the route refuses all requests.
 *
 * The router does NOT block the HTTP response on a long-running sync
 * triggered from /webhook (idig-server has a short timeout). /run does
 * await the result so a human caller sees the outcome.
 */

'use strict';

const crypto  = require('node:crypto');
const express = require('express');

const { load, getPool } = require('./config');
const { syncTrench }    = require('./syncTrench');
const { syncAll }       = require('./syncAll');
const { drainOutbox }   = require('./outboxDrainer');

// ---------------------------------------------------------------------------

function timingSafeEqualHex(a, b) {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function requireBearer(req, res, next) {
  const cfg = load();
  if (!cfg.apiToken) {
    return res.status(503).json({ error: 'IDIG_SYNC_API_TOKEN not configured' });
  }
  const auth = req.get('Authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/);
  if (!m) return res.status(401).json({ error: 'missing bearer token' });
  const presented = Buffer.from(m[1]);
  const expected  = Buffer.from(cfg.apiToken);
  if (presented.length !== expected.length ||
      !crypto.timingSafeEqual(presented, expected)) {
    return res.status(401).json({ error: 'bad bearer token' });
  }
  next();
}

// ---------------------------------------------------------------------------

function createRouter() {
  const router = express.Router();

  // GET /status — cursor + last 50 log rows. Cheap; safe to call often.
  router.get('/status', requireBearer, async (req, res) => {
    try {
      const pool = getPool();
      const [state, log] = await Promise.all([
        pool.query(
          `SELECT project, trench, last_commit, last_synced_at,
                  last_status, last_error, last_survey_count
             FROM audit.idig_sync_state
            ORDER BY project, trench`
        ),
        pool.query(
          `SELECT id, project, trench, direction, started_at, finished_at,
                  from_commit, to_commit, status, error,
                  surveys_added, surveys_changed, surveys_unchanged,
                  surveys_deleted, rows_upserted
             FROM audit.idig_sync_log
            ORDER BY started_at DESC
            LIMIT 50`
        ),
      ]);
      res.json({ state: state.rows, recentLog: log.rows });
    } catch (e) {
      console.error('[idig-sync] /status failed:', e);
      res.status(500).json({ error: e.message });
    }
  });

  // GET /errors — recent per-row failures captured by errorCatcher.
  // Query params: project, trench, since (ISO ts), limit (default 200,
  // max 1000). All optional. Most recent first.
  router.get('/errors', requireBearer, async (req, res) => {
    try {
      const { project, trench, since } = req.query;
      const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);

      const where = [];
      const params = [];
      if (project) { params.push(project); where.push(`project = $${params.length}`); }
      if (trench)  { params.push(trench);  where.push(`trench  = $${params.length}`); }
      if (since)   { params.push(since);   where.push(`occurred_at >= $${params.length}`); }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      params.push(limit);

      const pool = getPool();
      const { rows } = await pool.query(
        `SELECT id, occurred_at, project, trench, target_table, spec_label,
                identifier_uuid, identifier, sqlstate, constraint_name,
                message, hint, detail
           FROM audit.idig_sync_row_error
           ${whereSql}
          ORDER BY occurred_at DESC
          LIMIT $${params.length}`,
        params
      );
      res.json({ errors: rows });
    } catch (e) {
      console.error('[idig-sync] /errors failed:', e);
      res.status(500).json({ error: e.message });
    }
  });

  // POST /drain — process pending import.idig_outbox rows. Body
  // {project?, trench?, maxRows?} all optional. Synchronous: caller
  // sees per-trench results. Auth: bearer token.
  router.post('/drain', express.json(), requireBearer, async (req, res) => {
    const { project, trench, maxRows } = req.body || {};
    const cfg = load();
    if (!cfg.idigBaseUrl || !cfg.idigUser || !cfg.idigPassword) {
      return res.status(503).json({
        error: 'IDIG_BASE_URL / IDIG_USER / IDIG_PASSWORD not all configured',
      });
    }
    try {
      const out = await drainOutbox({
        pool: getPool(),
        baseDir:      cfg.repoBase,
        idigBaseUrl:  cfg.idigBaseUrl,
        idigUser:     cfg.idigUser,
        idigPassword: cfg.idigPassword,
        project, trench,
        maxRows: typeof maxRows === 'number' ? maxRows : undefined,
      });
      res.json(out);
    } catch (e) {
      console.error('[idig-sync] /drain failed:', e);
      res.status(500).json({ error: e.message });
    }
  });

  // POST /run  body: {project?, trench?}  - both required together,
  // or both omitted to sync everything.
  router.post('/run', express.json(), requireBearer, async (req, res) => {
    const { project, trench } = req.body || {};
    if ((project && !trench) || (!project && trench)) {
      return res.status(400).json({
        error: 'project and trench must be supplied together (or both omitted)',
      });
    }
    try {
      const pool = getPool();
      if (project && trench) {
        const result = await syncTrench({
          pool, baseDir: load().repoBase, project, trench,
        });
        return res.json({ results: [{ project, trench, result }] });
      }
      const results = await syncAll({ pool });
      res.json({ results });
    } catch (e) {
      console.error('[idig-sync] /run failed:', e);
      res.status(500).json({ error: e.message });
    }
  });

  // POST /webhook — signed by idig-server. Body shape is whatever
  // idig-server decides to send; today we only need {project, trench}.
  // We use express.raw so the HMAC is computed against the exact
  // bytes idig-server signed.
  router.post(
    '/webhook',
    express.raw({ type: '*/*', limit: '64kb' }),
    async (req, res) => {
      const cfg = load();
      if (!cfg.webhookSecret) {
        console.warn('[idig-sync] webhook hit but IDIG_WEBHOOK_SECRET not set');
        return res.status(503).json({ error: 'IDIG_WEBHOOK_SECRET not configured' });
      }
      const sig = req.get('X-IDig-Signature') || '';
      const m = sig.match(/^sha256=([0-9a-f]+)$/i);
      if (!m) {
        console.warn('[idig-sync] webhook missing/invalid X-IDig-Signature header');
        return res.status(401).json({ error: 'missing signature' });
      }
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const expected = crypto.createHmac('sha256', cfg.webhookSecret)
        .update(body).digest('hex');
      if (!timingSafeEqualHex(m[1], expected)) {
        console.warn('[idig-sync] webhook signature mismatch');
        return res.status(401).json({ error: 'bad signature' });
      }

      let payload;
      try { payload = JSON.parse(body.toString('utf8') || '{}'); }
      catch { return res.status(400).json({ error: 'invalid JSON body' }); }

      console.log(`[idig-sync] webhook accepted: project=${payload.project ?? '*'} trench=${payload.trench ?? '*'} commit=${payload.commit ?? '-'}`);

      // Acknowledge immediately; do the work in the background so
      // idig-server's short HTTP timeout never trips.
      res.status(202).json({ accepted: true });

      const pool = getPool();
      const project = payload.project;
      const trench  = payload.trench;
      try {
        if (project && trench) {
          await syncTrench({ pool, baseDir: cfg.repoBase, project, trench });
        } else {
          await syncAll({ pool });
        }
      } catch (e) {
        // Already logged to audit.idig_sync_log by syncTrench.
        console.error('[idig-sync] webhook sync failed:', e.message);
      }
    }
  );

  return router;
}

/**
 * Start a setInterval-based outbox drainer. Returns a stop() function.
 * No-op (returns a stop() that does nothing) if either:
 *   - IDIG_DRAIN_INTERVAL_MS is unset / 0, or
 *   - the iDig push credentials are not configured.
 *
 * The loop guards against overlapping ticks: if a previous drain is
 * still running when the timer fires, the new tick is skipped.
 */
function startDrainLoop() {
  const cfg = load();
  const intervalMs = parseInt(process.env.IDIG_DRAIN_INTERVAL_MS || '0', 10);
  if (!intervalMs || intervalMs <= 0) {
    return () => {};
  }
  if (!cfg.idigBaseUrl || !cfg.idigUser || !cfg.idigPassword) {
    console.log('[idig-sync] drain loop disabled: IDIG_BASE_URL / IDIG_USER / IDIG_PASSWORD not configured');
    return () => {};
  }
  let running = false;
  console.log(`[idig-sync] drain loop: every ${intervalMs}ms → ${cfg.idigBaseUrl}`);
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const out = await drainOutbox({
        pool: getPool(),
        baseDir:      cfg.repoBase,
        idigBaseUrl:  cfg.idigBaseUrl,
        idigUser:     cfg.idigUser,
        idigPassword: cfg.idigPassword,
      });
      const t = out.totals;
      if (t.applied || t.errors || t.staleBase) {
        console.log(`[idig-sync] drain: applied=${t.applied} errors=${t.errors} stale-base=${t.staleBase}`);
      }
    } catch (e) {
      console.error('[idig-sync] drain loop tick failed:', e.message);
    } finally {
      running = false;
    }
  };
  const handle = setInterval(tick, intervalMs);
  if (handle.unref) handle.unref();   // don't keep the event loop alive
  return () => clearInterval(handle);
}

module.exports = { createRouter, startDrainLoop };
