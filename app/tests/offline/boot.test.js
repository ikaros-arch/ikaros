import { describe, it, expect, vi } from 'vitest';
import { resolveBoot, checkReachable, whenStoreHydrated } from '../../src/offline/boot';

const SESSION = { email: 'a@b.c', username: 'abc', roleClient: 'ikaros', role: 'editor' };
const storageWith = (session) => ({ getItem: () => (session ? JSON.stringify({ v: 1, ...session }) : null) });

describe('checkReachable', () => {
  it('believes the OS when it says there is no network, without waiting on a probe', async () => {
    const probe = vi.fn();
    const networkPlugin = { getStatus: async () => ({ connected: false }) };
    expect(await checkReachable({ networkPlugin, probe, apiEndpoint: 'x' })).toBe(false);
    expect(probe).not.toHaveBeenCalled();
  });

  it('does not believe "connected" alone (a hotspot with no route says so too) — the probe decides', async () => {
    const networkPlugin = { getStatus: async () => ({ connected: true }) };
    expect(await checkReachable({ networkPlugin, probe: async () => false, apiEndpoint: 'x' })).toBe(false);
    expect(await checkReachable({ networkPlugin, probe: async () => true, apiEndpoint: 'x' })).toBe(true);
  });

  it('a failing plugin does not decide reachability — the probe does', async () => {
    const networkPlugin = { getStatus: async () => { throw new Error('plugin'); } };
    expect(await checkReachable({ networkPlugin, probe: async () => true, apiEndpoint: 'x' })).toBe(true);
  });
});

describe('resolveBoot', () => {
  const base = { native: true, apiEndpoint: 'x', storage: storageWith(SESSION) };

  it('the browser never probes or reads anything — it just starts', async () => {
    const reachable = vi.fn();
    expect(await resolveBoot({ ...base, native: false, reachable })).toEqual({ mode: 'online', session: null });
    expect(reachable).not.toHaveBeenCalled();
  });

  it('a reachable server starts normally and never touches the offline store', async () => {
    const hasSnapshot = vi.fn();
    const result = await resolveBoot({ ...base, reachable: async () => true, hasSnapshot });
    expect(result.mode).toBe('online');
    expect(hasSnapshot).not.toHaveBeenCalled();
  });

  it('unreachable + snapshot + remembered session resumes offline as that session', async () => {
    const result = await resolveBoot({ ...base, reachable: async () => false, hasSnapshot: async () => true });
    expect(result.mode).toBe('offline-session');
    expect(result.session).toMatchObject({ email: 'a@b.c', role: 'editor' });
  });

  it('unreachable without a snapshot, or with nobody remembered, is unavailable', async () => {
    expect((await resolveBoot({ ...base, reachable: async () => false, hasSnapshot: async () => false })).mode).toBe('offline-unavailable');
    expect((await resolveBoot({ ...base, storage: storageWith(null), reachable: async () => false, hasSnapshot: async () => true })).mode).toBe('offline-unavailable');
  });
});

describe('whenStoreHydrated', () => {
  it('resolves at once when already hydrated, or when the store is not persisted', async () => {
    await whenStoreHydrated({ persist: { hasHydrated: () => true } });
    await whenStoreHydrated({});
  });

  it('waits for hydration to finish, then unsubscribes', async () => {
    let finish;
    const unsubscribe = vi.fn();
    const store = { persist: { hasHydrated: () => false, onFinishHydration: (fn) => { finish = fn; return unsubscribe; } } };
    let resolved = false;
    const p = whenStoreHydrated(store).then(() => { resolved = true; });
    await Promise.resolve();
    expect(resolved).toBe(false);
    finish();
    await p;
    expect(resolved).toBe(true);
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('gives up after the timeout rather than hanging the launch', async () => {
    const store = { persist: { hasHydrated: () => false, onFinishHydration: () => () => {} } };
    await whenStoreHydrated(store, { timeoutMs: 20 });
  });
});
