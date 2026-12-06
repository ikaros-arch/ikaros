/**
 * Cropping a raster to an outline drawn on its map (#84): everything about
 * the outline that needs no map and no network.
 *
 * The outline is kept on the raster record (`clip`, a MultiPolygon in
 * EPSG:32635, migration 075). Saving it sends the raster through conversion
 * again (a database trigger), and the ingest worker cuts the served file to
 * the outline from the untouched upload. So this module only has to turn what
 * was drawn into a value the database accepts, and say what is wrong with it
 * before it is sent.
 *
 * A polygon here is an array of rings, a ring an array of [x, y] in
 * EPSG:32635, as OpenLayers' Polygon.getCoordinates() gives them.
 */

const SRID = 32635;

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

/** A ring in two dimensions, closed, with repeated neighbours removed; null if it is not a usable ring. */
function cleanRing(ring) {
  if (!Array.isArray(ring)) return null;
  const points = [];
  for (const point of ring) {
    const x = Number(point?.[0]);
    const y = Number(point?.[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (!points.length || !same(points[points.length - 1], [x, y])) points.push([x, y]);
  }
  if (points.length > 1 && same(points[0], points[points.length - 1])) points.pop();
  if (!points.length) return null;   // fewer than three distinct points enclose nothing: hasArea drops those
  return [...points, points[0]];
}

/** Do the points of a closed ring enclose anything, or do they all lie on one line? */
function hasArea(ring) {
  const [o, a] = ring;
  return ring.some((b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]) !== 0);
}

/**
 * The polygons worth keeping from what was drawn: two-dimensional, closed,
 * with an area. A polygon whose outer ring is unusable is dropped whole; an
 * unusable hole is dropped alone.
 */
export function clipPolygons(polygons) {
  const kept = [];
  for (const polygon of Array.isArray(polygons) ? polygons : []) {
    if (!Array.isArray(polygon)) continue;
    const outer = cleanRing(polygon[0]);
    if (!outer || !hasArea(outer)) continue;
    const holes = polygon.slice(1).map(cleanRing).filter((ring) => ring && hasArea(ring));
    kept.push([outer, ...holes]);
  }
  return kept;
}

/** The polygons of a stored outline (GeoJSON Polygon or MultiPolygon, or its text); [] when there is none. */
export function clipPolygonsFromGeoJSON(geometry) {
  let geom = geometry;
  if (typeof geom === 'string') {
    try { geom = JSON.parse(geom); } catch { return []; }
  }
  if (geom?.type === 'Polygon') return clipPolygons([geom.coordinates]);
  if (geom?.type === 'MultiPolygon') return clipPolygons(geom.coordinates);
  return [];
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Do the segments p1-p2 and p3-p4 cross at a point inside both? (Sharing an end is not crossing.) */
function segmentsCross(p1, p2, p3, p4) {
  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Does a closed ring cross itself (a figure of eight)? */
export function ringCrossesItself(ring) {
  const n = ring.length - 1;
  for (let i = 0; i < n; i += 1) {
    // Neighbouring edges share an end, which segmentsCross does not count as crossing.
    for (let j = i + 1; j < n; j += 1) {
      if (segmentsCross(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

/** [minX, minY, maxX, maxY] of polygons. */
export function polygonsExtent(polygons) {
  const xs = polygons.flatMap((polygon) => polygon[0].map((p) => p[0]));
  const ys = polygons.flatMap((polygon) => polygon[0].map((p) => p[1]));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * What is wrong with an outline, in words for the person who drew it, or
 * null. `footprintExtent` is the raster's own extent ([minX, minY, maxX,
 * maxY]); an outline wholly beside it would leave nothing to show.
 */
export function clipProblem(polygons, footprintExtent = null) {
  const usable = clipPolygons(polygons);
  if (!usable.length) return 'Draw an outline around the part to keep first.';
  if (usable.some((polygon) => polygon.some(ringCrossesItself))) {
    return 'The outline crosses itself. Move its points so that the edge does not cross, or draw it again.';
  }
  if (Array.isArray(footprintExtent) && footprintExtent.length === 4) {
    const [minX, minY, maxX, maxY] = polygonsExtent(usable);
    const [fMinX, fMinY, fMaxX, fMaxY] = footprintExtent;
    if (maxX <= fMinX || minX >= fMaxX || maxY <= fMinY || minY >= fMaxY) {
      return 'The outline lies beside the raster. Draw it over the part to keep.';
    }
  }
  return null;
}

const number = (value) => String(Math.round(value * 1000) / 1000);
const ringText = (ring) => `(${ring.map((p) => `${number(p[0])} ${number(p[1])}`).join(',')})`;

/**
 * The outline as the value to store: EWKT, the form the ingest worker writes
 * footprints in. It names the coordinate system itself; GeoJSON sent to
 * PostGIS without one would be taken for longitude/latitude. Millimetre
 * precision. Null when nothing usable was drawn (which removes the crop).
 */
export function clipEwkt(polygons) {
  const usable = clipPolygons(polygons);
  if (!usable.length) return null;
  return `SRID=${SRID};MULTIPOLYGON(${usable.map((polygon) => `(${polygon.map(ringText).join(',')})`).join(',')})`;
}
