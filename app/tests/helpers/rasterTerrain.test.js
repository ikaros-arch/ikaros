/**
 * #83: site DEMs as terrain and orthophotos in the 3D map, the parts with no
 * Cesium: tile arithmetic, the Terrarium encoding, choosing the rasters.
 * The encoding below is TiTiler's own (titiler.core.algorithm.dem.Terrarium,
 * 2.4.0), so decoding is tested against what the server really sends.
 */
import { describe, it, expect, vi } from 'vitest';
import { proxyAccepts } from '../fixtures/rasterProxy';
import {
  TERRAIN_SAMPLES, boxesOverlap, decodeTerrarium, fillTileUrl, flatHeights, footprintLonLat, footprintPolygons,
  extentView, mergedTileHeights, pickGroundDem, pickGroundDems, shallowestLevel, subsampleHeights, terrainFill, terrainTileHeights, terrainTileUrl, tileBounds,
} from '../../src/helpers/rasterTerrain';

const UUID = '6aaa92f8-154f-4d9b-bdab-2eaf74357f83';

/** TiTiler's Terrarium encoding of one height, as an opaque RGBA pixel. */
const encode = (h) => {
  const data = Math.min(Math.max(h + 32768, 0), 65535);
  return [Math.floor(data / 256) % 256, Math.floor(data % 256), Math.floor((data * 256) % 256), 255];
};

describe('terrainTileUrl', () => {
  it('asks for Terrarium PNG tiles of 64 pixels plus a half-pixel border: 65 samples on the tile edges', () => {
    const url = terrainTileUrl({ uuid: UUID }, 'https://host/rasters');
    expect(url).toBe(`https://host/rasters/${UUID}/tiles/{z}/{x}/{y}?algorithm=terrarium&format=png&tilesize=64&buffer=0.5`);
    expect(TERRAIN_SAMPLES).toBe(65);
  });

  it('is a query the proxy lets through', () => {
    expect(terrainTileUrl({ uuid: UUID }, 'x').split('?')[1]).toMatch(proxyAccepts());
  });

  it('fills in one tile', () => {
    expect(fillTileUrl('a/{z}/{x}/{y}?b', 21, 1198100, 817097)).toBe('a/21/1198100/817097?b');
  });
});

describe('decodeTerrarium', () => {
  it('gives back the heights TiTiler encoded, to within its 1/256 m step', () => {
    const heights = [-2.56, 0, 12.3456, 29.658, -26.087, 643.07];
    const rgba = heights.flatMap(encode);
    const decoded = decodeTerrarium(rgba, 1, 0);   // n is per side; read the first only
    expect(decoded[0]).toBeCloseTo(-2.56, 2);
    const all = decodeTerrarium([...rgba, ...encode(1), ...encode(2), ...encode(3)], 3, 0);
    heights.forEach((h, i) => expect(Math.abs(all[i] - h)).toBeLessThan(1 / 256));
  });

  it('gives the fill height where a pixel has no data (not fully opaque)', () => {
    const rgba = [...encode(10), 0, 0, 0, 0, ...encode(10).slice(0, 3), 128, ...encode(11)];
    expect([...decodeTerrarium(rgba, 2, -5)]).toEqual([10, -5, -5, 11]);
  });
});

describe('tileBounds and boxesOverlap', () => {
  it('knows the Web Mercator grid', () => {
    const [w, s, e, n] = tileBounds(0, 0, 0);
    expect([w, e]).toEqual([-180, 180]);
    expect(n).toBeCloseTo(85.0511, 3);
    expect(s).toBeCloseTo(-85.0511, 3);
    expect(tileBounds(1, 0, 1)).toEqual([0, 0, 180, expect.closeTo(85.0511, 3)]);
  });

  it('finds Keros in the tile it is in, and not in its neighbour', () => {
    const keros = [25.606, 36.8869, 25.6067, 36.8873];
    // The tile at zoom 16 holding 25.6063E 36.8871N.
    const x = Math.floor(((25.6063 + 180) / 360) * 2 ** 16);
    const lat = (36.8871 * Math.PI) / 180;
    const y = Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * 2 ** 16);
    expect(boxesOverlap(tileBounds(x, y, 16), keros)).toBe(true);
    expect(boxesOverlap(tileBounds(x + 3, y, 16), keros)).toBe(false);
  });

  it('does not count boxes that only touch', () => {
    expect(boxesOverlap([0, 0, 1, 1], [1, 0, 2, 1])).toBe(false);
    expect(boxesOverlap([0, 0, 1, 1], [0.5, 0.5, 2, 2])).toBe(true);
  });
});

