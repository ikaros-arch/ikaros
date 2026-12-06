/**
 * demHeights.js — #111
 *
 * Loads the DEM tiles helpers/demHeight.js reads heights from: the same
 * Terrarium tiles, through the same proxy and with the same token, as the 3D
 * map's ground (cesiumRasters.js). Each tile is fetched once per loader and
 * kept, so drawing a polygon over one DEM costs a tile or two.
 */
import { decodeTerrarium, fillTileUrl, TERRAIN_SAMPLES, terrainTileUrl } from 'helpers/rasterTerrain';
import { decodePng, fetchWithToken } from './cesiumRasters';

/**
 * `loadHeights(dem, z, x, y)` for demHeightAt: the tile's heights (NaN where
 * the DEM has no data), or null where there is no tile (404). Other failures
 * reject, and are not cached, so a later try asks again.
 */
export function makeDemHeightLoader({
  getToken,
  baseUrl,
  fetchImpl,
  decode = decodePng,
}) {
  const cache = new Map();
  return function loadHeights(dem, z, x, y) {
    const key = `${dem.uuid}/${z}/${x}/${y}`;
    if (!cache.has(key)) {
      const url = fillTileUrl(terrainTileUrl(dem, baseUrl), z, x, y);
      const pending = fetchWithToken(url, { getToken, ...(fetchImpl ? { fetchImpl } : {}) })
        .then(async (response) => {
          if (!response) return null;
          const { rgba } = await decode(await response.blob());
          return decodeTerrarium(rgba, TERRAIN_SAMPLES, Number.NaN);
        });
      pending.catch(() => cache.delete(key));
      cache.set(key, pending);
    }
    return cache.get(key);
  };
}
