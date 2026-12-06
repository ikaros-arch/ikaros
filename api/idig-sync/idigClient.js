/**
 * idigClient.js
 *
 * Thin HTTP client for idig-server's `POST /idig/:project/:trench`
 * endpoint (the SyncTrench API). Used by the outbox drainer to push
 * field-level corrections back into iDig as ordinary sync commits.
 *
 * Wire format mirrors the Go server (see idig-server/src/api.go):
 *   Request:  { device, message, head, preferences (base64 bytes), surveys: [Survey] }
 *   Response: { status, version, preferences?, missing?, updates? }
 *   status   ∈ ok | pushed | pull | missing | forbidden
 *
 * `Survey` is a flat string→string JSON object whose keys are the
 * iDig CamelCase field names (Description, Phase, IdentifierUUID, ...).
 *
 * This module DOES NOT decide what to send — it just transports. The
 * drainer is responsible for assembling `surveys` (the full trench
 * with patches applied), reading current `preferences`, and passing
 * the previously-known `head`. `pull` and `missing` responses are
 * returned to the caller as-is so the drainer can decide whether to
 * auto-rebase or surface the failure.
 */

'use strict';

/**
 * @param {object} opts
 * @param {string} opts.baseUrl   - e.g. 'https://idig.example.org' (no trailing slash required)
 * @param {string} opts.user      - basic-auth username (must have write on the trench)
 * @param {string} opts.password
 * @param {string} opts.project
 * @param {string} opts.trench
 * @param {string} opts.head      - last-known head SHA (empty string for first push)
 * @param {string} opts.device    - device label, shows up in commit author
 * @param {string} opts.message   - commit message (may be empty)
 * @param {Array<Record<string,string>>} opts.surveys  - full trench
 * @param {Buffer|Uint8Array|string} [opts.preferences] - raw Preferences.json bytes
 * @param {number} [opts.timeoutMs=30000]
 * @returns {Promise<{status:string, version:string, preferences?:Buffer, missing?:string[], updates?:Array}>}
 */
async function syncTrench(opts) {
  const {
    baseUrl, user, password, project, trench,
    head = '', device = 'ikaros-bridge', message = '',
    surveys, preferences, timeoutMs = 30000,
  } = opts;

  if (!baseUrl)  throw new Error('idigClient: baseUrl is required');
  if (!user)     throw new Error('idigClient: user is required');
  if (!password) throw new Error('idigClient: password is required');
  if (!project || !trench) throw new Error('idigClient: project and trench are required');
  if (!Array.isArray(surveys)) throw new Error('idigClient: surveys must be an array');

  // Go's []byte JSON-encodes as base64. Match that exactly.
  let prefsField = null;
  if (preferences != null) {
    const buf = Buffer.isBuffer(preferences)
      ? preferences
      : Buffer.from(preferences);
    prefsField = buf.toString('base64');
  }

  const body = JSON.stringify({
    device,
    message,
    head,
    preferences: prefsField,   // null is fine on the Go side
    surveys,
  });

  const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  const url  = `${baseUrl.replace(/\/+$/, '')}/idig/${encodeURIComponent(project)}/${encodeURIComponent(trench)}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': auth,
        'Content-Type':  'application/json',
        'Accept':        'application/json',
      },
      body,
      signal: ctrl.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error(`idigClient: request to ${url} timed out after ${timeoutMs}ms`);
    }
    throw new Error(`idigClient: request to ${url} failed: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`idigClient: HTTP ${resp.status} from ${url}: ${text.slice(0, 500)}`);
  }

  let parsed;
  try { parsed = JSON.parse(text); }
  catch (e) {
    throw new Error(`idigClient: non-JSON response from ${url}: ${text.slice(0, 200)}`);
  }

  // Decode preferences bytes back to a Buffer for the caller.
  if (parsed.preferences) {
    parsed.preferences = Buffer.from(parsed.preferences, 'base64');
  }
  return parsed;
}

module.exports = { syncTrench };