describe('subsampleHeights', () => {
  const N = 5;
  const plane = (fn) => Float32Array.from({ length: N * N }, (_, k) => fn(k % N, Math.floor(k / N)));

  it('keeps a sloping plane exactly: the deeper tile lies on the same surface', () => {
    // Height rises 1 m per sample eastwards and 2 m per sample southwards.
    const parent = plane((i, j) => i + 2 * j);
    const child = subsampleHeights(parent, N, 1, 1, 0);   // the north-east quarter
    // Its west edge is the parent's middle column; it spans half the parent, so steps are halved.
    expect(child[0]).toBe(2);
    expect(child[N - 1]).toBe(4);
    expect(child[(N - 1) * N]).toBe(2 + 2 * 2);
    expect(child[N * N - 1]).toBe(4 + 2 * 2);
    expect(child[1 * N + 1]).toBeCloseTo(2.5 + 2 * 0.5, 6);
  });

  it('gives neighbouring deeper tiles the same samples along their shared edge', () => {
    const parent = plane((i, j) => Math.sin(i) * 10 + j * j);
    const west = subsampleHeights(parent, N, 2, 1, 2);
    const east = subsampleHeights(parent, N, 2, 2, 2);
    for (let j = 0; j < N; j += 1) expect(east[j * N]).toBeCloseTo(west[j * N + N - 1], 5);
  });

  it('at no depth gives the tile itself', () => {
    const parent = plane((i, j) => i * j);
    expect([...subsampleHeights(parent, N, 0, 0, 0)]).toEqual([...parent]);
  });
});

describe('terrainTileHeights', () => {
  // A DEM a little east of Greenwich, covering part of tile z=10 x=512 y=511.
  const extent = [0.05, 0.05, 0.2, 0.2];
  const N = 3;
  const ramp = Float32Array.from({ length: N * N }, (_, k) => k);
  const options = (load, maxZoom = 12) => ({ extent, maxZoom, fill: -1, load, n: N });

  it('is flat at the fill height outside the DEM, and asks for nothing', async () => {
    const load = vi.fn();
    expect([...await terrainTileHeights({ x: 600, y: 511, level: 10 }, options(load))]).toEqual(Array(N * N).fill(-1));
    expect(load).not.toHaveBeenCalled();
  });

  it('asks for the tile itself down to the DEM\'s deepest level', async () => {
    const load = vi.fn(async () => ramp);
    expect(await terrainTileHeights({ x: 512, y: 511, level: 10 }, options(load))).toBe(ramp);
    expect(load).toHaveBeenCalledWith(10, 512, 511);
  });

  it('is flat above the shallowest level worth asking for, and asks nothing', async () => {
    const load = vi.fn(async () => ramp);
    const heights = await terrainTileHeights({ x: 512, y: 511, level: 10 }, { ...options(load), minLevel: 11 });
    expect([...heights]).toEqual(Array(N * N).fill(-1));
    expect(load).not.toHaveBeenCalled();
    await terrainTileHeights({ x: 512, y: 511, level: 10 }, { ...options(load), minLevel: 10 });
    expect(load).toHaveBeenCalledWith(10, 512, 511);
  });

  it('is flat where the DEM has no tile', async () => {
    const heights = await terrainTileHeights({ x: 512, y: 511, level: 10 }, options(async () => null));
    expect([...heights]).toEqual(Array(N * N).fill(-1));
  });

  it('cuts a deeper tile from its ancestor at the deepest level, and asks only for the ancestor', async () => {
    const load = vi.fn(async () => ramp);
    // Level 14 is two below 12: tile (8194, 8185) is column 2, row 1 of ancestor (2048, 2046).
    const heights = await terrainTileHeights({ x: 8194, y: 8185, level: 14 }, options(load));
    expect(load.mock.calls).toEqual([[12, 2048, 2046]]);
    expect([...heights]).toEqual([...subsampleHeights(ramp, N, 2, 2, 1)]);
  });

  it('never asks TiTiler for more than zoom 24, whatever the DEM says', async () => {
    const load = vi.fn(async () => ramp);
    await terrainTileHeights({ x: 2 ** 25 / 2 + 1, y: 2 ** 25 / 2 - 2, level: 25 }, { ...options(load, 30), extent: [0, -1, 1, 1] });
    expect(load.mock.calls[0][0]).toBe(24);
  });

  it('is flat where the ancestor has no tile', async () => {
    const heights = await terrainTileHeights({ x: 8194, y: 8185, level: 14 }, options(async () => null));
    expect([...heights]).toEqual(Array(N * N).fill(-1));
  });
});

