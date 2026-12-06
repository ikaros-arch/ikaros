/**
 * #70: how a raster record is drawn on a map, decided from the record alone.
 * The metadata shapes are the ones the ingest worker writes (#67); the two
 * `REAL_*` rows are copied from records on the server.
 */
import { proxyAccepts } from '../fixtures/rasterProxy';
import { describe, it, expect, vi } from 'vitest';
import {
  GRID_MAX_ZOOM, TILE_SIZE, geometryExtent, makeTileLoader, rasterKind, rasterMapState,
  rasterMaxZoom, rasterTileUrl, renderModes, renderParams, tileErrorMessage,
} from '../../src/helpers/raster';

const UUID = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';
const REAL_ORTHO = {
  nodata: null, max_zoom: 24, min_zoom: 24, warnings: [], width_px: 6698, data_type: 'uint8', height_px: 6591,
  value_max: null, value_min: null, band_count: 4, pixel_size: 0.0002823154490791, source_crs: 'EPSG:32630',
};
const DEM = { band_count: 1, data_type: 'float32', value_min: 12.5, value_max: 203.25, max_zoom: 22, min_zoom: 16 };
const row = (file_metadata, extra = {}) => ({ uuid: UUID, status_text_value: 'ready', file_metadata, ...extra });
const asObject = (pairs) => Object.fromEntries(pairs);
const SQUARE = { type: 'MultiPolygon', coordinates: [[[[10, 20], [30, 20], [30, 50], [10, 50], [10, 20]]]] };

describe('rasterKind', () => {
  it('goes by the bands in the file: one is elevation, more is an image', () => {
    expect(rasterKind(row(DEM))).toBe('elevation');
    expect(rasterKind(row(REAL_ORTHO))).toBe('image');
    expect(rasterKind(row({ band_count: 3 }))).toBe('image');
  });

  it('believes the file over the record: a photo on a record marked DEM is an image', () => {
    expect(rasterKind(row(REAL_ORTHO, { raster_type_text: 'DEM' }))).toBe('image');
    expect(rasterKind(row(DEM, { raster_type_text: 'Orthophoto' }))).toBe('elevation');
  });

  it('falls back on the raster type while the file has not been read', () => {
    expect(rasterKind({ uuid: UUID, file_metadata: null, raster_type_text: 'DEM' })).toBe('elevation');
    expect(rasterKind({ uuid: UUID, file_metadata: null, raster_type_text: 'Orthophoto' })).toBe('image');
    expect(rasterKind({ uuid: UUID })).toBe('image');
    expect(rasterKind(null)).toBe('image');
  });
});

describe('renderModes and renderParams', () => {
  it('an image has one way of being drawn and needs only the tile size', () => {
    expect(renderModes(row(REAL_ORTHO)).map((m) => m.key)).toEqual(['image']);
    expect(renderParams(row(REAL_ORTHO))).toEqual([['tilesize', String(TILE_SIZE)]]);
  });

  it('a DEM is stretched between its stored minimum and maximum and coloured', () => {
    expect(renderModes(row(DEM)).map((m) => m.key)).toEqual(['relief', 'hillshade']);
    expect(asObject(renderParams(row(DEM)))).toEqual({ tilesize: '512', rescale: '12.5,203.25', colormap_name: 'terrain' });
  });

  it('keeps a negative minimum (below sea level) as it is', () => {
    expect(asObject(renderParams(row({ ...DEM, value_min: -3.5, value_max: 0 }))).rescale).toBe('-3.5,0');
  });

  it('does not invent a stretch when the statistics are missing or flat', () => {
    for (const m of [{ band_count: 1 }, { ...DEM, value_min: null }, { ...DEM, value_min: 5, value_max: 5 }, { ...DEM, value_max: 'high' }]) {
      const params = asObject(renderParams(row(m)));
      expect(params.rescale).toBeUndefined();
      expect(params.colormap_name).toBeUndefined();
    }
  });

  it('draws a DEM as hillshade on request, with the buffer that hides tile seams', () => {
    expect(asObject(renderParams(row(DEM), 'hillshade'))).toEqual({ tilesize: '512', algorithm: 'hillshade', buffer: '3' });
  });

  it('ignores a mode the raster does not have', () => {
    expect(renderParams(row(REAL_ORTHO), 'hillshade')).toEqual(renderParams(row(REAL_ORTHO)));
    expect(renderParams(row(DEM), 'image')).toEqual(renderParams(row(DEM), 'relief'));
  });

  it('picks the first three bands of a multispectral image', () => {
    expect(renderParams(row({ band_count: 6 }))).toEqual([['tilesize', '512'], ['bidx', '1'], ['bidx', '2'], ['bidx', '3']]);
    expect(renderParams(row({ band_count: 4 })).some(([name]) => name === 'bidx')).toBe(false);
  });
});

