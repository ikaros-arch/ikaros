/**
 * Phase I.3 step 7. The risks here are not "does the cache return rows" but
 * the two ways serving a cached read online goes wrong: a refresh storm
 * (every component read triggering a whole-view refetch, which would be
 * slower than not caching), and a stale answer where staleness misleads —
 * a just-created record missing from a picker, or a scope the user cannot
 * select because the trench is not in the mirror yet.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  LOOKUP_VIEWS, isLookupView, revalidateLookup, resetRevalidationState, LOOKUP_PAGE_CAP,
} from '../../src/offline/lookupCache';
import { createInMemoryRowStore } from '../../src/offline/rowStore';

beforeEach(() => { resetRevalidationState(); });

describe('isLookupView', () => {
  it('recognises a lookup with a query string attached', () => {
    expect(isLookupView('list_terms?order=type&limit=25')).toBe(true);
    expect(isLookupView('list_terms')).toBe(true);
  });

  /**
   * The scope picker reads these with X-Skip-Scope so the user can *widen* a
   * scope. A full mirror would answer them correctly, but a trench created
   * since the last sync would be absent — and a trench missing from the
   * picker cannot be selected at all, with nothing on screen to explain it.
   */
  it('leaves the scope picker’s sources live', () => {
    for (const view of ['list_projects', 'list_areas', 'list_trenches']) {
      expect(isLookupView(view), view).toBe(false);
    }
  });

  // Staleness in a record list is exactly where it misleads; these are later
  // increments in the Phase I.3 priority order, not oversights.
  it('does not cache the record lists or record views', () => {
    for (const view of ['list_bags', 'list_objects', 'list_finds', 'edit_bag_pottery', 'geom_contexts']) {
      expect(isLookupView(view), view).toBe(false);
    }
  });

  /**
   * edit_actor carries the reader's own settings, which decide which buttons
   * are enabled — and migration 061 stopped settings changes producing an
   * audit event, so the freshness probe would answer "unchanged" forever and
   * the cached row would never refresh. Frozen settings with no symptom.
   */
  it('never caches edit_actor, whose settings drive menu access', () => {
    expect(isLookupView('edit_actor')).toBe(false);
    expect(isLookupView('edit_actor?email=ilike.someone@example.org')).toBe(false);
  });

  it('only names views that are actually mirrored', async () => {
    const { OFFLINE_VIEWS_BY_NAME } = await import('../../src/offline/manifest');
    for (const view of LOOKUP_VIEWS) {
      expect(OFFLINE_VIEWS_BY_NAME[view], view).toBeTruthy();
    }
  });
});

