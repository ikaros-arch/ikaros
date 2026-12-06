/**
 * coordinateEntry.js — #111
 *
 * Turning typed or pasted coordinates into geometry vertices, for the
 * "Coordinates" capture mode of the geometry editors (GeoEditMode,
 * AddGeomMap). Pure functions: no OpenLayers, no DOM. The one thing that
 * needs a projection library — lon/lat → UTM — is injected as `toUtm`.
 *
 * A vertex is `{ x, y, z }` in EPSG:32635 (easting, northing, elevation in
 * metres), the same shape the editors already keep as their source of truth.
 * `z` is `null` when the input had no elevation. It is never silently 0:
 * contexts, bags and finds are 3D, and a made-up elevation is worse than a
 * missing one.
 *
 * Accepted input:
 *   - Emlid Flow's "copy point" text (Easting / Northing / Elevation, each
 *     label followed by its value on the same or the next line). Several
 *     copied points pasted together become several vertices, in order.
 *   - Rows of `E N Z` (or `E N`), separated by spaces, tabs, semicolons or
 *     commas, with an optional leading point name or number and trailing
 *     text (a code) — the shape of a total-station or simple CSV export.
 *   - A delimited file with a header row naming its columns (Emlid Flow's
 *     CSV export and the like): E/N/Z are found by column name, and the
 *     export's CS name and solution status are checked when present.
 *   - GeoJSON: a Geometry, Feature, or a one-feature FeatureCollection of
 *     Point / LineString / Polygon (single-part Multi* too).
 */

export const MIN_VERTICES = { point: 1, line: 2, polygon: 3 };

// Generous UTM extent for the Greek archipelago (mirrors olSetup's
// SITE_EXTENT, which can't be imported here without pulling in OpenLayers).
export const DEFAULT_EXTENT = [200000, 3900000, 800000, 4400000];

// Beyond this distance from the site centre a vertex is suspicious, not wrong.
export const FAR_FROM_SITE_M = 25000;

// Two vertices closer than this are the same point copied twice.
const SAME_POINT_M = 0.001;

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const UNIT_RE = /\s*(m|metres?|meters?)\.?$/i;

/**
 * Read one coordinate value. Accepts a trailing metre unit ("13.108 m"), a
 * decimal comma ("13,108"), thousands separators ("4,083,259.141",
 * "4 083 259.141") and a Unicode minus. Returns NaN for anything else,
 * including other units ("42 ft").
 */
export function parseNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  let s = raw.replace(/[   ]/g, ' ').trim();
  s = s.replace(UNIT_RE, '').trim().replace(/^−/, '-');
  // Digit-group spaces: "4 083 259.141"
  s = s.replace(/(\d) (?=\d{3}(?:\D|$))/g, '$1');
  if (s.includes('.') && s.includes(',')) s = s.replace(/,/g, '');
  else if ((s.match(/,/g) || []).length === 1) s = s.replace(',', '.');
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

// ---------------------------------------------------------------------------
// Emlid
// ---------------------------------------------------------------------------

const EMLID_KEYS = { easting: 'x', northing: 'y', elevation: 'z' };
const EMLID_NAMES = { x: 'Easting', y: 'Northing', z: 'Elevation' };
const EMLID_LABEL_RE = /^(easting|northing|elevation)\b\s*[:=]?\s*(.*)$/i;

/** True when the text looks like an Emlid copy (has its labels). */
export function looksLikeEmlid(text) {
  return /(^|\n)\s*(easting|northing)\b/i.test(String(text ?? ''));
}

/**
 * Parse one or more Emlid "copy point" blocks.
 * A block ends when one of its labels repeats; lines that are not one of
 * the three labels (a point name, Latitude, antenna height…) are ignored.
 * Returns `{ vertices, errors }`. An incomplete block is an error, never a
 * vertex with a guessed value.
 */