describe('footprints', () => {
  const geom = {
    type: 'MultiPolygon',
    coordinates: [
      [[[0, 0], [10, 0], [10, 10], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]],
      [[[20, 20], [30, 20], [30, 25], [20, 20]]],
    ],
  };
  const shift = ([x, y]) => [x / 10 + 25, y / 10 + 36];

  it('reads every polygon and hole, from an object or text', () => {
    expect(footprintPolygons(geom)).toHaveLength(2);
    expect(footprintPolygons(JSON.stringify(geom))[0]).toHaveLength(2);
    expect(footprintPolygons({ type: 'Polygon', coordinates: geom.coordinates[1] })).toHaveLength(1);
    expect(footprintPolygons('nonsense')).toEqual([]);
    expect(footprintPolygons(null)).toEqual([]);
  });

  it('turns them into degrees, with the extent of the outer rings', () => {
    const fp = footprintLonLat(geom, shift);
    expect(fp.polygons[0][0][1]).toEqual([26, 36]);
    expect(fp.polygons[0][1]).toHaveLength(4);
    expect(fp.extent).toEqual([25, 36, 28, 38.5]);
  });

  it('drops rings that are not rings, and is null when nothing is left', () => {
    expect(footprintLonLat({ type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] }, shift)).toBeNull();
    expect(footprintLonLat(null, shift)).toBeNull();
  });
});

describe('pickGroundDem', () => {
  const day = (m, d) => new Date(2026, m - 1, d, 12).getTime();
  const dem = (uuid, level, at) => ({ uuid, level, at, file_metadata: { band_count: 1 } });
  const photo = (uuid, level, at) => ({ uuid, level, at, file_metadata: { band_count: 4 } });

  it('makes the ground from the area\'s DEM where there is one, even with a finer one for the context', () => {
    const rows = [dem('ctx-dem', 'context', day(5, 7)), dem('area-dem', 'area', day(6, 8)), photo('ctx', 'context', day(5, 7))];
    expect(pickGroundDem(rows).uuid).toBe('area-dem');
  });

  it('falls back to the trench\'s DEM, then the context\'s', () => {
    expect(pickGroundDem([dem('t', 'trench', day(5, 1)), dem('c', 'context', day(5, 2))]).uuid).toBe('t');
    expect(pickGroundDem([dem('c', 'context', day(5, 2))]).uuid).toBe('c');
  });

  it('takes the newest DEM on or before the date, and the first listed where none is dated', () => {
    const rows = [dem('june', 'area', day(6, 8)), dem('april', 'area', day(4, 20))];
    expect(pickGroundDem(rows).uuid).toBe('june');
    expect(pickGroundDem(rows, day(5, 1)).uuid).toBe('april');
    expect(pickGroundDem([dem('p', 'area', null), dem('q', 'area', null)]).uuid).toBe('p');
  });

  it('goes to a finer level when the widest has only later DEMs', () => {
    const rows = [dem('area-late', 'area', day(6, 8)), dem('ctx-early', 'context', day(5, 1))];
    expect(pickGroundDem(rows, day(5, 20)).uuid).toBe('ctx-early');
  });

  it('takes the earliest DEM after the date when every one is later: still closer than the Google mesh', () => {
    const rows = [dem('area-july', 'area', day(7, 1)), dem('area-june', 'area', day(6, 8)), dem('ctx-june', 'context', day(6, 2))];
    expect(pickGroundDem(rows, day(5, 20)).uuid).toBe('area-june');
    expect(pickGroundDem([dem('ctx-june', 'context', day(6, 2))], day(5, 20)).uuid).toBe('ctx-june');
  });

  it('never uses an orthophoto as the ground', () => {
    expect(pickGroundDem([photo('a', 'area', day(6, 8))])).toBeNull();
    expect(pickGroundDem(null)).toBeNull();
  });
});

