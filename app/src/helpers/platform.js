import { Capacitor } from '@capacitor/core';

/**
 * The single gate for native-only code paths (BLE printing, GNSS transports,
 * WKWebView quirks). In a browser — including the deployed site opened in
 * Safari — this is false; it is true only inside the Capacitor shell, whether
 * hosted or bundled. Takes the Capacitor object as a parameter so tests can
 * inject a fake without mocking the module.
 */
export function isNativeApp(cap = Capacitor) {
  return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform() === true;
}

/** 'ios' | 'android' | null — null in a browser. */
export function nativePlatform(cap = Capacitor) {
  if (!isNativeApp(cap)) return null;
  return cap.getPlatform();
}

/**
 * Make a server-relative path ("/wiki") usable from wherever the app runs.
 *
 * In a browser, and in the hosted native shell, the page comes from the
 * deployment's https origin, so a relative path already points at the server
 * and is kept (same-origin semantics unchanged). In the *bundled* native app
 * the origin is `capacitor://localhost`, where "/wiki" would resolve into the
 * app bundle — there it becomes `https://<domain>/wiki`. Absolute URLs pass through.
 *
 * @param {string} pathOrUrl
 * @param {string} domain  bare host of the deployment (env.domainName)
 * @param {string} [origin] page origin, injectable for tests
 */
export function resolveServerUrl(pathOrUrl, domain, origin = globalThis.location?.origin) {
  if (!pathOrUrl || /^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl)) return pathOrUrl;
  if (/^https?:\/\//i.test(origin ?? '')) return pathOrUrl;
  const path = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `https://${domain}${path}`;
}