export function parseEmlidText(text) {
  const lines = String(text ?? '')
    .split(/\r\n|\r|\n/)
    .map(l => l.trim())
    .filter(Boolean);
  const vertices = [];
  const errors = [];
  let cur = null;
  let block = 0;

  const flush = () => {
    if (!cur) return;
    const missing = ['x', 'y', 'z'].filter(k => cur[k] === undefined);
    if (missing.length) {
      errors.push(`Point ${block}: no ${missing.map(k => EMLID_NAMES[k]).join(', ')}`);
    } else if (!cur.bad) {
      vertices.push({ x: cur.x, y: cur.y, z: cur.z });
    }
    cur = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(EMLID_LABEL_RE);
    if (!m) continue;
    const key = EMLID_KEYS[m[1].toLowerCase()];
    let raw = m[2];
    if (!raw && i + 1 < lines.length && !EMLID_LABEL_RE.test(lines[i + 1])) {
      raw = lines[++i];
    }
    if (cur && cur[key] !== undefined) flush();
    if (!cur) { cur = {}; block += 1; }
    const value = parseNumber(raw);
    if (!Number.isFinite(value)) {
      errors.push(`Point ${block}: could not read ${EMLID_NAMES[key]} ${raw ? `"${raw}"` : '(empty)'} as metres`);
      cur.bad = true;
      cur[key] = null;
    } else {
      cur[key] = value;
    }
  }
  flush();
  return { vertices, errors };
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

function splitRow(line) {
  if (/[\t;]/.test(line)) return line.split(/[\t;]+/);
  if (line.includes(',') && line.includes('.')) return line.split(',');
  return line.split(/\s+/);
}

/**
 * Parse rows of `E N Z` or `E N`, optionally led by a point name or number
 * and followed by text (a code). The first line may be a header (no numbers
 * at all). Returns `{ vertices, errors }`; rows without Z give `z: null`.
 *
 * A point-number column is decided for the whole paste, not row by row:
 * once any row reads as number + E N Z, a leading whole number is a point
 * number on every row. Otherwise a row whose elevation is missing
 * ("4,375826.955,4083257.986,ASU_49") would be read as E=4, N, Z and
 * reported as off-site instead of as missing its elevation.
 */
export function parseRowsText(text) {
  const lines = String(text ?? '').split(/\r\n|\r|\n/);
  const vertices = [];
  const errors = [];
  const isPointNumber = (field, value) => Number.isInteger(value) && /^\d+$/.test(field);

  // Pass 1: each row's numeric run, between an optional leading name and
  // trailing text ("P12 375827.51 4083259.14 13.1 ASU_49").
  let seenContent = false;
  const rows = [];
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const fields = splitRow(trimmed).map(f => f.trim()).filter(Boolean);
    const nums = fields.map(parseNumber);
    const firstLine = !seenContent;
    seenContent = true;
    if (nums.every(n => !Number.isFinite(n))) {
      if (!firstLine) errors.push(`Line ${idx + 1}: no coordinates in "${trimmed}"`);
      return;
    }
    let lo = 0, hi = nums.length;
    while (lo < hi && !Number.isFinite(nums[lo])) lo++;
    while (hi > lo && !Number.isFinite(nums[hi - 1])) hi--;
    rows.push({ idx, trimmed, first: fields[lo], values: nums.slice(lo, hi) });
  });

  // Pass 2: is there a point-number column?
  const numbered = rows.some(r => r.values.length === 4 && isPointNumber(r.first, r.values[0]));

  for (const { idx, trimmed, first, values: raw } of rows) {
    const values = numbered && raw.length >= 3 && isPointNumber(first, raw[0]) ? raw.slice(1) : raw;
    if (values.length < 2 || values.length > 3 || values.some(n => !Number.isFinite(n))) {
      errors.push(`Line ${idx + 1}: expected E N Z, got "${trimmed}"`);
      continue;
    }
    vertices.push({ x: values[0], y: values[1], z: values.length === 3 ? values[2] : null });
  }
  return { vertices, errors };
}

// ---------------------------------------------------------------------------
// Delimited file with a header row
// ---------------------------------------------------------------------------

// Exact column names (lower-cased). Deliberately exact: "Easting RMS" and
// "Ellipsoidal height" must never be mistaken for a coordinate.
const CSV_COLUMNS = {
  x: ['easting', 'e', 'x'],
  y: ['northing', 'n', 'y'],
  z: ['elevation', 'z', 'h', 'elev', 'orthometric height'],
  name: ['name', 'point', 'point name', 'id'],
  code: ['code'],
  status: ['solution status'],
  cs: ['cs name'],
};

