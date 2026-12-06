import { describe, it, expect } from 'vitest';
import {
  estimateDataSize, estimateMediaSize,
  planFromDelta, ROWS_PER_PAGE, UUIDS_PER_REQUEST,
} from '../../src/offline/plan';

describe('estimateDataSize', () => {
  it('multiplies row counts by a per-view or default bytes-per-row figure', () => {
    const { totalBytes, perView } = estimateDataSize(
      { list_bags: 100, list_terms: 10 },
      { list_bags: 200 }
    );
    expect(perView.list_bags).toBe(100 * 200);
    expect(perView.list_terms).toBe(10 * 300); // DEFAULT_BYTES_PER_ROW
    expect(totalBytes).toBe(perView.list_bags + perView.list_terms);
  });
});

describe('estimateMediaSize', () => {
  it('defaults to the measured mean !400,400 thumbnail size (2026-10-03; Step 0\'s 36 kB was twice the real figure)', () => {
    expect(estimateMediaSize(1000)).toBe(1000 * 18_000);
  });

  it('accepts a measured override', () => {
    expect(estimateMediaSize(1000, 20_000)).toBe(20_000_000);
  });
});

/**
 * Phase I.3. `api.offline_delta` reports `mode: 'rows'` as ADVISORY — the
 * server cannot know how many rows a device holds, so this is where the
 * rows-vs-whole call is actually made, by comparing round trips.
 */
describe('planFromDelta', () => {
  const big = 'list_bags';
  const delta = (over) => [{ view_name: big, mode: 'rows', touched: [], deleted: [], ...over }];
  const rowsFor = (n) => () => n;
  const planOne = (over, cached) => planFromDelta(delta(over), [big], rowsFor(cached))[0];

  it('does nothing for a view the server reports unchanged', () => {
    expect(planOne({ mode: 'none' }, 5000)).toEqual({ view: big, action: 'none', touched: [], deleted: [] });
  });

  it('treats an empty rows delta as nothing to do', () => {
    expect(planOne({ touched: [], deleted: [] }, 5000).action).toBe('none');
  });

  it('honours a binding whole from the server', () => {
    expect(planOne({ mode: 'whole', touched: ['a'] }, 5_000_000).action).toBe('whole');
  });

  // Defensive: a view the server did not answer for
  // is treated as changed, never as up to date.
  it('refetches a view missing from the response entirely', () => {
    expect(planFromDelta([], [big], rowsFor(5000))[0].action).toBe('whole');
  });

  it('takes the row-level path when it costs fewer round trips', () => {
    // 1 by-pk request vs 5 pages of a 5,000-row view.
    const plan = planOne({ touched: ['a', 'b'] }, 5 * ROWS_PER_PAGE);
    expect(plan.action).toBe('rows');
    expect(plan.touched).toEqual(['a', 'b']);
  });

  it('overrules rows once by-pk would cost as many requests as a whole refetch', () => {
    const cached = 2 * ROWS_PER_PAGE;                       // whole = 2 requests
    const touched = Array.from({ length: 2 * UUIDS_PER_REQUEST }, (_, i) => `id${i}`); // by-pk = 2
    expect(planOne({ touched }, cached).action).toBe('whole');
  });

  it('stays row-level just below that crossover', () => {
    const cached = 3 * ROWS_PER_PAGE;                       // whole = 3 requests
    const touched = Array.from({ length: 2 * UUIDS_PER_REQUEST }, (_, i) => `id${i}`); // by-pk = 2
    expect(planOne({ touched }, cached).action).toBe('rows');
  });

  // Nothing cached means whole costs one request, which no delta can beat —
  // so a first sync pulls the view, which is what we want.
  it('fetches whole when the view has never been synced', () => {
    expect(planOne({ touched: ['a'] }, 0).action).toBe('whole');
  });

  it('keeps a deletion-only delta on the row path, since it needs no requests', () => {
    const plan = planOne({ touched: [], deleted: ['gone'] }, 0);
    expect(plan.action).toBe('rows');
    expect(plan.deleted).toEqual(['gone']);
  });

  it('tolerates null touched/deleted from the server', () => {
    expect(planOne({ touched: null, deleted: null }, 5000).action).toBe('none');
  });

  it('returns one entry per requested view, in order', () => {
    const plan = planFromDelta(
      [{ view_name: 'b', mode: 'none' }], ['a', 'b', 'c'], rowsFor(10)
    );
    expect(plan.map((p) => p.view)).toEqual(['a', 'b', 'c']);
    expect(plan.map((p) => p.action)).toEqual(['whole', 'none', 'whole']);
  });
});
