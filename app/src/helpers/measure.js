/**
 * measure.js — the arithmetic behind the map measuring tool (#107), and the
 * Z recovery shared with the geometry editors.
 *
 * Everything here works on plain coordinates in EPSG:32635 (UTM, metres), the
 * projection every OpenLayers map in IKAROS uses. Over a site, planar length
 * and area in UTM are correct to well under a millimetre per metre, so no
 * geodesic maths is needed.
 *
 * Nothing here imports OpenLayers. The functions that read map data take
 * anything shaped like an OL vector source (`getFeatures()`) whose features
 * have a geometry with `getType()`, `getStride()` and `getCoordinates()`, so
 * they can be tested with plain objects.
 */

/** How close (metres) a point must be to a vertex or edge to take its Z. */
export const Z_SNAP_TOL = 0.05;

// ── Z recovery ────────────────────────────────────────────────────────────────

/** A geometry's coordinates as a list of coordinate sequences (rings, lines,
 *  or a single point as a one-vertex sequence). */
export function sequencesOf(type, coords) {
  if (type === 'Point')           return [[coords]];
  if (type === 'MultiPoint')      return [coords];
  if (type === 'LineString')      return [coords];
  if (type === 'MultiLineString') return coords;
  if (type === 'Polygon')         return coords;
  if (type === 'MultiPolygon')    return coords.flat(1);
  return [];
}

/**
 * Every coordinate sequence in `sources` that carries a Z (stride ≥ 3).
 * Collect once and pass the result to `lookupZ` for many points.
 */
export function collectZLines(sources) {
  const lines = [];
  for (const src of sources) {
    if (!src) continue;
    for (const f of src.getFeatures()) {
      const g = f.getGeometry?.();
      if (!g || g.getStride() < 3) continue;
      for (const seq of sequencesOf(g.getType(), g.getCoordinates())) {
        if (seq.length) lines.push(seq);
      }
    }
  }
  return lines;
}

/** Parameter t in [0, 1] of the perpendicular projection of (x, y) onto the
 *  segment a–b, or null if the segment is a point or the foot lies outside it. */
function projectOntoSegment(x, y, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return null;
  const t = ((x - a[0]) * dx + (y - a[1]) * dy) / len2;
  if (t < -1e-6 || t > 1 + 1e-6) return null;
  return Math.min(1, Math.max(0, t));
}

/**
 * The Z at [x, y] taken from `lines` (from `collectZLines`):
 *   1. the nearest vertex with a Z, if it is within `tol`; otherwise
 *   2. interpolated along the first edge, both of whose ends have a Z, that
 *      passes within `tol`.
 * Returns null when neither applies: an unknown height stays unknown.
 */
export function lookupZ([x, y], lines, tol = Z_SNAP_TOL) {
  const tol2 = tol * tol;
  let best = null;
  let bestD2 = Infinity;
  for (const seq of lines) {
    for (const v of seq) {
      if (!Number.isFinite(v[2])) continue;
      const dx = v[0] - x;
      const dy = v[1] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = v; }
    }
  }
  if (best && bestD2 <= tol2) return best[2];

  for (const seq of lines) {
    for (let i = 0; i < seq.length - 1; i++) {
      const a = seq[i];
      const b = seq[i + 1];
      if (!Number.isFinite(a[2]) || !Number.isFinite(b[2])) continue;
      const t = projectOntoSegment(x, y, a, b);
      if (t == null) continue;
      const px = a[0] + t * (b[0] - a[0]);
      const py = a[1] + t * (b[1] - a[1]);
      if ((px - x) ** 2 + (py - y) ** 2 <= tol2) return a[2] + t * (b[2] - a[2]);
    }
  }
  return null;
}

/** [x, y, z] with z filled from `lines` when it is missing; the same array
 *  when it already has a Z or none can be found. */
export function withZ(coord, lines, tol = Z_SNAP_TOL) {
  if (Number.isFinite(coord[2])) return coord;
  const z = lookupZ(coord, lines, tol);
  return z == null ? coord : [coord[0], coord[1], z];
}

// ── Measuring ─────────────────────────────────────────────────────────────────

const hasZ = (c) => Number.isFinite(c?.[2]);

/** Consecutive duplicates removed: a point clicked twice is not a segment. */
function dedupe(coords) {
  return coords.filter((c, i) => i === 0 || c[0] !== coords[i - 1][0] || c[1] !== coords[i - 1][1]);
}

/**
 * A measured line. `coords` are [x, y] or [x, y, z].
 *
 *   segments     [{ length, dz, slopeLength }] — dz and slopeLength are null
 *                unless both ends of that segment have a Z
 *   length       total horizontal length
 *   slopeLength  total slope length, or null unless every segment has one
 *   dz           last Z minus first Z (positive = the end is higher), or null
 */
export function measureLine(coords) {
  const pts = dedupe(coords || []);
  const segments = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dz = hasZ(a) && hasZ(b) ? b[2] - a[2] : null;
    segments.push({ length, dz, slopeLength: dz == null ? null : Math.hypot(length, dz) });
  }
  const length = segments.reduce((s, seg) => s + seg.length, 0);
  const slopeLength = segments.length && segments.every(s => s.slopeLength != null)
    ? segments.reduce((s, seg) => s + seg.slopeLength, 0)
    : null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dz = pts.length > 1 && hasZ(first) && hasZ(last) ? last[2] - first[2] : null;
  return { segments, length, slopeLength, dz };
}