describe('rasterTileUrl', () => {
  // The proxy's whitelist, read from scripts/nginx/default.conf ($raster_args_ok).
  const PROXY_ACCEPTS = proxyAccepts();

  it('builds the XYZ template under /rasters/<uuid>/tiles/', () => {
    expect(rasterTileUrl({ uuid: UUID, baseUrl: 'https://host/rasters/', params: [['tilesize', '512']] }))
      .toBe(`https://host/rasters/${UUID}/tiles/{z}/{x}/{y}?tilesize=512`);
    expect(rasterTileUrl({ uuid: UUID, baseUrl: 'https://host/rasters' })).toBe(`https://host/rasters/${UUID}/tiles/{z}/{x}/{y}`);
  });

  it('every query this module produces is one the proxy lets through', () => {
    const cases = [
      [row(REAL_ORTHO), null], [row(DEM), 'relief'], [row(DEM), 'hillshade'],
      [row({ ...DEM, value_min: -3.5, value_max: 1e-7 }), 'relief'], [row({ band_count: 6 }), null],
    ];
    for (const [r, mode] of cases) {
      const query = rasterTileUrl({ uuid: UUID, baseUrl: 'x', params: renderParams(r, mode) }).split('?')[1];
      expect(query).toMatch(PROXY_ACCEPTS);
    }
  });

  it('refuses a value the proxy would reject, and a raster without a uuid', () => {
    expect(() => rasterTileUrl({ uuid: UUID, baseUrl: 'x', params: [['rescale', '0,1&url=/etc/passwd']] })).toThrow(/refused by the proxy/);
    expect(() => rasterTileUrl({ uuid: UUID, baseUrl: 'x', params: [['colormap_name', 'a b']] })).toThrow();
    expect(() => rasterTileUrl({ uuid: null, baseUrl: 'x' })).toThrow(/no uuid/);
  });
});

describe('rasterMaxZoom', () => {
  it('uses the stored maximum, within the grid', () => {
    expect(rasterMaxZoom(row(DEM))).toBe(22);
    expect(rasterMaxZoom(row({ max_zoom: 31 }))).toBe(GRID_MAX_ZOOM);
    expect(rasterMaxZoom(row({ max_zoom: -2 }))).toBe(0);
  });

  it('falls back to the end of the grid when it is unknown', () => {
    expect(rasterMaxZoom(row({}))).toBe(GRID_MAX_ZOOM);
    expect(rasterMaxZoom(row({ max_zoom: null }))).toBe(GRID_MAX_ZOOM);
    expect(rasterMaxZoom(null)).toBe(GRID_MAX_ZOOM);
  });
});

describe('geometryExtent', () => {
  it('finds the bounds of a footprint, as an object or as text', () => {
    expect(geometryExtent(SQUARE)).toEqual([10, 20, 30, 50]);
    expect(geometryExtent(JSON.stringify(SQUARE))).toEqual([10, 20, 30, 50]);
  });

  it('covers every part of a multi-part footprint and a geometry collection', () => {
    const two = { type: 'MultiPolygon', coordinates: [SQUARE.coordinates[0], [[[100, -5], [110, -5], [110, 0], [100, -5]]]] };
    expect(geometryExtent(two)).toEqual([10, -5, 110, 50]);
    expect(geometryExtent({ type: 'GeometryCollection', geometries: [SQUARE, { type: 'Point', coordinates: [-1, 60] }] }))
      .toEqual([-1, 20, 30, 60]);
  });

  it('is null when there is nothing to measure', () => {
    for (const g of [null, undefined, '', 'not json', {}, { type: 'Polygon', coordinates: [] }, { type: 'Point', coordinates: [NaN, 1] }]) {
      expect(geometryExtent(g)).toBeNull();
    }
  });
});

describe('rasterMapState', () => {
  it('is ready for a ready record with a footprint', () => {
    expect(rasterMapState(row(REAL_ORTHO, { geom: SQUARE }))).toEqual({ ready: true });
  });

  it('explains each state that has no map yet', () => {
    const say = (status, extra) => rasterMapState({ uuid: UUID, status_text_value: status, ...extra });
    expect(say(null).message).toMatch(/no file yet/);
    expect(say('uploading').message).toMatch(/still being uploaded/);
    expect(say('uploaded').message).toMatch(/waiting to be converted/);
    expect(say('processing').message).toMatch(/being converted/);
    expect(rasterMapState(null).message).toMatch(/Loading/);
    for (const s of [null, 'uploading', 'uploaded', 'processing']) expect(say(s)).toMatchObject({ ready: false, severity: 'info' });
  });

  it('gives the reason a file failed', () => {
    const state = rasterMapState({ uuid: UUID, status_text_value: 'failed', processing_error: 'This TIFF has no georeferencing.' });
    expect(state).toMatchObject({ ready: false, severity: 'error' });
    expect(state.message).toMatch(/could not be processed\. This TIFF has no georeferencing\.$/);
  });

  it('does not offer a map for a ready record whose footprint is missing', () => {
    const state = rasterMapState(row(REAL_ORTHO, { geom: null }));
    expect(state).toMatchObject({ ready: false, severity: 'warning' });
    expect(state.message).toMatch(/position was not recorded/);
  });
});

