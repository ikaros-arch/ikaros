/**
 * #111: heights for drawn vertices from a DEM that is switched on.
 */
import { describe, it, expect, vi } from 'vitest';
import proj4 from 'proj4';
import {
  demHeightAt, demHeightsForMissing, sampleHeights, shownDems, tileSample,
} from '../../src/helpers/demHeight';
import { tileBounds } from '../../src/helpers/rasterTerrain';
import { makeDemHeightLoader } from '../../src/components/sheets/excavation/map/demHeights';

const UTM35 = '+proj=utm +zone=35 +datum=WGS84 +units=m +no_defs';
const toLonLat = ([x, y]) => proj4(UTM35, 'EPSG:4326', [x, y]);

const square = (x, y, size = 40) => ({
  type: 'Polygon',
  coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]],
});
const P = [375827.51, 4083259.141];
const dem = (uuid, geom, extra = {}) => ({
  uuid, title: uuid, geom, level: 'context', at: null,
  file_metadata: { band_count: 1, max_zoom: 23 }, ...extra,
});
const DEM_A = dem('aaaa', square(375800, 4083240));
const DEM_B = dem('bbbb', square(375810, 4083250), { level: 'area' });
const ORTHO = { ...dem('cccc', square(375800, 4083240)), file_metadata: { band_count: 4 } };

const N = 4;
const grid = (fn) => Float32Array.from({ length: N * N }, (_, i) => fn(i % N, Math.floor(i / N)));

describe('shownDems', () => {
  it('only the elevation rasters switched on, topmost first', () => {
    const rows = [DEM_A, DEM_B, ORTHO, dem('dddd', square(0, 0))];
    const shown = new Set(['aaaa', 'bbbb', 'cccc']);
    // A context DEM is drawn over an area DEM, so it is asked first.
    expect(shownDems(rows, shown).map(d => d.uuid)).toEqual(['aaaa', 'bbbb']);
  });

  it('none when nothing is on', () => {
    expect(shownDems([DEM_A], new Set())).toEqual([]);
    expect(shownDems(undefined, undefined)).toEqual([]);
  });

  it('leaves out a DEM without a footprint', () => {
    expect(shownDems([dem('eeee', null)], new Set(['eeee']))).toEqual([]);
  });
});

describe('tileSample', () => {
  it('finds the tile holding the point and its place in the sample grid', () => {
    const [lon, lat] = toLonLat(P);
    const { x, y, col, row } = tileSample(lon, lat, 23);
    const [w, s, e, n] = tileBounds(x, y, 23);
    expect(lon).toBeGreaterThanOrEqual(w);
    expect(lon).toBeLessThan(e);
    expect(lat).toBeGreaterThan(s);
    expect(lat).toBeLessThanOrEqual(n);
    // col runs west → east, row north → south, across 0..64.
    expect(col).toBeCloseTo(((lon - w) / (e - w)) * 64, 1);
    expect(row).toBeGreaterThanOrEqual(0);
    expect(row).toBeLessThan(64);
  });

  it('the tile corner is sample (0, 0)', () => {
    const [w, , , n] = tileBounds(1234, 5678, 14);
    const t = tileSample(w + 1e-12, n - 1e-12, 14);
    expect([t.x, t.y]).toEqual([1234, 5678]);
    expect(t.col).toBeCloseTo(0, 6);
    expect(t.row).toBeCloseTo(0, 6);
  });
});

describe('sampleHeights', () => {
  const ramp = grid((c, r) => 10 + c + 10 * r);

  it('interpolates between samples', () => {
    expect(sampleHeights(ramp, N, 0, 0)).toBe(10);
    expect(sampleHeights(ramp, N, 1.5, 0)).toBeCloseTo(11.5);
    expect(sampleHeights(ramp, N, 1.5, 2.25)).toBeCloseTo(34);
  });

  it('reaches the last row and column', () => {
    expect(sampleHeights(ramp, N, 3, 3)).toBe(43);
    // On the last column, between two rows: still interpolated.
    expect(sampleHeights(ramp, N, 3, 2.5)).toBeCloseTo(38);
  });

  it('uses the nearest sample next to a no-data one', () => {
    const holes = grid((c, r) => (c === 2 && r === 1 ? NaN : 10 + c + 10 * r));
    expect(sampleHeights(holes, N, 1.2, 1.1)).toBe(21);
  });

  it('has no height where the nearest sample has no data', () => {
    expect(sampleHeights(grid(() => NaN), N, 1, 1)).toBeNull();
    const holes = grid((c, r) => (c === 1 && r === 1 ? NaN : 5));
    expect(sampleHeights(holes, N, 1.1, 1.1)).toBeNull();
  });
});