/**
 * A measured polygon from one ring, closed or not. Area is horizontal (the
 * footprint, as a plan shows it); fewer than three distinct points give 0.
 *
 *   area       m², always positive whichever way the ring was drawn
 *   perimeter  m, including the closing edge
 */
export function measurePolygon(ring) {
  let pts = dedupe(ring || []);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) {
    pts = pts.slice(0, -1);
  }
  if (pts.length < 3) {
    return { area: 0, perimeter: pts.length === 2 ? 2 * Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) : 0 };
  }
  // Shoelace, relative to the first point: UTM northings are ~4 000 000, and
  // their products would lose the centimetres to floating point.
  const [ox, oy] = pts[0];
  let twice = 0;
  let perimeter = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    twice += (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
    perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return { area: Math.abs(twice) / 2, perimeter };
}

// ── Formatting ────────────────────────────────────────────────────────────────

/** A length for display: whole cm below 1 m, m to two decimals, km from 1 km. */
export function formatLength(m) {
  if (!Number.isFinite(m)) return '';
  const abs = Math.abs(m);
  const cm = Math.round(abs * 100);
  if (cm < 100) return `${Math.sign(m) < 0 && cm > 0 ? '−' : ''}${cm} cm`;
  if (abs < 1000) return `${m < 0 ? '−' : ''}${abs.toFixed(2)} m`;
  return `${m < 0 ? '−' : ''}${(abs / 1000).toFixed(3)} km`;
}

/** A height difference for display, always signed: "+35 cm", "−1.20 m". */
export function formatDz(dz) {
  if (!Number.isFinite(dz)) return '';
  const s = formatLength(Math.abs(dz));
  if (s === '0 cm') return '±0 cm';
  return `${dz < 0 ? '−' : '+'}${s}`;
}

/** An area for display: m² (three decimals below 1 m², two above), ha from 1 ha. */
export function formatArea(m2) {
  if (!Number.isFinite(m2)) return '';
  if (m2 < 1) return `${m2.toFixed(3)} m²`;
  if (m2 < 10000) return `${m2.toFixed(2)} m²`;
  return `${(m2 / 10000).toFixed(2)} ha`;
}

// ── Map data for the measuring tool ───────────────────────────────────────────

/**
 * The Z at [x, y] from the features in `sources` near it, or null. Uses each
 * source's spatial index (`getFeaturesInExtent`) where it has one, so a map
 * with thousands of features is not scanned on every pointer move.
 */
export function zAt(xy, sources, tol = Z_SNAP_TOL) {
  const box = [xy[0] - tol, xy[1] - tol, xy[0] + tol, xy[1] + tol];
  const near = (sources || []).filter(Boolean).map(src => ({
    getFeatures: () => (src.getFeaturesInExtent ? src.getFeaturesInExtent(box) : src.getFeatures()),
  }));
  return lookupZ(xy, collectZLines(near), tol);
}

/** [x, y, z] with z from `sources` when the coordinate has none and one is found. */
export function withZAt(coord, sources, tol = Z_SNAP_TOL) {
  if (Number.isFinite(coord[2])) return coord;
  const z = zAt(coord, sources, tol);
  return z == null ? coord : [coord[0], coord[1], z];
}

/**
 * The sources of the vector layers a measurement may snap to: every layer in
 * `layers` (an OL layer collection's array, groups included) that is visible
 * itself and inside visible groups, has features, and is not in `exclude`.
 * Raster and basemap tiles have no `getFeatures` and are passed over.
 */
export function snapSources(layers, exclude = []) {
  const out = [];
  const walk = (list) => {
    for (const layer of list || []) {
      if (!layer || exclude.includes(layer) || !layer.getVisible()) continue;
      if (typeof layer.getLayers === 'function') { walk(layer.getLayers().getArray()); continue; }
      const src = layer.getSource?.();
      if (src && typeof src.getFeatures === 'function' && !out.includes(src)) out.push(src);
    }
  };
  walk(layers);
  return out;
}

// ── Readout ───────────────────────────────────────────────────────────────────

/** The label drawn on a segment: its length, and its Δz where known. */
export function segmentLabel(seg) {
  const len = formatLength(seg.length);
  return seg.dz == null ? len : `${len} · Δz ${formatDz(seg.dz)}`;
}

/** Rows for the readout panel, [{ label, value }], for a measured line. */
export function lineRows(m) {
  if (!m || !m.segments.length) return [];
  const rows = [{ label: 'Distance', value: formatLength(m.length) }];
  if (m.slopeLength != null) rows.push({ label: 'Slope distance', value: formatLength(m.slopeLength) });
  if (m.dz != null) rows.push({ label: 'Δz (end − start)', value: formatDz(m.dz) });
  if (m.segments.length > 1) rows.push({ label: 'Segments', value: String(m.segments.length) });
  return rows;
}

/** Rows for the readout panel for a measured polygon. */
export function polygonRows(p) {
  if (!p || p.area === 0) return [];
  return [
    { label: 'Area', value: formatArea(p.area) },
    { label: 'Perimeter', value: formatLength(p.perimeter) },
  ];
}

/** Readout rows as plain text, one per line, for the clipboard. */
export function rowsText(rows) {
  return rows.map(r => `${r.label}: ${r.value}`).join('\n');
}
