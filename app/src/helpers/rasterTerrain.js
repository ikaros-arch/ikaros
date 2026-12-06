/**
 * Site DEMs as terrain, and orthophotos over them, in the 3D map (#83).
 * Everything here needs no Cesium, no map and no network: the collaborators
 * (loading a tile, turning UTM into longitude/latitude) are passed in.
 *
 * How the terrain is made
 *   TiTiler encodes a DEM tile as a Terrarium PNG (algorithm=terrarium):
 *   height = R*256 + G + B/256 - 32768, so about 4 mm steps. Asked for with
 *   tilesize=64 and buffer=0.5 it returns 65 x 65 pixels whose centres lie ON
 *   the tile's edges, which is exactly the grid of a Cesium heightmap tile, so
 *   neighbouring tiles share their edge samples and the surface has no cracks.
 *   Pixels without data come back transparent and are given `fill`.
 *
 * Heights are used as they are in the file. The recorded geometries are drawn
 * with their stored heights the same way (above the geoid, drawn as if above
 * the ellipsoid), so the two agree; the Google tileset is shifted down by its
 * offset to the same frame. Nothing here converts between datums.
 */
import { rasterKind, rasterTileUrl } from 'helpers/raster';

/** Samples per side of a terrain tile: 64 pixels plus the shared edge. */
export const TERRAIN_SAMPLES = 65;

/** TiTiler's Web Mercator grid ends at zoom 24; deeper terrain tiles are cut from that level. */
const GRID_MAX_ZOOM = 24;

/** How many levels above a raster's own minimum zoom tiles are still asked for. */
const LEVELS_BELOW_MIN_ZOOM = 3;

/**
 * The shallowest level worth asking TiTiler for. Far above a raster's own
 * minimum zoom a tile covers so much ground that TiTiler cannot compute it
 * (a 2 mm orthophoto at zoom 0 fails with "value too large to convert to
 * int"), and the raster would be a speck in it anyway. Three levels above the
 * minimum the whole raster still fits in one or a few tiles. 0 when the
 * minimum is not known.
 */
export function shallowestLevel(row) {
  const min = row?.file_metadata?.min_zoom;
  return Number.isInteger(min) ? Math.max(0, min - LEVELS_BELOW_MIN_ZOOM) : 0;
}

/** The url template of a DEM's terrain tiles ({z}/{x}/{y} still to fill in). */
export function terrainTileUrl(row, baseUrl) {
  return rasterTileUrl({
    uuid: row.uuid,
    baseUrl,
    params: [
      ['algorithm', 'terrarium'],
      // Without it TiTiler sends JPEG for a tile with no transparent pixel, and JPEG ruins the encoding.
      ['format', 'png'],
      ['tilesize', String(TERRAIN_SAMPLES - 1)],
      ['buffer', '0.5'],
    ],
  });
}

/** A url template with one tile's numbers filled in. */
export function fillTileUrl(template, z, x, y) {
  return template.replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

/**
 * Heights from the RGBA pixels of a Terrarium tile (n x n, row by row from
 * the north). A pixel that is not fully opaque has no data and gets `fill`.
 */
export function decodeTerrarium(rgba, n, fill) {
  const heights = new Float32Array(n * n);
  for (let i = 0; i < n * n; i += 1) {
    const p = i * 4;
    heights[i] = rgba[p + 3] === 255 ? rgba[p] * 256 + rgba[p + 1] + rgba[p + 2] / 256 - 32768 : fill;
  }
  return heights;
}

/** [west, south, east, north] in degrees of an XYZ (Web Mercator) tile. */
export function tileBounds(x, y, z) {
  const n = 2 ** z;
  const lon = (column) => (column / n) * 360 - 180;
  const lat = (row) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}

/** Do two [west, south, east, north] boxes share any area? */
export function boxesOverlap(a, b) {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

/**
 * The part of a heightmap tile that a deeper tile covers, resampled to the
 * same grid. `heights` is the ancestor's n x n grid, `depth` how many levels
 * deeper the wanted tile is, (col, row) its place among the 2^depth x 2^depth
 * tiles inside the ancestor. Bilinear, so the surface stays continuous.
 */
export function subsampleHeights(heights, n, depth, col, row) {
  const parts = 2 ** depth;
  const step = (n - 1) / parts;
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j += 1) {
    const sy = row * step + (j * step) / (n - 1);
    const y0 = Math.min(Math.floor(sy), n - 2);
    const fy = sy - y0;
    for (let i = 0; i < n; i += 1) {
      const sx = col * step + (i * step) / (n - 1);
      const x0 = Math.min(Math.floor(sx), n - 2);
      const fx = sx - x0;
      const at = (xx, yy) => heights[yy * n + xx];
      out[j * n + i] = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy)
        + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    }
  }
  return out;
}

/** A tile of one height everywhere. */
export function flatHeights(n, fill) {
  return new Float32Array(n * n).fill(fill);
}

/**
 * The heights of one terrain tile.
 *
 *   extent    the DEM's [west, south, east, north] in degrees
 *   minLevel  the shallowest level to ask for (shallowestLevel); above it the tile is flat
 *   maxZoom   the deepest level the DEM has tiles for (TiTiler's own limit, 24, at most)
 *   fill      the height where there is no DEM
 *   load(z, x, y)  the DEM's heights for a tile, or null where it has none
 *
 * A tile outside the DEM is flat at `fill` and asks nothing. A tile deeper
 * than maxZoom is cut from its ancestor at maxZoom: the DEM has no more
 * detail to give, and TiTiler would only enlarge the same pixels.
 */
