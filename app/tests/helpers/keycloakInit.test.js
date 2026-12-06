/**
 * These options decide whether keycloak-js can initialise at all. A wrong
 * combination does not throw — @react-keycloak swallows the error and the app
 * sits on its loading spinner — so each real failure mode gets a test.
 */
import { describe, it, expect } from 'vitest';
import { keycloakInitOptions } from '../../src/helpers/keycloakInit';

const browserProd = { anonAccess: false, dev: false, native: false };
const browserDev = { anonAccess: false, dev: true, native: false };
const nativeShell = { anonAccess: false, dev: false, native: true };

describe('keycloakInitOptions', () => {
  it('forces login unless anonymous access is enabled', () => {
    expect(keycloakInitOptions(browserProd).onLoad).toBe('login-required');
    expect(keycloakInitOptions({ ...browserProd, anonAccess: true }).onLoad).toBe('check-sso');
  });

  it('leaves the browser on keycloak-js defaults (iframe check on, adapter auto-detected)', () => {
    const options = keycloakInitOptions(browserProd);
    expect(options).not.toHaveProperty('checkLoginIframe');
    expect(options).not.toHaveProperty('adapter');
  });

  it('turns the iframe session check off in dev, where it breaks on localhost', () => {
    expect(keycloakInitOptions(browserDev).checkLoginIframe).toBe(false);
    expect(keycloakInitOptions(browserDev)).not.toHaveProperty('adapter');
  });

  // Capacitor defines window.cordova, so keycloak-js would otherwise pick its
  // Cordova adapter and crash on the missing InAppBrowser plugin (seen 2026-09-29).
  it('pins the default adapter inside the Capacitor shell', () => {
    expect(keycloakInitOptions(nativeShell).adapter).toBe('default');
  });

  // WKWebView blocks the third-party cookies the iframe check depends on.
  it('turns the iframe session check off inside the Capacitor shell, even in a prod build', () => {
    expect(keycloakInitOptions(nativeShell).checkLoginIframe).toBe(false);
  });

  // Phase I.2 WP7: an offline token, kept in the Keychain — sign in once per device.
  it('asks for an offline token in the native app, not in the browser', () => {
    expect(keycloakInitOptions(nativeShell).scope).toBe('offline_access');
    expect(keycloakInitOptions(browserProd).scope).toBeUndefined();
    expect(keycloakInitOptions(browserDev).scope).toBeUndefined();
  });
});