describe('tileErrorMessage', () => {
  it('tells the causes apart', () => {
    expect(tileErrorMessage(401)).toMatch(/login was not accepted/);
    expect(tileErrorMessage(403)).toMatch(/login was not accepted/);
    expect(tileErrorMessage(503)).toMatch(/raster service is not running/);
    expect(tileErrorMessage(400)).toMatch(/refused the drawing settings/);
    expect(tileErrorMessage(0)).toMatch(/no connection/);
    expect(tileErrorMessage(500)).toMatch(/answered 500/);
  });
});

describe('makeTileLoader', () => {
  const makeTile = () => {
    const handlers = {};
    const image = {
      src: null,
      addEventListener: vi.fn((name, fn) => { handlers[name] = fn; }),
      removeEventListener: vi.fn((name) => { delete handlers[name]; }),
    };
    return { image, handlers, tile: { setState: vi.fn(), getImage: () => image } };
  };
  const SRC = `https://host/rasters/${UUID}/tiles/20/1/2?tilesize=512`;
  const okResponse = { ok: true, status: 200, blob: async () => 'BLOB' };

  it('fetches the tile with the bearer token and shows it through an object URL', async () => {
    const { tile, image } = makeTile();
    const fetchImpl = vi.fn(async () => okResponse);
    const load = makeTileLoader({
      getToken: async () => 'tok-1', fetchImpl, createObjectURL: (blob) => `blob:${blob}`, revokeObjectURL: vi.fn(),
    });
    await load(tile, SRC);
    expect(fetchImpl).toHaveBeenCalledWith(SRC, { headers: { Authorization: 'Bearer tok-1' } });
    expect(image.src).toBe('blob:BLOB');
    expect(tile.setState).not.toHaveBeenCalled();
  });

  it('asks for the token again for every tile', async () => {
    let n = 0;
    const fetchImpl = vi.fn(async () => okResponse);
    const load = makeTileLoader({ getToken: async () => `tok-${n += 1}`, fetchImpl, createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    await load(makeTile().tile, SRC);
    await load(makeTile().tile, SRC);
    expect(fetchImpl.mock.calls.map(([, init]) => init.headers.Authorization)).toEqual(['Bearer tok-1', 'Bearer tok-2']);
  });

  it('frees the object URL once the image has loaded, and also if it fails to decode', async () => {
    for (const event of ['load', 'error']) {
      const { tile, handlers } = makeTile();
      const revokeObjectURL = vi.fn();
      await makeTileLoader({ getToken: async () => 't', fetchImpl: async () => okResponse, createObjectURL: () => 'blob:1', revokeObjectURL })(tile, SRC);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      handlers[event]();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:1');
      expect(handlers).toEqual({});
    }
  });

  it('marks the tile failed and reports the status when the server refuses it', async () => {
    for (const status of [401, 403, 400, 503]) {
      const { tile, image } = makeTile();
      const onError = vi.fn();
      await makeTileLoader({ getToken: async () => 't', fetchImpl: async () => ({ ok: false, status }), onError })(tile, SRC);
      expect(tile.setState).toHaveBeenCalledWith(3);
      expect(onError).toHaveBeenCalledWith(status);
      expect(image.src).toBeNull();
    }
  });

  it('marks a 404 tile failed without reporting it: an empty tile at the edge is not a fault', async () => {
    const { tile } = makeTile();
    const onError = vi.fn();
    await makeTileLoader({ getToken: async () => 't', fetchImpl: async () => ({ ok: false, status: 404 }), onError })(tile, SRC);
    expect(tile.setState).toHaveBeenCalledWith(3);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a lost connection or a failed token refresh as status 0', async () => {
    const down = async () => { throw new TypeError('NetworkError'); };
    for (const deps of [{ getToken: async () => 't', fetchImpl: down }, { getToken: down, fetchImpl: async () => okResponse }]) {
      const { tile } = makeTile();
      const onError = vi.fn();
      await makeTileLoader({ ...deps, onError })(tile, SRC);
      expect(tile.setState).toHaveBeenCalledWith(3);
      expect(onError).toHaveBeenCalledWith(0);
    }
  });
});
