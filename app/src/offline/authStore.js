/**
 * Sign in once per device (Phase I.2, WP7; decided 2026-10-11).
 *
 * The native app asks Keycloak for an *offline token* (scope
 * `offline_access`, see helpers/keycloakInit.js): a refresh token tied to an
 * offline session rather than the browser's SSO cookie, so it survives app
 * restarts and long spells without a connection. The tokens are kept in the
 * iOS Keychain (KeychainPlugin.swift), and the next launch starts Keycloak
 * with them: keycloak-js refreshes at once and is signed in without showing
 * the login page — or, if the token has expired (Keycloak's offline idle
 * limit, 30 days unused by default) or was revoked, falls back to the login
 * page as before.
 *
 * Why it matters beyond convenience: after an offline cold start, a reload
 * once the network is back now signs in silently, so the outbox goes out
 * without anyone typing a password in the field.
 *
 * Protection is the iPad's passcode ("iPad passcode only", 2026-10-11): the
 * Keychain item is this-device-only and readable after first unlock. Signing
 * out revokes the token at Keycloak and forgets it here, so a shared iPad
 * hands over cleanly.
 *
 * The Keychain is injected (`keychain`) so this is testable without a device.
 */
import { registerPlugin } from '@capacitor/core';

const Keychain = registerPlugin('Keychain');
const KEY = 'keycloak-tokens';

/** @returns {Promise<{token: string, refreshToken: string, idToken?: string}|null>} */
export async function loadStoredTokens(keychain = Keychain) {
  try {
    const { value } = await keychain.get({ key: KEY });
    if (!value) return null;
    const t = JSON.parse(value);
    return t?.token && t?.refreshToken ? { token: t.token, refreshToken: t.refreshToken, idToken: t.idToken } : null;
  } catch {
    return null; // unreadable or corrupt: sign in as if there were none
  }
}

/** Keep the current tokens. Called on every sign-in and refresh (main.jsx `onTokens`). */
export async function storeTokens({ token, refreshToken, idToken }, keychain = Keychain) {
  if (!token || !refreshToken) return;
  try {
    await keychain.set({ key: KEY, value: JSON.stringify({ token, refreshToken, idToken, savedAt: new Date().toISOString() }) });
  } catch (error) {
    // Not fatal: this launch is signed in; the next one shows the login page.
    // eslint-disable-next-line no-console
    console.warn('could not keep the sign-in:', error?.message ?? error);
  }
}

export async function clearStoredTokens(keychain = Keychain) {
  try { await keychain.remove({ key: KEY }); } catch { /* nothing kept */ }
}

/**
 * End the offline session at Keycloak, so the token is worthless even if a
 * copy survived somewhere. Best effort: offline it cannot reach the server,
 * and the token then lapses at the offline idle limit instead.
 */
export async function revokeRefreshToken({ refreshToken, authServerUrl, realm, clientId, fetchImpl = fetch }) {
  if (!refreshToken) return false;
  const base = String(authServerUrl).replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/realms/${realm}/protocol/openid-connect/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, token: refreshToken, token_type_hint: 'refresh_token' }).toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Sign out for good on this device: revoke and forget the stored sign-in,
 * forget who the offline resume would be (`clearLocalIdentity`), then
 * Keycloak's own logout. Every sign-out button goes through this.
 */
export async function signOut(keycloak, { native, clearLocalIdentity = () => {}, keychain = Keychain, fetchImpl } = {}) {
  if (native) {
    const stored = await loadStoredTokens(keychain);
    await revokeRefreshToken({
      refreshToken: keycloak?.refreshToken ?? stored?.refreshToken,
      authServerUrl: keycloak?.authServerUrl,
      realm: keycloak?.realm,
      clientId: keycloak?.clientId,
      ...(fetchImpl ? { fetchImpl } : {}),
    });
    await clearStoredTokens(keychain);
  }
  clearLocalIdentity();
  return keycloak?.logout();
}
