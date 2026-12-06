// CORS allow-list from the environment (#117).
//
// CORS_ALLOWED_ORIGINS is a comma-separated list of exact origins
// (scheme + host [+ port], e.g. "https://example.org,http://10.0.0.5:3000").
// The web app reaches this service through its own origin's reverse proxy and
// needs no CORS; the list is only for other origins that call it directly.
// Empty or unset allows no cross-origin requests. There is no wildcard.
//
// This file is byte-identical between api/ and mediaserver/ (the services are
// built separately, so each carries its own copy); tests/corsOrigins.test.js
// fails if the copies drift.

'use strict';

/** Parse a comma-separated CORS_ALLOWED_ORIGINS value into exact origins. */
function parseOrigins(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** A `cors` options delegate that reflects the Origin only if it is listed. */
function corsDelegateFor(origins) {
  const allowed = new Set(origins);
  return (req, callback) => {
    callback(null, { origin: allowed.has(req.header('Origin')) });
  };
}

module.exports = { parseOrigins, corsDelegateFor };