describe('demHeightAt', () => {
  const flat = (h) => grid(() => h);

  it('reads the topmost DEM that covers the point, rounded to the millimetre', async () => {
    const loadHeights = vi.fn(async (d) => flat(d.uuid === 'aaaa' ? 12.34567 : 99));
    const r = await demHeightAt(P, [DEM_A, DEM_B], { toLonLat, loadHeights, n: N });
    expect(r).toEqual({ z: 12.346, dem: DEM_A });
    expect(loadHeights).toHaveBeenCalledTimes(1);
    expect(loadHeights.mock.calls[0][1]).toBe(23);   // the DEM's deepest zoom
  });

  it('skips a DEM whose footprint is elsewhere, without loading it', async () => {
    const away = dem('ffff', square(370000, 4080000));
    const loadHeights = vi.fn(async () => flat(7));
    const r = await demHeightAt(P, [away, DEM_B], { toLonLat, loadHeights, n: N });
    expect(r.dem).toBe(DEM_B);
    expect(loadHeights.mock.calls.map(c => c[0])).toEqual([DEM_B]);
  });

  it('falls through no data and missing tiles to the next DEM', async () => {
    const loadHeights = async (d) => (d.uuid === 'aaaa' ? flat(NaN) : flat(8));
    expect((await demHeightAt(P, [DEM_A, DEM_B], { toLonLat, loadHeights, n: N })).z).toBe(8);
    const noTile = async (d) => (d.uuid === 'aaaa' ? null : flat(9));
    expect((await demHeightAt(P, [DEM_A, DEM_B], { toLonLat, loadHeights: noTile, n: N })).z).toBe(9);
  });

  it('is null where no DEM has a value, or none is on', async () => {
    expect(await demHeightAt(P, [DEM_A], { toLonLat, loadHeights: async () => flat(NaN), n: N })).toBeNull();
    expect(await demHeightAt(P, [], { toLonLat, loadHeights: async () => flat(1), n: N })).toBeNull();
  });
});

describe('demHeightsForMissing', () => {
  it('looks up only vertices without a height, and counts the misses', async () => {
    const a = { x: 1, y: 1, z: 5 };
    const b = { x: 2, y: 2, z: null };
    const c = { x: 3, y: 3, z: null };
    const lookup = vi.fn(async ([x]) => (x === 2 ? { z: 12.5, dem: DEM_A } : null));
    const r = await demHeightsForMissing([a, b, c], lookup);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect([...r.heights]).toEqual([[b, 12.5]]);
    expect(r.missed).toBe(1);
    expect(r.from).toEqual([DEM_A]);
  });
});

describe('makeDemHeightLoader', () => {
  // A Terrarium pixel for height h: R*256 + G + B/256 - 32768.
  const terrarium = (h, opaque = true) => {
    const v = h + 32768;
    return [Math.floor(v / 256), Math.floor(v % 256), Math.round((v % 1) * 256), opaque ? 255 : 0];
  };
  const tile = (h) => ({ rgba: Uint8ClampedArray.from(Array.from({ length: 65 * 65 }, () => terrarium(h)).flat()) });
  const ok = () => ({ ok: true, status: 200, blob: async () => 'png' });

  it('fetches a tile once, with the token, from the DEM\'s terrain url', async () => {
    const fetchImpl = vi.fn(async () => ok());
    const load = makeDemHeightLoader({
      getToken: async () => 'tok', baseUrl: 'https://host/rasters', fetchImpl, decode: async () => tile(13.25),
    });
    const [first, again] = await Promise.all([load(DEM_A, 23, 10, 20), load(DEM_A, 23, 10, 20)]);
    expect(first).toBe(again);
    expect(first[0]).toBeCloseTo(13.25, 2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toMatch(/^https:\/\/host\/rasters\/aaaa\/tiles\/23\/10\/20\?/);
    expect(url).toContain('algorithm=terrarium');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('gives null for a tile that is not there (404)', async () => {
    const load = makeDemHeightLoader({
      getToken: async () => 'tok', baseUrl: 'b', fetchImpl: async () => ({ ok: false, status: 404 }), decode: async () => tile(1),
    });
    expect(await load(DEM_A, 23, 1, 1)).toBeNull();
  });

  it('asks again after a failure instead of keeping it', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce(ok());
    const load = makeDemHeightLoader({ getToken: async () => 'tok', baseUrl: 'b', fetchImpl, decode: async () => tile(2) });
    await expect(load(DEM_A, 23, 1, 1)).rejects.toThrow(/500/);
    expect((await load(DEM_A, 23, 1, 1))[0]).toBeCloseTo(2, 2);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
