import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isOffline, subscribeConnectivity, initConnectivity, pinOffline, isNetworkBack, probeServer,
  reportRequestFailure, reportRequestSuccess, resetConnectivityForTests, createReconnectRefresh,
} from '../../src/offline/connectivity';

/** Captures the registered networkStatusChange callback so tests can fire it directly. */
function makeFakeNetworkPlugin() {
  let cb = null;
  return {
    addListener: vi.fn((event, listener) => { cb = listener; return Promise.resolve({ remove: vi.fn() }); }),
    fire: (status) => cb(status),
  };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  resetConnectivityForTests();
});

describe('isOffline / subscribeConnectivity', () => {
  it('defaults to online (false)', () => {
    expect(isOffline()).toBe(false);
  });

  it('notifies subscribers only on an actual state change', () => {
    const fn = vi.fn();
    const unsubscribe = subscribeConnectivity(fn);
    reportRequestFailure(() => true); // native
    reportRequestFailure(() => true); // already offline -> no second call
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(true);
    unsubscribe();
    reportRequestSuccess(() => true);
    expect(fn).toHaveBeenCalledTimes(1); // unsubscribed, not notified
  });
});

describe('initConnectivity', () => {
  it('is a no-op in the browser (not native)', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(true);
    initConnectivity({ networkPlugin, probe, isNative: () => false });
    await flushMicrotasks();
    expect(networkPlugin.addListener).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it('runs an initial probe on native startup and stays online when reachable', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(true);
    initConnectivity({ networkPlugin, probe, getApiEndpoint: () => 'https://x', isNative: () => true });
    await flushMicrotasks();
    expect(probe).toHaveBeenCalledWith('https://x');
    expect(isOffline()).toBe(false);
  });

  it('flips offline when the initial probe fails, and schedules a re-probe', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(false);
    const scheduleReprobe = vi.fn(() => 'timer-id');
    initConnectivity({ networkPlugin, probe, scheduleReprobe, isNative: () => true });
    await flushMicrotasks();
    expect(isOffline()).toBe(true);
    expect(scheduleReprobe).toHaveBeenCalledWith(expect.any(Function), 30000);
  });

  it('a disconnected networkStatusChange event flips offline immediately, without waiting for the probe', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(true); // would say "reachable" if awaited
    initConnectivity({ networkPlugin, probe, isNative: () => true });
    await flushMicrotasks();
    expect(isOffline()).toBe(false); // initial probe succeeded

    networkPlugin.fire({ connected: false });
    expect(isOffline()).toBe(true); // synchronous, no await needed
  });

  it('a reconnect event re-probes and clears offline once reachable', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(false);
    initConnectivity({ networkPlugin, probe, isNative: () => true });
    await flushMicrotasks();
    expect(isOffline()).toBe(true);

    probe.mockResolvedValue(true);
    networkPlugin.fire({ connected: true });
    await flushMicrotasks();
    expect(isOffline()).toBe(false);
  });

  it('is idempotent: a second call does not register a second listener', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(true);
    initConnectivity({ networkPlugin, probe, isNative: () => true });
    initConnectivity({ networkPlugin, probe, isNative: () => true });
    await flushMicrotasks();
    expect(networkPlugin.addListener).toHaveBeenCalledTimes(1);
  });
});

describe('reportRequestFailure / reportRequestSuccess', () => {
  it('are no-ops outside the native app', () => {
    reportRequestFailure(() => false);
    expect(isOffline()).toBe(false);
  });

  it('flip state immediately, reusing whatever probe/scheduler initConnectivity was wired with rather than the real network', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(true);
    const scheduleReprobe = vi.fn(() => 'timer-id');
    initConnectivity({ networkPlugin, probe, scheduleReprobe, isNative: () => true });
    await flushMicrotasks();
    expect(isOffline()).toBe(false);

    reportRequestFailure(() => true);
    expect(isOffline()).toBe(true); // synchronous flip, doesn't wait for the probe
    await flushMicrotasks();
    expect(probe).toHaveBeenCalledTimes(2); // initial startup probe + the one reportRequestFailure triggers
    expect(isOffline()).toBe(false); // that probe resolved reachable, so it flipped back
    expect(scheduleReprobe).not.toHaveBeenCalled();

    reportRequestSuccess(() => false); // not native -> ignored
    reportRequestFailure(() => true);
    expect(isOffline()).toBe(true);
  });
});

describe('createReconnectRefresh', () => {
  const fakeKeycloak = (over = {}) => ({ authenticated: true, updateToken: vi.fn().mockResolvedValue(true), ...over });

  it('refreshes the token when connectivity returns', () => {
    const kc = fakeKeycloak();
    createReconnectRefresh(kc)(false);
    expect(kc.updateToken).toHaveBeenCalledWith(70);
  });

  it('does nothing when going offline, or when not logged in', () => {
    const kc = fakeKeycloak();
    createReconnectRefresh(kc)(true);
    const anon = fakeKeycloak({ authenticated: false });
    createReconnectRefresh(anon)(false);
    expect(kc.updateToken).not.toHaveBeenCalled();
    expect(anon.updateToken).not.toHaveBeenCalled();
  });

  it('a failed refresh is logged, not thrown (keycloak-js handles an expired SSO session itself)', async () => {
    const kc = fakeKeycloak({ updateToken: vi.fn().mockRejectedValue(new Error('refresh failed')) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => createReconnectRefresh(kc)(false)).not.toThrow();
    await flushMicrotasks();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('probeServer', () => {
  it('is reachable on any reply, and asks for a no-cors, uncached GET (cross-origin from capacitor://localhost)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ type: 'opaque' });
    expect(await probeServer('https://api.example/', { fetchImpl })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.example/', expect.objectContaining({ method: 'GET', mode: 'no-cors', cache: 'no-store' }));
  });

  it('is unreachable when the fetch itself fails (no route)', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Load failed'));
    expect(await probeServer('https://api.example/', { fetchImpl })).toBe(false);
  });

  it('gives up after the timeout instead of hanging on a hotspot with no route', async () => {
    const fetchImpl = vi.fn((url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    expect(await probeServer('https://api.example/', { fetchImpl, timeoutMs: 20 })).toBe(false);
  });
});

describe('pinOffline', () => {
  it('holds the effective state offline even after the network returns, and reports that it is back', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(false);
    initConnectivity({ networkPlugin, probe, isNative: () => true });
    await flushMicrotasks();
    pinOffline();
    expect(isOffline()).toBe(true);
    expect(isNetworkBack()).toBe(false);

    probe.mockResolvedValue(true);
    networkPlugin.fire({ connected: true });
    await flushMicrotasks();
    expect(isOffline()).toBe(true); // still pinned: no token, so no live requests
    expect(isNetworkBack()).toBe(true);
  });

  it('tells subscribers when the network returns, even though the effective state did not change', async () => {
    const networkPlugin = makeFakeNetworkPlugin();
    const probe = vi.fn().mockResolvedValue(false);
    initConnectivity({ networkPlugin, probe, isNative: () => true });
    await flushMicrotasks();
    pinOffline();
    const fn = vi.fn();
    subscribeConnectivity(fn);

    probe.mockResolvedValue(true);
    networkPlugin.fire({ connected: true });
    await flushMicrotasks();
    expect(fn).toHaveBeenCalledWith(true);
    expect(isNetworkBack()).toBe(true);
  });
});
