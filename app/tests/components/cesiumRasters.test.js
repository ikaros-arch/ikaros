/**
 * #83: the Cesium objects for site rasters. Cesium itself is replaced by a
 * stand-in that records what it was asked to build, so what is checked is
 * what goes into Cesium and which requests are made, not Cesium's drawing.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createClipping, createOrthoLayer, createSiteTerrain, fetchWithToken, syncImageryLayers,
} from '../../src/components/sheets/excavation/map/cesiumRasters';

const UUID = '6aaa92f8-154f-4d9b-bdab-2eaf74357f83';
const BASE = 'https://host/rasters';

/** Just enough Cesium: each class keeps its options. */
const fakeCesium = (supported = true) => {
  const kept = (name) => class { constructor(options) { this.kind = name; this.options = options; } };
  return {
    CustomHeightmapTerrainProvider: kept('terrain'),
    WebMercatorTilingScheme: kept('webmercator'),
    UrlTemplateImageryProvider: kept('imagery'),
    ImageryLayer: class { constructor(provider) { this.provider = provider; } },
    Resource: kept('resource'),
    // Cesium's loader: here it only hands back what it was asked to load.
    ImageryProvider: { loadImage: vi.fn(async (provider, resource) => ({ loadedBy: 'cesium', resource })) },
    Rectangle: { fromDegrees: (...degrees) => ({ degrees }) },
    Cartesian3: { fromDegreesArray: (flat) => ({ flat }) },
    ClippingPolygon: kept('polygon'),
    ClippingPolygonCollection: Object.assign(kept('clipping'), { isSupported: () => supported }),
  };
};

const reply = (status, body = 'png') => ({ status, ok: status >= 200 && status < 300, blob: async () => body });

/** RGBA of an n x n Terrarium tile of one height (TiTiler's encoding). */
const terrarium = (n, h) => {
  const v = h + 32768;
  return Uint8ClampedArray.from({ length: n * n * 4 }, (_, k) => [Math.floor(v / 256), Math.floor(v % 256), Math.floor((v * 256) % 256), 255][k % 4]);
};

describe('fetchWithToken', () => {
  it('sends the token, and on 401 asks for a fresh one and tries once more', async () => {
    const getToken = vi.fn(async (force) => (force ? 'fresh' : 'old'));
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply(401))
      .mockResolvedValueOnce(reply(200));
    const response = await fetchWithToken('u', { getToken, fetchImpl });
    expect(response.ok).toBe(true);
    expect(fetchImpl.mock.calls.map((c) => c[1].headers.Authorization)).toEqual(['Bearer old', 'Bearer fresh']);
  });

  it('gives null for a tile with no data, and throws with the status otherwise', async () => {
    expect(await fetchWithToken('u', { getToken: async () => 't', fetchImpl: async () => reply(404) })).toBeNull();
    await expect(fetchWithToken('u', { getToken: async () => 't', fetchImpl: async () => reply(503) }))
      .rejects.toMatchObject({ status: 503 });
    const twice = vi.fn(async () => reply(401));
    await expect(fetchWithToken('u', { getToken: async () => 't', fetchImpl: twice })).rejects.toMatchObject({ status: 401 });
    expect(twice).toHaveBeenCalledTimes(2);
  });
});

