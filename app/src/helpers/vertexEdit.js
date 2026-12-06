/**
 * vertexEdit.js — #111
 *
 * Editing a geometry's vertex list by hand and keeping it in step with
 * OpenLayers' Modify interaction, for GeoEditMode. Pure functions on
 * vertices `{ x, y, z, src }` in EPSG:32635 (see helpers/geometrySource.js
 * for `src`).
 *
 * Elevation: a vertex whose height is not known has `z: null`, never 0. The
 * editor will not finish a geometry until every vertex has one. Heights are
 * recovered where they can honestly be: a dragged vertex keeps its own, a
 * vertex snapped onto a reference feature takes that feature's (via an
 * injected `refZ`), and one inserted on an edge is interpolated between its
 * neighbours.
 */
import { GEOMETRY_SOURCE } from './geometrySource';

const hasZ = (v) => Number.isFinite(v?.z);

/** Indexes of the vertices without an elevation. */
export function missingZIndexes(vertices) {
  return vertices.reduce((acc, v, i) => (hasZ(v) ? acc : [...acc, i]), []);
}

/**
 * Change one coordinate of a vertex. A hand-typed easting or northing makes
 * the vertex `typed`. A height given to a drawn vertex keeps it `drawn` (its
 * position still came from the map); changing the height of any other vertex
 * makes it `typed`, since a measured value was overridden.
 */
export function editVertex(vertex, field, value) {
  if (!['x', 'y', 'z'].includes(field)) throw new Error(`editVertex: unknown field ${field}`);
  if (vertex[field] === value) return vertex;
  const keepDrawn = field === 'z' && vertex.src === GEOMETRY_SOURCE.DRAWN;
  return { ...vertex, [field]: value, src: keepDrawn ? GEOMETRY_SOURCE.DRAWN : GEOMETRY_SOURCE.TYPED };
}

/** Replace the vertex at `i` with `editVertex(vertices[i], field, value)`. */
export function editVertexAt(vertices, i, field, value) {
  if (i < 0 || i >= vertices.length) return vertices;
  const next = editVertex(vertices[i], field, value);
  return next === vertices[i] ? vertices : vertices.map((v, j) => (j === i ? next : v));
}

export function removeVertexAt(vertices, i) {
  if (i < 0 || i >= vertices.length) return vertices;
  return vertices.filter((_, j) => j !== i);
}

/** Move the vertex at `i` by `delta` places (−1 up, +1 down); clamped. */
export function moveVertex(vertices, i, delta) {
  const j = i + delta;
  if (i < 0 || i >= vertices.length || j < 0 || j >= vertices.length || delta === 0) return vertices;
  const next = [...vertices];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/**
 * Z at `c` on segment a–b, by projecting c onto it (clamped to the ends).
 * null unless both ends have a Z.
 */
export function interpolateZ(a, b, c) {
  if (!hasZ(a) || !hasZ(b)) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return a.z;
  const t = Math.min(1, Math.max(0, ((c[0] - a.x) * dx + (c[1] - a.y) * dy) / len2));
  return a.z + t * (b.z - a.z);
}

const sameXY = (v, c) => v.x === c[0] && v.y === c[1];

/**
 * Turn the coordinates OpenLayers' Modify left behind (`coords`, [x, y]
 * pairs, polygon ring already opened) back into vertices, given the vertices
 * before the modification.
 *
 *   - a vertex at exactly its old position is kept as it was;
 *   - a moved vertex becomes `drawn` and keeps its own Z unless `refZ`
 *     finds one where it was dropped (snapped onto a reference feature);
 *   - an inserted vertex (Modify adds one when an edge is dragged) is
 *     `drawn`, with `refZ` or the Z interpolated between its neighbours;
 *   - otherwise each coordinate is matched to an old vertex at the same
 *     position, or treated as newly placed.
 *
 * Z that can't be found is null, not 0.
 */
export function reconcileModified(prev, coords, { mode, refZ = () => null } = {}) {
  const placed = (c, fallbackZ) => {
    const z = refZ(c) ?? fallbackZ;
    return { x: c[0], y: c[1], z: Number.isFinite(z) ? z : null, src: GEOMETRY_SOURCE.DRAWN };
  };

  if (coords.length === prev.length) {
    return coords.map((c, i) => (sameXY(prev[i], c) ? prev[i] : placed(c, prev[i].z)));
  }

  if (coords.length === prev.length + 1) {
    let k = 0;
    while (k < prev.length && sameXY(prev[k], coords[k])) k++;
    const rest = coords.slice(k + 1);
    if (rest.every((c, i) => sameXY(prev[k + i], c))) {
      const before = prev[k - 1] ?? (mode === 'polygon' ? prev[prev.length - 1] : null);
      const after = prev[k] ?? (mode === 'polygon' ? prev[0] : null);
      const z = before && after ? interpolateZ(before, after, coords[k]) : null;
      return [...prev.slice(0, k), placed(coords[k], z), ...prev.slice(k)];
    }
  }

  return coords.map(c => prev.find(v => sameXY(v, c)) ?? placed(c, null));
}
