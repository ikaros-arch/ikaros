/**
 * The Cesium side of site rasters in the 3D map (#83): a terrain provider
 * made from a DEM, imagery layers from orthophotos, and the clipping that
 * puts them in place of the Google tileset. The decisions (which tiles, which
 * rasters, how heights are encoded) are in helpers/rasterTerrain.js; this
 * only builds Cesium objects around them and does the requests.
 *
 * Every request carries the Keycloak token, as the 2D maps' do (#68): a
 * token that has run out is renewed once and the request repeated.
 */
import { renderParams, rasterMaxZoom, rasterTileUrl } from 'helpers/raster';
import {
  TERRAIN_SAMPLES, decodeTerrarium, fillTileUrl, mergedTileHeights, shallowestLevel, terrainFill, terrainTileUrl,
} from 'helpers/rasterTerrain';

/** The pixels of a PNG as RGBA, untouched: no colour management, no premultiplied alpha. */
export async function decodePng(blob) {
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(bitmap.width, bitmap.height)
    : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return { rgba: context.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width };
}

/**
 * GET a tile with the token. Resolves the response for 2xx, null for 404 (no
 * data there), and throws with `status` for anything else.
 */
export async function fetchWithToken(url, { getToken, fetchImpl = (...a) => fetch(...a) }) {
  let response = await fetchImpl(url, { headers: { Authorization: `Bearer ${await getToken()}` } });
  if (response.status === 401) {
    response = await fetchImpl(url, { headers: { Authorization: `Bearer ${await getToken(true)}` } });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return response;
}

/**
 * The ground from one or more DEMs: `dems` are [{ row, extent }] with each
 * DEM's [west, south, east, north] in degrees, in order of preference where
 * they overlap. Away from all of them the ground is flat at the lowest of
 * their lowest heights. `onError(status)` hears of a tile that could not be
 * had (the ground is then flat there); 404s are not errors.
 */
export function createSiteTerrain(Cesium, dems, {
  baseUrl, getToken, onError = () => {}, fetchImpl, decode = decodePng,
}) {
  const fill = Math.min(...dems.map(({ row }) => terrainFill(row)));
  const sources = dems.map(({ row, extent }) => {
    const template = terrainTileUrl(row, baseUrl);
    const maxZoom = rasterMaxZoom(row);
    const cache = new Map();   // "z/x/y" -> Promise<Float32Array|null>, the deepest level only
    const fetchHeights = async (z, x, y) => {
      try {
        const response = await fetchWithToken(fillTileUrl(template, z, x, y), { getToken, fetchImpl });
        if (!response) return null;
        const { rgba, width } = await decode(await response.blob());
        if (width !== TERRAIN_SAMPLES) throw Object.assign(new Error('unexpected tile size'), { status: 0 });
        // NaN where this DEM has no data, so another DEM (or the fill) can show there.
        return decodeTerrarium(rgba, TERRAIN_SAMPLES, Number.NaN);
      } catch (error) {
        onError(error?.status ?? 0);
        return null;
      }
    };
    const load = (z, x, y) => {
      if (z !== maxZoom) return fetchHeights(z, x, y);
      // Deeper tiles are all cut from these: ask each once.
      const key = `${z}/${x}/${y}`;
      if (!cache.has(key)) {
        if (cache.size > 256) cache.delete(cache.keys().next().value);
        cache.set(key, fetchHeights(z, x, y));
      }
      return cache.get(key);
    };
    return { extent, maxZoom, minLevel: shallowestLevel(row), load };
  });

  return new Cesium.CustomHeightmapTerrainProvider({
    width: TERRAIN_SAMPLES,
    height: TERRAIN_SAMPLES,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    callback: (x, y, level) => mergedTileHeights({ x, y, level }, sources, { fill }),
  });
}

/**
 * A raster as an imagery layer, drawn only inside `extent` (degrees).
 * Tiles are fetched with the token; one that fails is left out.
 */
export function createOrthoLayer(Cesium, row, {
  baseUrl, getToken, extent, onError = () => {},
}) {
  const template = rasterTileUrl({ uuid: row.uuid, baseUrl, params: renderParams(row) });
  const provider = new Cesium.UrlTemplateImageryProvider({
    url: template,
    tileWidth: 512,
    tileHeight: 512,
    // Not from zoom 0: see shallowestLevel. Zoomed further out than this the orthophoto is not drawn.
    minimumLevel: shallowestLevel(row),
    maximumLevel: rasterMaxZoom(row),
    rectangle: Cesium.Rectangle.fromDegrees(...extent),
  });
  // Loaded by Cesium's own image loader, with the token as a header: it hands
  // the picture over the way the globe expects it (flipped for WebGL). A
  // bitmap made here without that flip is drawn upside down within each tile,
  // which shows as patches of the picture in the wrong places.
  provider.requestImage = async (x, y, level) => {
    const resource = new Cesium.Resource({
      url: fillTileUrl(template, level, x, y),
      headers: { Authorization: `Bearer ${await getToken()}` },
      retryAttempts: 1,
      // A token that ran out: once more with a fresh one.
      retryCallback: async (failed, error) => {
        if (error?.statusCode !== 401) return false;
        failed.headers.Authorization = `Bearer ${await getToken(true)}`;
        return true;
      },
    });
    try {
      return await Cesium.ImageryProvider.loadImage(provider, resource);
    } catch (error) {
      // 404 is a tile with no data: Cesium leaves it out. Anything else is worth saying.
      if (error?.statusCode !== 404) onError(error?.statusCode ?? 0);
      throw error;
    }
  };
  return new Cesium.ImageryLayer(provider);
}

/**
 * Clipping polygons from footprints in degrees ([[ring, hole...], ...]):
 * what is inside them is not drawn (the Google tileset, so that it does not
 * cover our ground). `inverse` clips what is outside instead; do not use it on
 * the globe (see CesiumMap: Cesium 1.146 stops rendering). Null where the
 * browser cannot clip (WebGL 1).
 */
export function createClipping(Cesium, scene, polygons, { inverse = false } = {}) {
  if (!Cesium.ClippingPolygonCollection.isSupported(scene)) return null;
  const toCartesian = (ring) => Cesium.Cartesian3.fromDegreesArray(ring.slice(0, -1).flat());
  return new Cesium.ClippingPolygonCollection({
    inverse,
    polygons: polygons.map(([outer, ...holes]) => new Cesium.ClippingPolygon({
      positions: toCartesian(outer),
      holes: holes.map(toCartesian),
    })),
  });
}

/**
 * Keep an imagery layer collection in step with the rasters switched on:
 * `wanted` rows bottom first (mapRasterOrder), `layers` the Map uuid -> layer
 * this function keeps, `create(row)` makes a layer. Layers no longer wanted
 * are removed, new ones added, and all are put in order above the background
 * map (which stays at the bottom). Every layer gets `alpha` for opacity.
 */
export function syncImageryLayers(collection, layers, wanted, create, alpha = 1) {
  const keep = new Set(wanted.map((row) => row.uuid));
  for (const [uuid, layer] of layers) {
    if (!keep.has(uuid)) {
      collection.remove(layer);
      layers.delete(uuid);
    }
  }
  wanted.forEach((row) => {
    if (layers.has(row.uuid)) return;
    const layer = create(row);
    if (!layer) return;
    collection.add(layer);
    layers.set(row.uuid, layer);
  });
  // raiseToTop in drawing order leaves them stacked bottom first, above everything else.
  wanted.forEach((row) => {
    const layer = layers.get(row.uuid);
    if (!layer) return;
    layer.alpha = alpha;
    collection.raiseToTop(layer);
  });
}