describe('extentView', () => {
  it('looks at the middle of the extent from far enough to see all of it', () => {
    // About 89 m east-west and 111 m north-south at 37 degrees north.
    const view = extentView([25.0, 37.0, 25.001, 37.001]);
    expect(view.lon).toBeCloseTo(25.0005, 6);
    expect(view.lat).toBeCloseTo(37.0005, 6);
    expect(view.radius).toBeCloseTo(Math.hypot(44.3, 55.5), 0);
  });

  it('keeps a small raster from filling the view edge to edge', () => {
    expect(extentView([25, 37, 25, 37]).radius).toBe(25);
  });
});

describe('shallowestLevel', () => {
  it('is three levels above the raster\'s own minimum zoom, never below 0, and 0 when unknown', () => {
    expect(shallowestLevel({ file_metadata: { min_zoom: 22 } })).toBe(19);
    expect(shallowestLevel({ file_metadata: { min_zoom: 2 } })).toBe(0);
    expect(shallowestLevel({ file_metadata: { min_zoom: null } })).toBe(0);
    expect(shallowestLevel({ file_metadata: { min_zoom: '18' } })).toBe(0);
    expect(shallowestLevel(null)).toBe(0);
  });
});

describe('terrainFill and flatHeights', () => {
  it('fills with the DEM\'s lowest value, or 0 without one', () => {
    expect(terrainFill({ file_metadata: { value_min: -2.56 } })).toBe(-2.56);
    expect(terrainFill({ file_metadata: { value_min: 'nan' } })).toBe(0);
    expect(terrainFill(null)).toBe(0);
    expect([...flatHeights(2, 3)]).toEqual([3, 3, 3, 3]);
  });
});

describe('pickGroundDems', () => {
  const dem = (uuid, area, level, at) => ({ uuid, area, level, at, file_metadata: { band_count: 1 } });
  it('one DEM per area, each chosen as pickGroundDem would', () => {
    const rows = [dem('k-old', 'kavos', 'area', 1), dem('k-new', 'kavos', 'area', 2), dem('d', 'dhask', 'area', 1),
      { uuid: 'photo', area: 'kavos', level: 'area', at: 3, file_metadata: { band_count: 4 } }];
    expect(pickGroundDems(rows).map((r) => r.uuid).sort()).toEqual(['d', 'k-new']);
    expect(pickGroundDems(rows, 1).map((r) => r.uuid).sort()).toEqual(['d', 'k-old']);
  });
  it('one for the map of a single area, and none without DEMs', () => {
    expect(pickGroundDems([dem('a', 'kavos', 'area', 1), dem('c', 'kavos', 'context', 1)]).map((r) => r.uuid)).toEqual(['a']);
    expect(pickGroundDems([])).toEqual([]);
    expect(pickGroundDems(null)).toEqual([]);
  });
});

describe('mergedTileHeights', () => {
  const N = 2;
  const extent = [0.05, 0.05, 0.2, 0.2];
  const source = (heights) => ({ extent, maxZoom: 12, load: async () => Float32Array.from(heights) });
  it('takes each sample from the first source that has one, then the fill', async () => {
    const tile = { x: 512, y: 511, level: 10 };
    const heights = await mergedTileHeights(tile, [source([1, NaN, NaN, NaN]), source([9, 2, NaN, 9])], { fill: -5, n: N });
    expect([...heights]).toEqual([1, 2, -5, 9]);
  });
  it('is the fill where no source covers the tile', async () => {
    expect([...await mergedTileHeights({ x: 600, y: 511, level: 10 }, [source([1, 1, 1, 1])], { fill: -5, n: N })]).toEqual([-5, -5, -5, -5]);
    expect([...await mergedTileHeights({ x: 512, y: 511, level: 10 }, [], { fill: 3, n: N })]).toEqual([3, 3, 3, 3]);
  });
});