describe('revalidateLookup', () => {
  /**
   * A refresh is three calls: the freshness probe, a watermark, then the
   * rows. `changed` drives whether the last two happen at all.
   */
  function makeRequest({ changed = true, rows = [], xid = 500 } = {}) {
    return vi.fn(async (method, table) => {
      if (table === 'rpc/offline_freshness') return [{ view_name: 'x', changed, unaudited_tables: null }];
      if (table === 'rpc/offline_sync_watermark') return [{ since_xid: xid, server_time: 'x' }];
      return rows;
    });
  }

  const synced = async (view, rows, pk = 'type', xid = 100) => {
    const rowStore = createInMemoryRowStore();
    await rowStore.replaceView(view, rows, pk);
    await rowStore.setMeta(view, { syncedAtXid: xid, syncedAt: '2026-10-01T00:00:00Z' });
    return rowStore;
  };

  /**
   * The point of the whole design. Without this, serving lookups from cache
   * would not reduce traffic at all — it would just move the same whole-view
   * refetch off the critical path.
   */
  it('does not fetch anything when the server says nothing changed', async () => {
    const rowStore = await synced('list_terms', [{ type: 'kept' }]);
    const request = makeRequest({ changed: false });

    expect(await revalidateLookup({ view: 'list_terms', request, getRowStore: async () => rowStore }))
      .toBe(false);
    expect(request).toHaveBeenCalledTimes(1); // the probe, and nothing else
    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_freshness', expect.anything());
    expect(await rowStore.getRows('list_terms')).toEqual([{ type: 'kept' }]);
  });

  it('probes since the watermark the view was last synced against', async () => {
    const rowStore = await synced('list_terms', [{ type: 'a' }], 'type', 4242);
    const request = makeRequest({ changed: false });
    await revalidateLookup({ view: 'list_terms', request, getRowStore: async () => rowStore });
    expect(request).toHaveBeenCalledWith('post', 'rpc/offline_freshness', {
      p_views: ['list_terms'], p_since_xid: 4242,
    });
  });

  it('replaces the cached rows when something did change', async () => {
    const rowStore = await synced('list_terms', [{ type: 'old' }]);
    const request = makeRequest({ changed: true, rows: [{ type: 'fresh' }] });

    expect(await revalidateLookup({ view: 'list_terms', request, getRowStore: async () => rowStore }))
      .toBe(true);
    expect(await rowStore.getRows('list_terms')).toEqual([{ type: 'fresh' }]);
    expect(request).toHaveBeenCalledWith('get', 'list_terms?order=type&limit=10000');
  });

  // A malformed or missing answer must never read as "up to date".
  it('refetches when the freshness answer is unusable', async () => {
    const rowStore = await synced('list_terms', [{ type: 'old' }]);
    const request = vi.fn(async (method, table) => {
      if (table === 'rpc/offline_freshness') return [];
      if (table === 'rpc/offline_sync_watermark') return [{ since_xid: 1, server_time: 'x' }];
      return [{ type: 'fresh' }];
    });
    expect(await revalidateLookup({ view: 'list_terms', request, getRowStore: async () => rowStore }))
      .toBe(true);
  });

  /**
   * `getLastSyncedAt` takes the max `syncedAt` across views to drive the
   * "data as of ..." chip. Refreshing one vocabulary must not make the app
   * claim the whole dataset is current.
   */
  it('advances the xid but leaves syncedAt alone', async () => {
    const rowStore = await synced('list_terms', [{ type: 'old' }], 'type', 100);
    await revalidateLookup({
      view: 'list_terms',
      request: makeRequest({ changed: true, rows: [{ type: 'fresh' }], xid: 999 }),
      getRowStore: async () => rowStore,
    });
    expect(await rowStore.getMeta('list_terms')).toEqual({
      syncedAtXid: 999, syncedAt: '2026-10-01T00:00:00Z',
    });
  });

  /**
   * Detached from the read it followed, so there is nobody to reject to: an
   * unhandled rejection would surface as a console error on a healthy app.
   */
  it('swallows a failed refresh and leaves the cache untouched', async () => {
    const rowStore = await synced('list_terms', [{ type: 'kept' }]);
    const onError = vi.fn();

    await expect(revalidateLookup({
      view: 'list_terms',
      request: async () => { throw new Error('500'); },
      getRowStore: async () => rowStore,
      onError,
    })).resolves.toBe(false);

    expect(onError).toHaveBeenCalled();
    expect(await rowStore.getRows('list_terms')).toEqual([{ type: 'kept' }]);
  });

  // A capped response would otherwise silently truncate the mirror.
  it('leaves the cache alone if the view has outgrown one page', async () => {
    const rowStore = await synced('list_terms', [{ type: 'kept' }]);
    const full = Array.from({ length: LOOKUP_PAGE_CAP }, (_, i) => ({ type: `t${i}` }));

    await revalidateLookup({
      view: 'list_terms',
      request: makeRequest({ changed: true, rows: full }),
      getRowStore: async () => rowStore,
    });
    expect(await rowStore.getRows('list_terms')).toEqual([{ type: 'kept' }]);
  });

  it('does nothing for a view outside the manifest', async () => {
    const request = makeRequest();
    expect(await revalidateLookup({
      view: 'not_a_view', request, getRowStore: async () => createInMemoryRowStore(),
    })).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  // The one guard that remains: a real race, not a guess about read frequency.
  it('does not run two refreshes of a view at once', async () => {
    const rowStore = await synced('list_terms', []);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const request = vi.fn(async (method, table) => {
      if (table === 'rpc/offline_freshness') { await gate; return [{ changed: false }]; }
      return [];
    });
    const opts = { view: 'list_terms', request, getRowStore: async () => rowStore };

    const first = revalidateLookup(opts);
    expect(await revalidateLookup(opts)).toBe(false); // in flight, skipped
    release();
    await first;
    expect(request).toHaveBeenCalledTimes(1);
  });
});
