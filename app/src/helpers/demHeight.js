/**
 * demHeight.js — #111
 *
 * Heights for drawn vertices from a site DEM. In the geometry editor a vertex
 * tapped on the map has no elevation; this reads one from the DEM the user
 * has switched on in the raster panel, so the height always comes from the
 * surface they can see (and of the date they chose with the slider: an
 * opening polygon wants the surface before the context was dug, a closing
 * one the surface after).
 *
 * The heights come from the same Terrarium tiles the 3D map makes its ground
 * from (helpers/rasterTerrain.js): 65 x 65 samples per tile whose outer
 * samples lie on the tile's edges, about 4 mm steps, at the DEM's deepest
 * zoom. Between samples the height is interpolated bilinearly; next to a
 * no-data sample the nearest sample is used; with no data at all there is no
 * height. Heights are used as they are in the file: the DEMs and the recorded
 * points share one height system (orthometric, the geoid), so nothing is
 * converted.
 *
 * Pure: the tile loading (`loadHeights`) and lon/lat conversion (`toLonLat`)
 * are injected. A vertex is never given a guessed height — where no DEM that
 * is switched on has a value, the answer is null.
 */
import { geometryExtent, rasterKind, rasterMaxZoom } from './raster';
import { mapRasterOrder } from './rasterLayers';
import { TERRAIN_SAMPLES } from './rasterTerrain';

/**
 * The DEMs to read from: elevation rasters that are switched on and have a
 * footprint, topmost on the map first (mapRasterOrder is bottom first).
 */
export function shownDems(rows, shown) {
  const dems = (rows || []).filter(row =>
    shown?.has(row.uuid) && rasterKind(row) === 'elevation' && geometryExtent(row.geom));
  return mapRasterOrder(dems).reverse();
}

/**
 * The XYZ (Web Mercator) tile at zoom `z` holding [lon, lat], and the point's
 * place in that tile's n x n sample grid, whose samples lie at i / (n - 1)
 * across the tile (edges included).
 */
export function tileSample(lon, lat, z, n = TERRAIN_SAMPLES) {
  const scale = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  const gx = ((lon + 180) / 360) * scale;
  const gy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
  const x = Math.floor(gx);
  const y = Math.floor(gy);
  return { x, y, col: (gx - x) * (n - 1), row: (gy - y) * (n - 1) };
}

/**
 * The height at (col, row) in an n x n grid of heights (row by row from the
 * north; NaN = no data): bilinear when all four surrounding samples have
 * data, else the nearest sample if it has, else null.
 */
export function sampleHeights(heights, n, col, row) {
  const at = (c, r) => heights[r * n + c];
  const c0 = Math.min(Math.max(Math.floor(col), 0), n - 2);
  const r0 = Math.min(Math.max(Math.floor(row), 0), n - 2);
  const tc = Math.min(Math.max(col - c0, 0), 1);
  const tr = Math.min(Math.max(row - r0, 0), 1);
  const q = [at(c0, r0), at(c0 + 1, r0), at(c0, r0 + 1), at(c0 + 1, r0 + 1)];
  if (q.every(Number.isFinite)) {
    const top = q[0] + (q[1] - q[0]) * tc;
    const bottom = q[2] + (q[3] - q[2]) * tc;
    return top + (bottom - top) * tr;
  }
  const near = at(Math.round(c0 + tc), Math.round(r0 + tr));
  return Number.isFinite(near) ? near : null;
}

const inExtent = ([x, y], [minX, minY, maxX, maxY]) => x >= minX && x <= maxX && y >= minY && y <= maxY;

/**
 * The DEM height at a point `xy` (EPSG:32635), from the first of `dems`
 * (topmost first, as shownDems gives them) that has a value there:
 * `{ z, dem }` with z rounded to the millimetre, or null.
 *
 *   toLonLat([x, y])            → [lon, lat]
 *   loadHeights(dem, z, x, y)   → the tile's n x n heights (NaN = no data), or null
 */
export async function demHeightAt(xy, dems, { toLonLat, loadHeights, n = TERRAIN_SAMPLES }) {
  const [lon, lat] = toLonLat(xy);
  for (const dem of dems || []) {
    const extent = geometryExtent(dem.geom);
    if (!extent || !inExtent(xy, extent)) continue;
    const zoom = rasterMaxZoom(dem);
    const { x, y, col, row } = tileSample(lon, lat, zoom, n);
    const heights = await loadHeights(dem, zoom, x, y);
    if (!heights) continue;
    const h = sampleHeights(heights, n, col, row);
    if (h !== null) return { z: Math.round(h * 1000) / 1000, dem };
  }
  return null;
}

/**
 * DEM heights for the vertices without an elevation. Returns
 * `{ heights, missed, from }`: `heights` maps each vertex object that got a
 * height to it (keyed by object, so the caller can apply them to a list that
 * changed meanwhile), `missed` counts those that got none, and `from` lists
 * the DEMs used. `lookup(xy)` is demHeightAt with its DEMs bound.
 */
export async function demHeightsForMissing(vertices, lookup) {
  const heights = new Map();
  const from = new Set();
  let missed = 0;
  for (const v of vertices) {
    if (Number.isFinite(v.z)) continue;
    const found = await lookup([v.x, v.y]);
    if (found) {
      heights.set(v, found.z);
      from.add(found.dem);
    } else {
      missed += 1;
    }
  }
  return { heights, missed, from: [...from] };
}