/** The most frequent of tab, semicolon and comma in a line, or null. */
function detectSeparator(line) {
  const counts = ['\t', ';', ','].map(sep => [sep, line.split(sep).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : null;
}

/** Split one line on `sep`, honouring double quotes ("a,b" and ""). */
export function splitDelimited(line, sep) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(f => f.trim());
}

/**
 * If the first line is a header naming easting and northing columns,
 * return `{ sep, cols }` where `cols` maps x/y/z/name/code/status/cs to
 * column indexes (-1 when absent); otherwise null.
 */
export function detectHeader(text) {
  const first = String(text ?? '').split(/\r\n|\r|\n/).find(l => l.trim());
  if (!first) return null;
  const sep = detectSeparator(first);
  if (!sep) return null;
  const names = splitDelimited(first, sep).map(h => h.toLowerCase());
  const cols = Object.fromEntries(Object.entries(CSV_COLUMNS)
    .map(([key, aliases]) => [key, names.findIndex(h => aliases.includes(h))]));
  return cols.x >= 0 && cols.y >= 0 ? { sep, cols } : null;
}

const listOf = (items, max = 4) =>
  items.slice(0, max).join(', ') + (items.length > max ? `, … (${items.length})` : '');

/**
 * Parse a delimited file whose first line names its columns. Returns
 * `{ vertices, errors, warnings }`. A coordinate system other than UTM 35N
 * (from a "CS name" column) is an error; a solution other than FIX, or rows
 * with different codes (probably more than one feature), only warn.
 */
export function parseCsvText(text) {
  const header = detectHeader(text);
  if (!header) return { vertices: [], errors: ['No header row with Easting and Northing columns'], warnings: [] };
  const { sep, cols } = header;
  const lines = String(text).split(/\r\n|\r|\n/);
  const firstIdx = lines.findIndex(l => l.trim());
  const vertices = [];
  const errors = [];
  const notFixed = [];
  const codes = new Set();
  const badCs = new Set();

  for (let i = firstIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const f = splitDelimited(lines[i], sep);
    const get = (key) => (cols[key] >= 0 ? f[cols[key]] ?? '' : '');
    const label = get('name') ? `"${get('name')}"` : `line ${i + 1}`;
    const x = parseNumber(get('x'));
    const y = parseNumber(get('y'));
    const z = cols.z >= 0 ? parseNumber(get('z')) : null;
    const bad = [['Easting', x], ['Northing', y], ...(cols.z >= 0 ? [['Elevation', z]] : [])]
      .filter(([, v]) => !Number.isFinite(v)).map(([n]) => n);
    if (bad.length) {
      errors.push(`Point ${label}: could not read ${bad.join(', ')}`);
      continue;
    }
    vertices.push({ x, y, z: Number.isFinite(z) ? z : null });
    if (get('code')) codes.add(get('code'));
    const status = get('status');
    if (status && status.toUpperCase() !== 'FIX') notFixed.push(`${label} (${status})`);
    const cs = get('cs');
    if (cs && !/zone 35N|32635/i.test(cs)) badCs.add(cs);
  }

  if (badCs.size) {
    errors.unshift(`Coordinates are in ${listOf([...badCs].map(c => `"${c}"`))}, not UTM zone 35N`);
  }
  const warnings = [];
  if (notFixed.length) warnings.push(`Not an RTK fix: ${listOf(notFixed)}`);
  if (codes.size > 1) {
    warnings.push(`Rows have ${codes.size} different codes (${listOf([...codes])}) — they will become one geometry`);
  }
  return { vertices, errors, warnings };
}

// ---------------------------------------------------------------------------
// GeoJSON
// ---------------------------------------------------------------------------

const isLonLat = ([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90;

function singlePart(type, parts, label) {
  if (!Array.isArray(parts) || parts.length !== 1) {
    throw new Error(`${type} with ${parts?.length ?? 0} parts — paste a single ${label}`);
  }
  return parts[0];
}

/**
 * Parse GeoJSON into `{ mode, vertices, crs, errors, warnings }`.
 *
 * CRS: a legacy `crs` member naming EPSG:32635 or EPSG:4326/CRS84 is
 * honoured. Without one, lon/lat-sized coordinates are read as WGS84 (the
 * GeoJSON default); anything larger is read as UTM 35N, with a warning.
 * WGS84 input needs `toUtm([lon, lat]) → [x, y]`.
 */
export function parseGeoJsonText(text, { toUtm } = {}) {
  const fail = (msg) => ({ mode: null, vertices: [], crs: null, errors: [msg], warnings: [] });
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return fail(`Not valid JSON: ${e.message}`); }
  if (!obj || typeof obj !== 'object') return fail('Not a GeoJSON object');

  const crsName = obj.crs?.properties?.name;
  let geom = obj;
  try {
    if (obj.type === 'FeatureCollection') {
      geom = singlePart('FeatureCollection', obj.features, 'feature').geometry;
    } else if (obj.type === 'Feature') {
      geom = obj.geometry;
    }
    if (geom?.type === 'GeometryCollection') {
      geom = singlePart('GeometryCollection', geom.geometries, 'geometry');
    }
    if (!geom || !geom.type) return fail('No geometry found');

    let mode, coords;
    const c = geom.coordinates;
    switch (geom.type) {
      case 'Point':           mode = 'point';   coords = [c]; break;
      case 'MultiPoint':      mode = 'point';   coords = [singlePart('MultiPoint', c, 'point')]; break;
      case 'LineString':      mode = 'line';    coords = c; break;
      case 'MultiLineString': mode = 'line';    coords = singlePart('MultiLineString', c, 'line'); break;
      case 'Polygon':
      case 'MultiPolygon': {
        mode = 'polygon';
        const rings = geom.type === 'Polygon' ? c : singlePart('MultiPolygon', c, 'polygon');
        if (!Array.isArray(rings) || rings.length === 0) return fail('Polygon has no rings');
        if (rings.length > 1) return fail('Polygons with holes are not supported');
        coords = rings[0];
        break;
      }
      default: return fail(`Unsupported geometry type ${geom.type}`);
    }

    if (!Array.isArray(coords) || coords.length === 0 ||
        coords.some(p => !Array.isArray(p) || p.length < 2 ||
                         !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
      return fail(`${geom.type} has malformed coordinates`);
    }

    const warnings = [];
    let crs;
    if (crsName) {
      if (/32635/.test(crsName)) crs = 'EPSG:32635';
      else if (/4326|CRS84/i.test(crsName)) crs = 'EPSG:4326';
      else return fail(`Unsupported CRS ${crsName} — use EPSG:4326 or EPSG:32635`);
    } else if (coords.every(isLonLat)) {
      crs = 'EPSG:4326';
    } else {
      crs = 'EPSG:32635';
      warnings.push('No CRS given and the coordinates are not longitude/latitude — read as UTM 35N (EPSG:32635)');
    }
    if (crs === 'EPSG:4326' && typeof toUtm !== 'function') {
      return fail('WGS84 coordinates need reprojecting, but no projection is available');
    }

    let vertices = coords.map(p => {
      const [x, y] = crs === 'EPSG:4326' ? toUtm([p[0], p[1]]) : [p[0], p[1]];
      return { x, y, z: Number.isFinite(p[2]) ? p[2] : null };
    });
    if (mode === 'polygon') vertices = dropClosingVertex(vertices);
    return { mode, vertices, crs, errors: [], warnings };
  } catch (e) {
    return fail(e.message);
  }
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Parse whatever was pasted. Returns
 * `{ kind, mode, vertices, errors, warnings }` where `kind` is 'geojson',
 * 'csv' (header row), 'emlid', 'rows' or null (empty input), and `mode` is set only for GeoJSON,
 * which carries its own geometry type.
 */
export function parseCoordinateText(text, opts = {}) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { kind: null, mode: null, vertices: [], errors: [], warnings: [] };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return { kind: 'geojson', ...parseGeoJsonText(trimmed, opts) };
  }
  if (detectHeader(trimmed)) {
    return { kind: 'csv', mode: null, ...parseCsvText(trimmed) };
  }
  if (looksLikeEmlid(trimmed)) {
    return { kind: 'emlid', mode: null, warnings: [], ...parseEmlidText(trimmed) };
  }
  return { kind: 'rows', mode: null, warnings: [], ...parseRowsText(trimmed) };
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const inRange = (v, lo, hi) => v >= lo && v <= hi;

/**
 * Check vertices against the site before they are applied. Returns
 * `{ errors, warnings }`. Errors block applying: a missing elevation,
 * longitude/latitude where UTM was expected, swapped easting/northing, or a
 * point outside the extent. Distance from the site centre only warns.
 */
export function checkVertices(vertices, {
  extent = DEFAULT_EXTENT,
  center = null,
  maxDistanceM = FAR_FROM_SITE_M,
} = {}) {
  const errors = [];
  const warnings = [];
  const [minX, minY, maxX, maxY] = extent;
  vertices.forEach((v, i) => {
    const tag = vertices.length > 1 ? `Vertex ${i + 1}: ` : '';
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) {
      errors.push(`${tag}missing easting or northing`);
      return;
    }
    if (!Number.isFinite(v.z)) errors.push(`${tag}no elevation`);
    if (inRange(v.x, minX, maxX) && inRange(v.y, minY, maxY)) {
      if (center) {
        const d = Math.hypot(v.x - center[0], v.y - center[1]);
        if (d > maxDistanceM) warnings.push(`${tag}${(d / 1000).toFixed(1)} km from the site centre`);
      }
    } else if (isLonLat([v.x, v.y])) {
      errors.push(`${tag}${v.x}, ${v.y} looks like longitude/latitude, not UTM easting/northing`);
    } else if (inRange(v.y, minX, maxX) && inRange(v.x, minY, maxY)) {
      errors.push(`${tag}easting and northing look swapped (E ${v.x}, N ${v.y})`);
    } else {
      errors.push(`${tag}E ${v.x}, N ${v.y} is outside the site extent (UTM 35N)`);
    }
  });
  return { errors, warnings };
}

// ---------------------------------------------------------------------------
// Vertex lists
// ---------------------------------------------------------------------------

const samePoint = (a, b) =>
  Math.abs(a.x - b.x) <= SAME_POINT_M && Math.abs(a.y - b.y) <= SAME_POINT_M;

/** Drop a polygon's closing vertex (the editors close the ring themselves). */
export function dropClosingVertex(vertices) {
  if (vertices.length > 3 && samePoint(vertices[0], vertices[vertices.length - 1])) {
    return vertices.slice(0, -1);
  }
  return vertices;
}

/** Give every vertex without an elevation the same `z`. */
export function fillMissingZ(vertices, z) {
  return vertices.map(v => (Number.isFinite(v.z) ? v : { ...v, z }));
}

/**
 * Add vertices to a geometry under construction. A point is replaced, not
 * extended; a polygon whose last added vertex repeats its first is closed
 * rather than given a duplicate vertex.
 */
export function appendVertices(mode, prev, added) {
  if (mode === 'point') return added.length ? [added[added.length - 1]] : prev;
  const next = [...prev, ...added];
  return mode === 'polygon' ? dropClosingVertex(next) : next;
}

/** Bounding box `[minX, minY, maxX, maxY]` of the vertices, or null. */
export function verticesExtent(vertices) {
  if (!vertices.length) return null;
  const xs = vertices.map(v => v.x);
  const ys = vertices.map(v => v.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const toXyz = v => (Number.isFinite(v.z) ? [v.x, v.y, v.z] : [v.x, v.y]);

/**
 * OpenLayers coordinates for a vertex list: a point's `[x, y, z]`, a line's
 * array of them, or a polygon's closed ring wrapped in an array. Short lines
 * and rings repeat their vertices so the geometry stays drawable while it is
 * being built (AddGeomMap's GPS capture does the same).
 */
export function verticesToCoords(mode, vertices) {
  if (!vertices.length) return null;
  const pts = vertices.map(toXyz);
  if (mode === 'point') return pts[0];
  if (mode === 'line') return pts.length === 1 ? [pts[0], pts[0]] : pts;
  return [[...pts, pts[0]]];
}

/**
 * The reverse of `verticesToCoords`, for OpenLayers geometry types. Drops a
 * polygon's closing vertex and consecutive repeats (the placeholders a
 * half-built geometry carries). Missing Z stays null.
 */
export function coordsToVertices(olType, coords) {
  let pts;
  if (olType === 'Point') pts = [coords];
  else if (olType === 'LineString') pts = coords;
  else if (olType === 'Polygon') pts = coords?.[0] ?? [];
  else return [];
  const out = [];
  for (const c of pts) {
    const v = { x: c[0], y: c[1], z: Number.isFinite(c[2]) ? c[2] : null };
    if (!out.length || !samePoint(out[out.length - 1], v)) out.push(v);
  }
  return olType === 'Polygon' && out.length > 1 && samePoint(out[0], out[out.length - 1])
    ? out.slice(0, -1)
    : out;
}

/** Editor mode for an OpenLayers / GeoJSON geometry type name. */
export const modeForType = (type) =>
  ({ Point: 'point', LineString: 'line', Polygon: 'polygon' })[type] ?? null;
