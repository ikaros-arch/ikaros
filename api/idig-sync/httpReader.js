/**
 * httpReader.js
 *
 * HTTP-backed alternative to gitReader.js. Same public surface, so
 * syncTrench.js / outboxDrainer.js are agnostic to the transport.
 *
 * Talks to idig-server's `GET /idig/:project/:trench[?version=X]`,
 * which returns the full survey set + preferences at the requested
 * version (default HEAD) shaped as:
 *
 *   { status: "pull",
 *     version: "<sha>",
 *     updates: [{ id, old, new }],   // old = {} for a fresh pull
 *     preferences: "<base64>" }
 *
 * `headCommit` is served by a *separate* lightweight call to
 * `GET /idig/:project/:trench/versions` (returns the git log, newest
 * first). This lets `syncTrench` skip the full-trench body fetch
 * entirely when its persisted cursor already matches the server's
 * head — the common case during steady-state polling.
 *
 * Once `listSurveys` / `readSurvey` / `readPreferences` actually need
 * survey bodies, we do one full fetch and cache the parsed result
 * per-trench.
 *
 * The cache is process-local and intentionally tiny (one entry per
 * trench, evicted on the next fetch). It's not a correctness
 * mechanism — it just collapses the four lookups syncTrench makes
 * into a single network round trip.
 *
 * Auth: HTTP Basic with IDIG_USER / IDIG_PASSWORD. The configured
 * user must have read access to every trench the bridge syncs.
 *
 * Synthetic blob SHA: gitReader keys "is this survey unchanged?" off
 * the git blob OID. Over HTTP we don't have one, so we compute SHA1
 * of the canonical JSON serialisation of the survey object. This is
 * stable across pulls (provided idig-server emits identical bytes,
 * which it does — Survey is map[string]string round-tripped through
 * encoding/json) and is only ever compared to itself, so collisions
 * with git OIDs are irrelevant.
 */

'use strict';

const crypto = require('node:crypto');
const { load } = require('./config');
const { classifySurveys } = require('./gitReader');

// One entry per (project, trench). Map key: `${project}\u0000${trench}`.
// Value shape:
//   { commit, blobShaByUuid: Map<uuid, sha>, surveyByBlobSha: Map<sha, surveyObj>, preferences: Buffer|null }
const cache = new Map();

function ckey(project, trench) {
  return `${project}\u0000${trench}`;
}

/**
 * Stable canonical serialisation of a flat string→string survey
 * object. Keys are sorted alphabetically before stringification so
 * the resulting bytes (and therefore the SHA1) are deterministic.
 */
function stableStringify(obj) {
  const keys = Object.keys(obj).sort();
  const out = {};
  for (const k of keys) out[k] = obj[k];
  return JSON.stringify(out);
}

function syntheticBlobSha(surveyObj) {
  return crypto
    .createHash('sha1')
    .update(stableStringify(surveyObj))
    .digest('hex');
}

/**
 * Shared HTTP helper: GET <baseUrl>/<path> with Basic auth + timeout.
 * Returns parsed JSON, or null on 404. Throws on other errors.
 */
async function _getJson(path, { timeoutMs } = {}) {
  const cfg = load();
  if (!cfg.idigBaseUrl) {
    throw new Error('httpReader: IDIG_BASE_URL is not configured');
  }
  if (!cfg.idigUser || !cfg.idigPassword) {
    throw new Error('httpReader: IDIG_USER / IDIG_PASSWORD are required');
  }
  const effectiveTimeout = timeoutMs
    || parseInt(process.env.IDIG_HTTP_TIMEOUT_MS || '120000', 10);

  const auth = 'Basic ' + Buffer.from(
    `${cfg.idigUser}:${cfg.idigPassword}`
  ).toString('base64');

  const base = cfg.idigBaseUrl.replace(/\/+$/, '');
  const url = `${base}${path}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), effectiveTimeout);

  let resp;
  try {
    resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: auth, Accept: 'application/json' },
      signal: ctrl.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error(`httpReader: GET ${url} timed out after ${effectiveTimeout}ms`);
    }
    throw new Error(`httpReader: GET ${url} failed: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (resp.status === 404) return null;
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`httpReader: HTTP ${resp.status} from ${url}: ${text.slice(0, 300)}`);
  }
  return resp.json();
}