export async function terrainTileHeights({ x, y, level }, {
  extent, maxZoom, fill, load, n = TERRAIN_SAMPLES, minLevel = 0,
}) {
  if (level < minLevel || !boxesOverlap(tileBounds(x, y, level), extent)) return flatHeights(n, fill);
  const deepest = Math.min(maxZoom ?? GRID_MAX_ZOOM, GRID_MAX_ZOOM);
  if (level <= deepest) return (await load(level, x, y)) ?? flatHeights(n, fill);
  const depth = level - deepest;
  const ax = Math.floor(x / 2 ** depth);
  const ay = Math.floor(y / 2 ** depth);
  const ancestor = await load(deepest, ax, ay);
  if (!ancestor) return flatHeights(n, fill);
  return subsampleHeights(ancestor, n, depth, x - ax * 2 ** depth, y - ay * 2 ** depth);
}

/** The outer rings and holes of a footprint (GeoJSON Polygon/MultiPolygon, or its text) as polygons of rings. */
export function footprintPolygons(geom) {
  let g = geom;
  if (typeof g === 'string') {
    try { g = JSON.parse(g); } catch { return []; }
  }
  if (g?.type === 'Polygon') return [g.coordinates];
  if (g?.type === 'MultiPolygon') return g.coordinates || [];
  return [];
}

/**
 * A footprint in degrees: { polygons, extent }. `toLonLat([x, y])` turns an
 * EPSG:32635 position into [lon, lat]. Rings with fewer than three points
 * are left out. Null when nothing is left.
 */
export function footprintLonLat(geom, toLonLat) {
  const polygons = footprintPolygons(geom)
    .map((polygon) => (polygon || []).map((ring) => (ring || []).map((p) => toLonLat([p[0], p[1]])))
      .filter((ring) => ring.length >= 4))
    .filter((polygon) => polygon.length);
  if (!polygons.length) return null;
  const points = polygons.flatMap((polygon) => polygon[0]);
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return { polygons, extent: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] };
}

const LEVELS_WIDEST_FIRST = ['area', 'trench', 'context'];
const at = (row) => row.at;
const dated = (row) => row.at !== null && row.at !== undefined;

/**
 * The ONE elevation model the 3D map makes its ground from, as of `asOf`
 * (null: the latest), from the rows of fetchMapRasters: from the widest level
 * there is (the area's covers most), the newest on or before the date; where
 * none of that level has a date, the first listed. Where every DEM is later
 * than the date, the earliest of the widest level: it shows the ground after
 * more was dug away, so recorded geometries stand above it, but that is still
 * closer than the Google tileset. Null when there is none.
 *
 * The other rasters, DEMs included, are drawn over the ground as the 2D maps
 * draw them (useRasterSelection: switches, groups, date slider).
 */
export function pickGroundDem(rows, asOf = null) {
  const list = Array.isArray(rows) ? rows : [];
  const models = (level) => list.filter((row) => row.level === level && rasterKind(row) === 'elevation');
  for (const level of LEVELS_WIDEST_FIRST) {
    const found = models(level);
    if (!found.length) continue;
    if (!found.some(dated)) return found[0];
    const inTime = found.filter((row) => dated(row) && (asOf === null || at(row) <= asOf)).sort((a, b) => b.at - a.at);
    if (inTime.length) return inTime[0];
  }
  for (const level of LEVELS_WIDEST_FIRST) {
    const [earliest] = models(level).filter(dated).sort((a, b) => a.at - b.at);
    if (earliest) return earliest;
  }
  return null;
}

/**
 * The DEMs the 3D map makes its ground from: one per area (pickGroundDem
 * within each), so a map spanning several areas (the /Map page) has ground
 * in all of them. On the map of one area, trench or context this is the one
 * pickGroundDem would choose.
 */
export function pickGroundDems(rows, asOf = null) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => rasterKind(row) === 'elevation');
  const areas = [...new Set(list.map((row) => row.area ?? null))];
  return areas.map((area) => pickGroundDem(list.filter((row) => (row.area ?? null) === area), asOf)).filter(Boolean);
}

/**
 * One tile's heights from several DEMs: where they overlap, the first that
 * has a value at a sample wins; where none has, `fill`. `sources` are
 * { extent, maxZoom, minLevel, load } as terrainTileHeights takes them.
 */
export async function mergedTileHeights(tile, sources, { fill, n = TERRAIN_SAMPLES }) {
  const own = await Promise.all(sources.map((source) => terrainTileHeights(tile, { ...source, fill: Number.NaN, n })));
  const out = new Float32Array(n * n);
  for (let i = 0; i < n * n; i += 1) {
    let value = fill;
    for (const heights of own) {
      if (!Number.isNaN(heights[i])) { value = heights[i]; break; }
    }
    out[i] = value;
  }
  return out;
}

/**
 * Where the camera should look to see a [west, south, east, north] extent:
 * its centre and a radius in metres (25 m at least, so a small raster is not
 * filled edge to edge).
 */
export function extentView(extent) {
  const [w, s, e, n] = extent;
  const lat = (s + n) / 2;
  const halfLat = ((n - s) / 2) * 111000;
  const halfLon = ((e - w) / 2) * 111000 * Math.cos((lat * Math.PI) / 180);
  return { lon: (w + e) / 2, lat, radius: Math.max(Math.hypot(halfLon, halfLat), 25) };
}

/** The height to give the ground where a DEM has no data: its lowest value, else 0. */
export function terrainFill(row) {
  const min = row?.file_metadata?.value_min;
  return typeof min === 'number' && Number.isFinite(min) ? min : 0;
}
