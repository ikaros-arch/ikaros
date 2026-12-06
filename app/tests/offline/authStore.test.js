/**
 * Phase I.2, WP7: sign in once per device. The tokens kept in the Keychain,
 * and a sign-out that really signs out — on a shared field iPad, the next
 * person must not resume or sync as the last one.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  loadStoredTokens, storeTokens, clearStoredTokens, revokeRefreshToken, signOut,
} from '../../src/offline/authStore';

/** The Keychain plugin's shape, in memory. */
function fakeKeychain() {
  const items = new Map();
  return {
    items,
    get: vi.fn(async ({ key }) => ({ value: items.get(key) ?? null })),
    set: vi.fn(async ({ key, value }) => { items.set(key, value); }),
    remove: vi.fn(async ({ key }) => { items.delete(key); }),
  };
}

const tokens = { token: 'acc', refreshToken: 'off', idToken: 'id' };

describe('kept tokens', () => {
  it('round-trips what keycloak-js needs to start signed in', async () => {
    const kc = fakeKeychain();
    expect(await loadStoredTokens(kc)).toBeNull();
    await storeTokens(tokens, kc);
    expect(await loadStoredTokens(kc)).toEqual(tokens);
    await clearStoredTokens(kc);
    expect(await loadStoredTokens(kc)).toBeNull();
  });

  it('keeps nothing without a refresh token (it could not sign in later)', async () => {
    const kc = fakeKeychain();
    await storeTokens({ token: 'acc' }, kc);
    expect(kc.set).not.toHaveBeenCalled();
  });

  // A broken item must mean "sign in as usual", never a crash at launch.
  it('treats an unreadable or corrupt item as none', async () => {
    const kc = fakeKeychain();
    kc.items.set('keycloak-tokens', '{not json');
    expect(await loadStoredTokens(kc)).toBeNull();
    kc.get.mockRejectedValueOnce(new Error('Keychain read failed (-25300)'));
    expect(await loadStoredTokens(kc)).toBeNull();
  });

  it('a failed write does not throw (this launch is signed in anyway)', async () => {
    const kc = fakeKeychain();
    kc.set.mockRejectedValueOnce(new Error('-34018'));
    await expect(storeTokens(tokens, kc)).resolves.toBeUndefined();
  });
});

describe('revokeRefreshToken', () => {
  it("posts to the realm's revocation endpoint as the public client", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    const ok = await revokeRefreshToken({
      refreshToken: 'off', authServerUrl: 'https://auth.example.org/auth/', realm: 'ikaros', clientId: 'ikaros', fetchImpl,
    });
    expect(ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://auth.example.org/auth/realms/ikaros/protocol/openid-connect/revoke');
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
      client_id: 'ikaros', token: 'off', token_type_hint: 'refresh_token',
    });
  });

  it('offline it just reports failure', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('Load failed'); });
    expect(await revokeRefreshToken({ refreshToken: 'off', authServerUrl: 'x', realm: 'r', clientId: 'c', fetchImpl })).toBe(false);
  });
});

describe('signOut', () => {
  const keycloak = () => ({
    refreshToken: 'off', authServerUrl: 'https://kc/auth', realm: 'ikaros', clientId: 'ikaros', logout: vi.fn(async () => {}),
  });

  it('native: revokes, forgets the token and the offline identity, then logs out', async () => {
    const kc = fakeKeychain();
    await storeTokens(tokens, kc);
    const k = keycloak();
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    const clearLocalIdentity = vi.fn();

    await signOut(k, { native: true, clearLocalIdentity, keychain: kc, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await loadStoredTokens(kc)).toBeNull();
    expect(clearLocalIdentity).toHaveBeenCalled();
    expect(k.logout).toHaveBeenCalled();
  });

  // Offline the revocation cannot happen; forgetting it locally still must.
  it('native, offline: still forgets everything and logs out', async () => {
    const kc = fakeKeychain();
    await storeTokens(tokens, kc);
    const k = keycloak();
    await signOut(k, { native: true, keychain: kc, fetchImpl: async () => { throw new TypeError('offline'); } });
    expect(await loadStoredTokens(kc)).toBeNull();
    expect(k.logout).toHaveBeenCalled();
  });

  it('browser: no Keychain, no revocation, just the logout', async () => {
    const kc = fakeKeychain();
    const fetchImpl = vi.fn();
    const k = keycloak();
    await signOut(k, { native: false, keychain: kc, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(kc.remove).not.toHaveBeenCalled();
    expect(k.logout).toHaveBeenCalled();
  });
});
