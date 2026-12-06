/**
 * A stand-in for the Keycloak object when the app resumes offline (see
 * `helpers/bootMode.js`). `keycloak.init()` can't run offline: it calls
 * `login()`, a navigation to the Keycloak URL that dies on a dead network
 * and leaves the page on its loading spinner. So `ReactKeycloakProvider` is
 * handed this instead, carrying only what the app reads off the real object:
 * `authenticated`, `tokenParsed.{email,preferred_username}` (the actor
 * lookup and the top bar) and `resourceAccess` (the role). There is no token
 * — an offline session is read-only and every request is served from the
 * cache (`offline/connectivity.js` pins that), so nothing needs one.
 *
 * Signing in again means a reload, which re-runs the boot decision; online
 * that starts the real Keycloak.
 */
export function createOfflineKeycloak(session, { onSignIn = () => {}, onSignOut = () => {} } = {}) {
  const resourceAccess = { [session.roleClient]: { roles: [session.role] } };
  const kc = {
    offlineSession: true,
    authenticated: true,
    token: undefined,
    idToken: undefined,
    refreshToken: undefined,
    tokenParsed: {
      email: session.email,
      preferred_username: session.username ?? session.email,
      resource_access: resourceAccess,
    },
    resourceAccess,
    realmAccess: undefined,
    // ReactKeycloakProvider attaches `onReady` and then calls init(); `initialized` hangs on it.
    init: async () => {
      kc.onReady?.(true);
      return true;
    },
    // Nothing to refresh; "still valid" keeps App's once-a-minute refresh timer quiet.
    updateToken: async () => false,
    login: async () => onSignIn(),
    logout: async () => onSignOut(),
  };
  return kc;
}
