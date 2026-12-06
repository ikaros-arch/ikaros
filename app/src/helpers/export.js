// Table export helpers: serialize DataGrid rows to CSV / JSON / GeoJSON / XLSX.
// CSV/JSON/GeoJSON are hand-serialized and saved via a Blob + temporary anchor
// (no file-saver dependency). XLSX uses write-excel-file (browser build).
import writeXlsxFile from 'write-excel-file/browser';

// Columns that don't belong in tabular (CSV/XLSX) output — geometry/blob fields.
// Geometry is surfaced via GeoJSON export instead.
const ATTR_EXCLUDE = new Set([
  'geojson', 'geom', 'geom_4326', 'geom_contexts', 'geometry',
]);

// Flatten any value to a spreadsheet-friendly string.
export const flattenValue = (v) => {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(flattenValue).join('; ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

const parseMaybeJson = (v) => {
  if (!v) return null;
  if (typeof v === 'object') return v;
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch { return null; }
  }
  return null;
};

// Extract a GeoJSON geometry from a row's `geojson` field, or null.
// Accepts a bare geometry, a Feature, or a JSON string of either.
export const getGeometry = (row) => {
  const g = parseMaybeJson(row?.geojson);
  if (!g || typeof g !== 'object') return null;
  if (g.type === 'Feature') return g.geometry || null;
  if (g.type && g.coordinates) return g; // bare geometry
  return null;
};

export const hasGeometry = (rows) => (rows || []).some((r) => getGeometry(r));

// Build the export column model [{ header, value(row) }] from the grid's
// (visible) column defs, skipping id/link/action and geometry columns.
export const resolveColumns = (columns, rows) => {
  if (columns && columns.length) {
    return columns
      .filter((c) => c.field
        && !c.field.startsWith('__')          // __check__ etc.
        && c.field !== 'link'                 // synthetic link icon column
        && c.field !== 'actions'
        && c.type !== 'actions'
        && !ATTR_EXCLUDE.has(c.field))
      .map((c) => ({ header: c.headerName || c.field, value: (r) => flattenValue(r[c.field]) }));
  }
  // Fallback: derive from row keys (single-record export, later iteration).
  const keys = new Set();
  (rows || []).forEach((r) => Object.keys(r || {}).forEach((k) => { if (!ATTR_EXCLUDE.has(k)) keys.add(k); }));
  return Array.from(keys).map((k) => ({ header: k, value: (r) => flattenValue(r[k]) }));
};

const csvEscape = (val) => {
  const s = val === null || val === undefined ? '' : String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const rowsToCsv = (rows, cols) => {
  const header = cols.map((c) => csvEscape(c.header)).join(',');
  const lines = (rows || []).map((r) => cols.map((c) => csvEscape(c.value(r))).join(','));
  return '﻿' + [header, ...lines].join('\r\n'); // BOM for Excel UTF-8
};

// FeatureCollection from rows that carry geometry; properties = flattened attrs.
export const rowsToGeoJson = (rows) => {
  const features = [];
  (rows || []).forEach((row) => {
    const geometry = getGeometry(row);
    if (!geometry) return;
    const props = {};
    Object.keys(row || {}).forEach((k) => { if (!ATTR_EXCLUDE.has(k)) props[k] = flattenValue(row[k]); });
    features.push({ type: 'Feature', geometry, properties: props });
  });
  return { type: 'FeatureCollection', features };
};

const safeName = (n) => (n || 'export').replace(/[^\p{L}\p{N}_-]+/gu, '_');

const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const saveText = (content, filename, mime) =>
  saveBlob(new Blob([content], { type: mime }), filename);

export const downloadCsv = (rows, cols, filename) =>
  saveText(rowsToCsv(rows, cols), `${safeName(filename)}.csv`, 'text/csv;charset=utf-8');

export const downloadJson = (data, filename) =>
  saveText(JSON.stringify(data, null, 2), `${safeName(filename)}.json`, 'application/json');

export const downloadGeoJson = (rows, filename) =>
  saveText(JSON.stringify(rowsToGeoJson(rows), null, 2), `${safeName(filename)}.geojson`, 'application/geo+json');

export const downloadXlsx = async (rows, cols, filename) => {
  // write-excel-file v4: `columns` with header + a cell(row) fn returning {value, type}.
  const columns = cols.map((c) => ({
    header: c.header,
    cell: (r) => ({ value: c.value(r) ?? '', type: String }),
  }));
  const blob = await writeXlsxFile(rows || [], { columns }).toBlob();
  saveBlob(blob, `${safeName(filename)}.xlsx`);
};
