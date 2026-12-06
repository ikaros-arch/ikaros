/**
 * Is this a "no route to the server" failure, as opposed to the server
 * answering with an error? Only the former may flip the app offline or be
 * answered from the cache: a 401 after a long offline spell (expired
 * Keycloak token) or a 400/404 means the server is reachable, and serving
 * cached rows for it would hide a real error behind stale data.
 *
 * axios sets `error.response` only when the server replied; a dropped
 * connection, DNS failure or timeout leaves it unset.
 */
export function isConnectivityError(error) {
  if (!error || error.response) return false;
  return error.code !== 'ERR_CANCELED';
}
