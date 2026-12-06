/**
 * Keycloak `init()` options, as a pure function of where the bundle is running.
 *
 * Kept out of main.jsx so it can be tested: a wrong option here does not throw,
 * it leaves `@react-keycloak` un-initialized and the app on its loading spinner.
 *
 * @param {{ anonAccess: boolean, dev: boolean, native: boolean }} ctx
 * @returns {import('keycloak-js').KeycloakInitOptions}
 */
export function keycloakInitOptions({ anonAccess, dev, native }) {
  const options = {
    // Anonymous deployments only look for an existing session; others force login.
    onLoad: anonAccess ? 'check-sso' : 'login-required',
  };
  if (dev || native) {
    // The iframe session check breaks on localhost in dev, and in the native
    // shell WKWebView blocks the third-party cookies it depends on.
    options.checkLoginIframe = false;
  }
  if (native) {
    // Capacitor defines window.cordova, which makes keycloak-js auto-select its
    // Cordova adapter and crash on the missing InAppBrowser plugin. The shell
    // runs on a plain https origin, so the default redirect adapter is correct.
    options.adapter = 'default';
    // An offline token, kept in the Keychain, so the app signs in once per
    // device rather than on every launch (Phase I.2 WP7, offline/authStore.js).
    options.scope = 'offline_access';
  }
  return options;
}
