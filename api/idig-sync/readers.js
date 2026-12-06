/**
 * readers.js
 *
 * Transport-agnostic reader factory. Both `gitReader.js` (read bare
 * git repos directly off disk) and `httpReader.js` (talk to
 * idig-server over HTTP) expose the same async interface:
 *
 *   headCommit({baseDir, project, trench})         -> string|null
 *   listSurveys({baseDir, project, trench, commit}) -> [{uuid, blobSha, path}]
 *   readSurvey({baseDir, project, trench, blobSha}) -> survey object
 *   readPreferences({baseDir, project, trench, commit}) -> Buffer|null
 *   classifySurveys(current, previousState)         -> {added, changed, unchanged, deleted}
 *
 * Pick which backend at process start via the `IDIG_TRANSPORT` env
 * var:
 *   - `git`  (default) — direct filesystem, requires IDIG_SERVER_DIR
 *   - `http`           — idig-server HTTP API, requires IDIG_BASE_URL,
 *                        IDIG_USER, IDIG_PASSWORD
 *
 * Anything else throws on first use.
 */

'use strict';

let cached = null;

function getReader() {
  if (cached) return cached;
  const transport = (process.env.IDIG_TRANSPORT || 'git').toLowerCase();
  if (transport === 'git') {
    cached = require('./gitReader');
  } else if (transport === 'http') {
    cached = require('./httpReader');
  } else {
    throw new Error(
      `IDIG_TRANSPORT='${transport}' is not supported. Use 'git' or 'http'.`
    );
  }
  return cached;
}

// For tests.
function _reset() { cached = null; }

module.exports = { getReader, _reset };
