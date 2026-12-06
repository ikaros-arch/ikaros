import { describe, it, expect, vi } from 'vitest';
import { createOfflineKeycloak } from '../../src/offline/offlineKeycloak';

const SESSION = { email: 'a@b.c', username: 'abc', roleClient: 'ikaros', role: 'editor' };

describe('createOfflineKeycloak', () => {
  it('presents the identity App.jsx reads: authenticated, email, username and the DB role', () => {
    const kc = createOfflineKeycloak(SESSION);
    expect(kc.authenticated).toBe(true);
    expect(kc.tokenParsed.email).toBe('a@b.c');
    expect(kc.tokenParsed.preferred_username).toBe('abc');
    expect(kc.resourceAccess.ikaros.roles[0]).toBe('editor');
  });

  it('carries no token at all', () => {
    const kc = createOfflineKeycloak(SESSION);
    expect([kc.token, kc.idToken, kc.refreshToken]).toEqual([undefined, undefined, undefined]);
  });

  it('is marked as an offline session, so App never saves it as a fresh sign-in', () => {
    expect(createOfflineKeycloak(SESSION).offlineSession).toBe(true);
  });

  it('falls back to the email when no username was remembered', () => {
    expect(createOfflineKeycloak({ ...SESSION, username: null }).tokenParsed.preferred_username).toBe('a@b.c');
  });

  it('init() reports ready through the provider\'s onReady hook — that is what ends the loading spinner', async () => {
    const kc = createOfflineKeycloak(SESSION);
    kc.onReady = vi.fn();
    await expect(kc.init({})).resolves.toBe(true);
    expect(kc.onReady).toHaveBeenCalledWith(true);
  });

  it('updateToken() reports "still valid", so the refresh timer neither throws nor logs failures', async () => {
    await expect(createOfflineKeycloak(SESSION).updateToken(70)).resolves.toBe(false);
  });

  it('login() and logout() hand off to the app (reload / forget) instead of contacting Keycloak', async () => {
    const onSignIn = vi.fn();
    const onSignOut = vi.fn();
    const kc = createOfflineKeycloak(SESSION, { onSignIn, onSignOut });
    await kc.login();
    await kc.logout();
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