/**
 * Cheap HEAD-only check. Returns the current head commit sha for the
 * trench, or null if the trench doesn't exist / has no commits. Hits
 * `/idig/:project/:trench/versions`, which returns the git log
 * newest-first as `[{version, date}, ...]`.
 */
async function fetchHead({ project, trench }) {
  const path = `/idig/${encodeURIComponent(project)}/${encodeURIComponent(trench)}/versions`;
  const data = await _getJson(path);
  if (!data || !Array.isArray(data) || data.length === 0) return null;
  return data[0].version || data[0].Version || null;
}

/**
 * Fetch the trench from idig-server and rebuild the cache entry.
 * Returns null on 404 (no such trench / empty repo).
 */
async function fetchTrench({ project, trench, commit }) {
  let path = `/idig/${encodeURIComponent(project)}/${encodeURIComponent(trench)}`;
  if (commit) path += `?version=${encodeURIComponent(commit)}`;
  const data = await _getJson(path);
  if (!data) return null;

  const blobShaByUuid   = new Map();
  const surveyByBlobSha = new Map();

  for (const patch of (data.updates || [])) {
    const id = patch.id;
    // For a fresh pull every patch is {old: {}, new: <survey>}. Be
    // defensive: prefer .new, fall back to .old if (somehow) only that
    // exists. Skip empty entries.
    const sv = (patch.new && Object.keys(patch.new).length) ? patch.new
             : (patch.old && Object.keys(patch.old).length) ? patch.old
             : null;
    if (!id || !sv) continue;
    const sha = syntheticBlobSha(sv);
    blobShaByUuid.set(id, sha);
    surveyByBlobSha.set(sha, sv);
  }

  const preferences = data.preferences
    ? Buffer.from(data.preferences, 'base64')
    : null;

  return {
    commit: data.version || null,
    blobShaByUuid,
    surveyByBlobSha,
    preferences,
  };
}

/**
 * Ensure the cache has a fresh entry for (project, trench). If
 * `commit` is supplied, refetch when the cached version doesn't
 * match. Returns the cache entry or null if the trench doesn't exist.
 */
async function ensure({ project, trench, commit, force }) {
  const k = ckey(project, trench);
  const have = cache.get(k);
  if (!force && have && (!commit || have.commit === commit)) return have;
  const fresh = await fetchTrench({ project, trench, commit });
  if (!fresh) {
    cache.delete(k);
    return null;
  }
  cache.set(k, fresh);
  return fresh;
}

// ---------------------------------------------------------------------------
// Public interface (must mirror gitReader.js exactly)
// ---------------------------------------------------------------------------

async function headCommit({ baseDir, project, trench }) {
  // baseDir intentionally ignored.
  void baseDir;
  // Always hit /versions: the cached entry may be stale (idig-server
  // could have advanced HEAD since our last full fetch). /versions is
  // a tiny JSON list, so this is cheap.
  return fetchHead({ project, trench });
}

async function listSurveys({ baseDir, project, trench, commit }) {
  void baseDir;
  const e = await ensure({ project, trench, commit });
  if (!e) return [];
  const out = [];
  for (const [uuid, blobSha] of e.blobShaByUuid) {
    out.push({ uuid, blobSha, path: `surveys/${uuid}.survey` });
  }
  return out;
}

async function readSurvey({ baseDir, project, trench, blobSha }) {
  void baseDir;
  // Try the trench's own cached entry first.
  const k = ckey(project, trench);
  const own = cache.get(k);
  if (own && own.surveyByBlobSha.has(blobSha)) {
    return own.surveyByBlobSha.get(blobSha);
  }
  // Fall back to scanning all cached trenches (cheap; cache is small).
  for (const e of cache.values()) {
    if (e.surveyByBlobSha.has(blobSha)) return e.surveyByBlobSha.get(blobSha);
  }
  throw new Error(
    `httpReader: blobSha ${blobSha} is not cached. ` +
    `Call listSurveys() before readSurvey().`
  );
}

async function readPreferences({ baseDir, project, trench, commit }) {
  void baseDir;
  const e = await ensure({ project, trench, commit });
  return e ? e.preferences : null;
}

// For tests / explicit cache control.
function _resetCache() { cache.clear(); }

module.exports = {
  headCommit,
  listSurveys,
  readSurvey,
  readPreferences,
  classifySurveys,   // re-export gitReader's pure helper
  _resetCache,
  _internal: { stableStringify, syntheticBlobSha, fetchHead, fetchTrench },
};
