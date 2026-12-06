/**
 * Phase I.3 step 8. The risk in a background timer is not the happy path but
 * everything around it: ticking while offline, overlapping a manual sync,
 * queueing a backlog when the network is slow, syncing views the server did
 * not actually flag, or turning a transient failure into a user-visible
 * error. Those are what this covers.
 */
import { describe, it, expect, vi } from 'vitest';
import { pollOnce, createPoller, POLL_INTERVAL_MS } from '../../src/offline/poll';
import { createInMemoryRowStore } from '../../src/offline/rowStore';

describe('pollOnce', () => {
  const freshness = (changedViews, views) => views.map((v) => ({
    view_name: v, changed: changedViews.includes(v), unaudited_tables: null,
  }));

  const makeRequest = (changedViews, views) => vi.fn(async (method, table) => {
    if (table === 'rpc/offline_freshness') return freshness(changedViews, views);
    throw new Error(`unexpected request: ${table}`);
  });

  /**
   * The whole point of probing first: the common tick costs one small
   * request and applies nothing. If this ever starts calling the delta, the
   * poll has become hundreds of times more expensive per tick.
   */
  it('syncs nothing, and asks nothing further, when nothing changed', async () => {
    const views = ['list_bags', 'list_terms'];
    const request = makeRequest([], views);
    const sync = vi.fn();

    const result = await pollOnce({
      rowStore: createInMemoryRowStore(), sync, request, views,
    });

    expect(result).toEqual({ changed: [], synced: false });
    expect(sync).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  /**
   * The probe gates whether to sync, never what. Syncing only the flagged
   * views would advance only their watermarks, leaving the shared minimum
   * where it was, so the next probe would flag the same views again — the
   * `edit_actor`-every-tick loop seen on the iPad, 2026-10-05. The flagged
   * list is reported for diagnostics only.
   */
  it('syncs once when anything changed, reporting which views were flagged', async () => {
    const views = ['list_bags', 'list_terms', 'list_finds'];
    const sync = vi.fn();

    const result = await pollOnce({
      rowStore: createInMemoryRowStore(),
      sync,
      request: makeRequest(['list_terms'], views),
      views,
    });

    expect(result).toEqual({ changed: ['list_terms'], synced: true });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  // Several flagged views are still one sync, not one per view.
  it('syncs once even when many views are flagged', async () => {
    const views = ['list_bags', 'list_terms', 'list_finds'];
    const sync = vi.fn();
    await pollOnce({
      rowStore: createInMemoryRowStore(), sync, request: makeRequest(views, views), views,
    });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('probes since the lowest watermark across the views it is checking', async () => {
    const rowStore = createInMemoryRowStore();
    await rowStore.setMeta('list_bags', { syncedAtXid: 900, syncedAt: 'x' });
    await rowStore.setMeta('list_terms', { syncedAtXid: 120, syncedAt: 'x' });
    const views = ['list_bags', 'list_terms'];
    const request = makeRequest([], views);

    await pollOnce({ rowStore, sync: vi.fn(), request, views });
    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_freshness', {
      p_views: views, p_since_xid: 120,
    });
  });

  // A view the server did not answer for is left out rather than assumed
  // current: the manual sync, which asks the delta directly, is the backstop.
  it('ignores a view missing from the response instead of syncing it', async () => {
    const sync = vi.fn();
    const request = vi.fn(async () => [{ view_name: 'list_bags', changed: false }]);

    const result = await pollOnce({
      rowStore: createInMemoryRowStore(), sync, request, views: ['list_bags', 'list_terms'],
    });
    expect(result.changed).toEqual([]);
    expect(sync).not.toHaveBeenCalled();
  });

  /**
   * A tick runs detached from any user action. A failure must not surface as
   * an error dialog or an unhandled rejection — the next tick retries, and a
   * real failure also shows up when the user presses Update, where it is
   * reported properly.
   */
  it('swallows a failed probe and reports it instead of throwing', async () => {
    const onError = vi.fn();
    const result = await pollOnce({
      rowStore: createInMemoryRowStore(),
      sync: vi.fn(),
      request: async () => { throw new Error('502'); },
      views: ['list_bags'],
      onError,
    });
    expect(result).toEqual({ changed: [], synced: false });
    expect(onError).toHaveBeenCalled();
  });

  it('swallows a failed sync too', async () => {
    const onError = vi.fn();
    const views = ['list_bags'];
    const result = await pollOnce({
      rowStore: createInMemoryRowStore(),
      sync: async () => { throw new Error('boom'); },
      request: makeRequest(views, views),
      views,
      onError,
    });
    expect(result.synced).toBe(false);
    expect(onError).toHaveBeenCalled();
  });
});

describe('createPoller', () => {
  /** A controllable timer, so none of this depends on real time passing. */
  function fakeTimers() {
    let fn = null;
    return {
      setTimer: (callback) => { fn = callback; return 1; },
      clearTimer: () => { fn = null; },
      fire: async () => { if (fn) await fn(); },
      get armed() { return fn !== null; },
    };
  }

  const opts = (over = {}) => ({
    tick: vi.fn(async () => {}),
    isOnline: () => true,
    isVisible: () => true,
    ...over,
  });

  it('does not tick until started, and stops cleanly', () => {
    const t = fakeTimers();
    const poller = createPoller({ ...opts(), ...t });
    expect(poller.isStarted).toBe(false);
    poller.start();
    expect(poller.isStarted).toBe(true);
    poller.stop();
    expect(poller.isStarted).toBe(false);
    expect(t.armed).toBe(false);
  });

  it('starting twice arms only one timer', () => {
    const t = fakeTimers();
    const setTimer = vi.fn(t.setTimer);
    const poller = createPoller({ ...opts(), ...t, setTimer });
    poller.start();
    poller.start();
    expect(setTimer).toHaveBeenCalledTimes(1);
  });

  it('ticks when online and visible', async () => {
    const t = fakeTimers();
    const o = opts();
    createPoller({ ...o, ...t }).start();
    await t.fire();
    expect(o.tick).toHaveBeenCalled();
  });

  // Polling offline would just fail repeatedly and spend battery.
  it('does not tick while offline', async () => {
    const t = fakeTimers();
    const o = opts({ isOnline: () => false });
    createPoller({ ...o, ...t }).start();
    await t.fire();
    expect(o.tick).not.toHaveBeenCalled();
  });

  it('does not tick while the app is hidden', async () => {
    const t = fakeTimers();
    const o = opts({ isVisible: () => false });
    createPoller({ ...o, ...t }).start();
    await t.fire();
    expect(o.tick).not.toHaveBeenCalled();
  });

  /**
   * A slow tick must be skipped, not queued. On a receiver's hotspot a tick
   * can easily outlive its interval, and a backlog of them cannot keep the
   * mirror current any better than one fresh tick can.
   */
  it('skips a tick that is still running rather than queueing it', async () => {
    const t = fakeTimers();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tick = vi.fn(async () => { await gate; });
    const poller = createPoller({ ...opts({ tick }), ...t });
    poller.start();

    const first = t.fire();
    await t.fire();              // due again while the first is still working
    expect(tick).toHaveBeenCalledTimes(1);
    expect(poller.isRunning).toBe(true);

    release();
    await first;
    expect(poller.isRunning).toBe(false);

    await t.fire();              // free again
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('clears the running flag even when a tick throws', async () => {
    const t = fakeTimers();
    const poller = createPoller({
      ...opts({ tick: async () => { throw new Error('x'); } }), ...t,
    });
    poller.start();
    await expect(t.fire()).rejects.toThrow('x');
    expect(poller.isRunning).toBe(false); // or the poller would wedge forever
  });

  it('defaults to the documented interval', () => {
    const setTimer = vi.fn(() => 1);
    createPoller({ ...opts(), setTimer, clearTimer: () => {} }).start();
    expect(setTimer).toHaveBeenCalledWith(expect.any(Function), POLL_INTERVAL_MS);
  });
});

describe('pollOnce and a skipped sync (Phase I.2)', () => {
  // prepareSnapshot({skipIfBusy}) steps aside for a running sync. The tidy
  // step after a tick must not treat that as a sync that happened.
  it('reports synced: false when the sync stepped aside', async () => {
    const views = ['list_bags'];
    const result = await pollOnce({
      rowStore: createInMemoryRowStore(),
      sync: async () => ({ refetched: [], upserted: [], skipped: true }),
      request: vi.fn(async () => views.map((v) => ({ view_name: v, changed: true }))),
      views,
    });
    expect(result).toEqual({ changed: ['list_bags'], synced: false });
  });
});