describe('createSiteTerrain', () => {
  // A DEM over Keros, deepest tiles at zoom 22.
  const DEM = { uuid: UUID, file_metadata: { band_count: 1, value_min: -2.5, min_zoom: 18, max_zoom: 22 } };
  const extent = [25.6060, 36.8869, 25.6067, 36.8873];
  // The zoom-22 tile holding the middle of the extent.
  const tileAt = (z, lon, lat) => {
    const n = 2 ** z;
    const r = (lat * Math.PI) / 180;
    return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
  };
  const [x22, y22] = tileAt(22, 25.60635, 36.8871);

  const build = (fetchImpl, onError = vi.fn()) => {
    const decode = vi.fn(async () => ({ rgba: terrarium(65, 12.5), width: 65 }));
    const provider = createSiteTerrain(fakeCesium(), [{ row: DEM, extent }], {
      baseUrl: BASE, getToken: async () => 'tok', onError, fetchImpl, decode,
    });
    return { provider, callback: provider.options.callback, decode, onError };
  };

  it('is a 65 x 65 heightmap on the Web Mercator grid', () => {
    const { provider } = build(vi.fn());
    expect(provider.options).toMatchObject({ width: 65, height: 65 });
    expect(provider.options.tilingScheme.kind).toBe('webmercator');
  });

  it('asks TiTiler for the Terrarium tile with the token and decodes its heights', async () => {
    const fetchImpl = vi.fn(async () => reply(200));
    const { callback } = build(fetchImpl);
    const heights = await callback(x22, y22, 22);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/${UUID}/tiles/22/${x22}/${y22}?algorithm=terrarium&format=png&tilesize=64&buffer=0.5`);
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    expect(heights).toHaveLength(65 * 65);
    expect(heights[0]).toBeCloseTo(12.5, 2);
  });

  it('asks nothing for a tile far above the DEM\'s own zoom levels, where TiTiler cannot make one', async () => {
    const fetchImpl = vi.fn(async () => reply(200));
    const { callback } = build(fetchImpl);
    const [x14, y14] = tileAt(14, 25.60635, 36.8871);
    expect((await callback(x14, y14, 14))[0]).toBe(-2.5);
    expect(fetchImpl).not.toHaveBeenCalled();
    const [x15, y15] = tileAt(15, 25.60635, 36.8871);
    await callback(x15, y15, 15);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('asks nothing for a tile away from the DEM, and gives it the DEM\'s lowest height', async () => {
    const fetchImpl = vi.fn();
    const { callback } = build(fetchImpl);
    const heights = await callback(x22 + 50, y22, 22);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(heights[0]).toBe(-2.5);
  });

  it('asks once for the deepest tile, however many deeper tiles are cut from it', async () => {
    const fetchImpl = vi.fn(async () => reply(200));
    const { callback } = build(fetchImpl);
    await callback(x22 * 4 + 1, y22 * 4 + 2, 24);
    await callback(x22 * 4 + 2, y22 * 4 + 1, 24);
    await callback(x22 * 2, y22 * 2, 23);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toContain(`/tiles/22/${x22}/${y22}?`);
  });

  it('makes a failed tile flat, says why once per failure, and does not report a missing one', async () => {
    const fetchImpl = vi.fn(async () => reply(503));
    const { callback, onError } = build(fetchImpl);
    const heights = await callback(x22, y22 + 1, 21 + 1);
    expect(heights[0]).toBe(-2.5);
    expect(onError).toHaveBeenCalledWith(503);
    const missing = build(vi.fn(async () => reply(404)));
    await missing.callback(x22, y22, 22);
    expect(missing.onError).not.toHaveBeenCalled();
  });

  it('takes each sample from the first DEM that has one, then the next, and fills the rest', async () => {
    // Two DEMs over the same tile: the first has data only in its top row of samples.
    const OTHER = { uuid: 'other-dem', file_metadata: { band_count: 1, value_min: -9, min_zoom: 18, max_zoom: 22 } };
    const firstRgba = terrarium(65, 20);
    for (let p = 65 * 4; p < firstRgba.length; p += 4) firstRgba[p + 3] = 0;   // transparent below the first row
    const decode = vi.fn()
      .mockResolvedValueOnce({ rgba: firstRgba, width: 65 })
      .mockResolvedValueOnce({ rgba: terrarium(65, 5), width: 65 });
    const fetchImpl = vi.fn(async () => reply(200));
    const provider = createSiteTerrain(fakeCesium(), [{ row: DEM, extent }, { row: OTHER, extent }], {
      baseUrl: BASE, getToken: async () => 't', fetchImpl, decode,
    });
    const heights = await provider.options.callback(x22, y22, 22);
    expect(fetchImpl.mock.calls.map((c) => c[0].split('/')[4])).toEqual([UUID, 'other-dem']);
    expect(heights[0]).toBeCloseTo(20, 2);          // the first DEM's
    expect(heights[65 * 10]).toBeCloseTo(5, 2);     // the second DEM's, where the first has none
    // Away from both, the lowest of their lowest heights.
    expect((await provider.options.callback(x22 + 50, y22, 22))[0]).toBe(-9);
  });

  it('refuses a tile of the wrong size rather than reading it skewed', async () => {
    const fetchImpl = vi.fn(async () => reply(200));
    const onError = vi.fn();
    const provider = createSiteTerrain(fakeCesium(), [{ row: DEM, extent }], {
      baseUrl: BASE, getToken: async () => 't', onError, fetchImpl,
      decode: async () => ({ rgba: terrarium(64, 1), width: 64 }),
    });
    const heights = await provider.options.callback(x22, y22, 22);
    expect(heights[0]).toBe(-2.5);
    expect(onError).toHaveBeenCalledWith(0);
  });
});

describe('createOrthoLayer', () => {
  const ORTHO = { uuid: UUID, file_metadata: { band_count: 4, min_zoom: 22, max_zoom: 23 } };

  it('draws the orthophoto\'s own tiles, only inside its extent, to its deepest level', () => {
    const layer = createOrthoLayer(fakeCesium(), ORTHO, { baseUrl: BASE, getToken: async () => 't', extent: [1, 2, 3, 4] });
    expect(layer.provider.options).toMatchObject({
      url: `${BASE}/${UUID}/tiles/{z}/{x}/{y}?tilesize=512`, tileWidth: 512, tileHeight: 512, minimumLevel: 19, maximumLevel: 23,
      rectangle: { degrees: [1, 2, 3, 4] },
    });
  });

  it('has Cesium\'s own loader fetch each tile, with the token as a header: a picture made here would be drawn upside down', async () => {
    const Cesium = fakeCesium();
    const layer = createOrthoLayer(Cesium, ORTHO, { baseUrl: BASE, getToken: async () => 'tok', extent: [1, 2, 3, 4] });
    const image = await layer.provider.requestImage(5, 6, 7);
    expect(image.loadedBy).toBe('cesium');
    expect(Cesium.ImageryProvider.loadImage.mock.calls[0][0]).toBe(layer.provider);
    expect(image.resource.options).toMatchObject({
      url: `${BASE}/${UUID}/tiles/7/5/6?tilesize=512`, headers: { Authorization: 'Bearer tok' }, retryAttempts: 1,
    });
  });

  it('tries once more with a fresh token when the token has run out, and not for other failures', async () => {
    const getToken = vi.fn(async (force) => (force ? 'fresh' : 'old'));
    const layer = createOrthoLayer(fakeCesium(), ORTHO, { baseUrl: BASE, getToken, extent: [1, 2, 3, 4] });
    const { resource } = await layer.provider.requestImage(1, 1, 1);
    const failed = { headers: { Authorization: 'Bearer old' } };
    expect(await resource.options.retryCallback(failed, { statusCode: 401 })).toBe(true);
    expect(failed.headers.Authorization).toBe('Bearer fresh');
    expect(await resource.options.retryCallback(failed, { statusCode: 503 })).toBe(false);
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it('fails a tile with no data quietly, and reports any other failure', async () => {
    const onError = vi.fn();
    const Cesium = fakeCesium();
    const layer = createOrthoLayer(Cesium, ORTHO, { baseUrl: BASE, getToken: async () => 't', extent: [1, 2, 3, 4], onError });
    Cesium.ImageryProvider.loadImage.mockRejectedValueOnce({ statusCode: 404 });
    await expect(layer.provider.requestImage(1, 1, 1)).rejects.toMatchObject({ statusCode: 404 });
    expect(onError).not.toHaveBeenCalled();
    Cesium.ImageryProvider.loadImage.mockRejectedValueOnce({ statusCode: 403 });
    await expect(layer.provider.requestImage(1, 1, 1)).rejects.toMatchObject({ statusCode: 403 });
    Cesium.ImageryProvider.loadImage.mockRejectedValueOnce(new Error('network'));
    await expect(layer.provider.requestImage(1, 1, 1)).rejects.toThrow('network');
    expect(onError.mock.calls).toEqual([[403], [0]]);
  });
});

describe('createClipping', () => {
  const polygons = [
    [[[0, 0], [1, 0], [1, 1], [0, 0]], [[0.2, 0.1], [0.4, 0.1], [0.4, 0.2], [0.2, 0.1]]],
    [[[5, 5], [6, 5], [6, 6], [5, 5]]],
  ];

  it('makes one clipping polygon per footprint polygon, with its holes, without the repeated closing point', () => {
    const clipping = createClipping(fakeCesium(), {}, polygons);
    expect(clipping.options.inverse).toBe(false);
    expect(clipping.options.polygons).toHaveLength(2);
    expect(clipping.options.polygons[0].options.positions).toEqual({ flat: [0, 0, 1, 0, 1, 1] });
    expect(clipping.options.polygons[0].options.holes).toEqual([{ flat: [0.2, 0.1, 0.4, 0.1, 0.4, 0.2] }]);
    expect(clipping.options.polygons[1].options.holes).toEqual([]);
  });

  it('clips the outside instead when asked', () => {
    expect(createClipping(fakeCesium(), {}, polygons, { inverse: true }).options.inverse).toBe(true);
  });

  it('is null where the browser cannot clip', () => {
    expect(createClipping(fakeCesium(false), {}, polygons)).toBeNull();
  });
});

describe('syncImageryLayers', () => {
  const collection = () => {
    const list = ['background'];
    return {
      list,
      add: (layer) => list.push(layer),
      remove: (layer) => list.splice(list.indexOf(layer), 1),
      raiseToTop: (layer) => { list.splice(list.indexOf(layer), 1); list.push(layer); },
    };
  };
  const make = (row) => ({ id: row.uuid });
  const ids = (c) => c.list.map((l) => l.id ?? l);

  it('adds the rasters switched on above the background, bottom first, with the opacity', () => {
    const c = collection();
    const layers = new Map();
    syncImageryLayers(c, layers, [{ uuid: 'a' }, { uuid: 'b' }], make, 0.5);
    expect(ids(c)).toEqual(['background', 'a', 'b']);
    expect(c.list[1].alpha).toBe(0.5);
  });

  it('keeps the layers already there, removes the ones switched off, and re-stacks', () => {
    const c = collection();
    const layers = new Map();
    syncImageryLayers(c, layers, [{ uuid: 'a' }, { uuid: 'b' }], make);
    const kept = layers.get('b');
    const create = vi.fn(make);
    syncImageryLayers(c, layers, [{ uuid: 'c' }, { uuid: 'b' }], create, 0.8);
    expect(ids(c)).toEqual(['background', 'c', 'b']);
    expect(layers.get('b')).toBe(kept);
    expect(create.mock.calls.map((call) => call[0].uuid)).toEqual(['c']);
    expect([...layers.keys()].sort()).toEqual(['b', 'c']);
    expect(kept.alpha).toBe(0.8);
  });

  it('leaves out a raster that cannot be made', () => {
    const c = collection();
    syncImageryLayers(c, new Map(), [{ uuid: 'a' }], () => null);
    expect(ids(c)).toEqual(['background']);
  });
});
