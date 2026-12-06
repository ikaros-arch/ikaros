/**
 * styles.js
 *
 * OpenLayers style factories for the excavation context map.
 *
 * geom_contexts.geometry_type values observed in production:
 *   "Opening Polygon", "Closing Polygon",
 *   "Opening Elevations", "Closing Elevations"   (MultiPoint with Z)
 *   "Section Line", "Plan", …
 *
 * Colours mirror the light-weight palette used in the previous MapTest.
 */

import { Style, Fill, Stroke, Circle as CircleStyle, Text } from 'ol/style';
import { Point } from 'ol/geom';

// ── Colour palette ────────────────────────────────────────────────────────────

const COLORS = {
  opening:    { fill: 'rgba(144, 238, 144, 0.5)', stroke: '#2d7a2d' },
  closing:    { fill: 'rgba(255, 182, 193, 0.5)', stroke: '#9b3a4a' },
  elevation:  { fill: 'rgba(255, 255, 0, 0.4)',   stroke: '#888800' },
  default:    { fill: 'rgba(0, 123, 255, 0.3)',   stroke: '#0055bb' },
  trench:     { fill: 'rgba(200, 200, 200, 0.15)', stroke: '#555555' },
  sibling:    { fill: 'rgba(150, 150, 150, 0.2)', stroke: '#888888' },
  topoFixed:  { fill: 'rgba(255, 140, 0, 0.8)',   stroke: '#c06000' },
  topoPgram:  { fill: 'rgba(255, 0, 128, 0.8)',   stroke: '#aa0044' },
  topoDefault:{ fill: 'rgba(180, 180, 180, 0.9)', stroke: '#555555' },
};

// Selection highlight — thick white halo + yellow outer stroke
const SELECTION_STROKE = [
  new Stroke({ color: 'white',  width: 7 }),
  new Stroke({ color: '#f5a623', width: 4 }),
];

/**
 * Wrap a base style (or array of styles) with the selection highlight strokes.
 * Works for polygon, line, and point geometry types.
 */
export function applySelectionHighlight(baseStyles) {
  const arr = Array.isArray(baseStyles) ? baseStyles : [baseStyles];
  // Prepend two halo styles so they render beneath the base colour
  return [
    ...SELECTION_STROKE.map(stroke => new Style({ stroke })),
    ...arr,
  ];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function pickColors(geomType) {
  if (!geomType) return COLORS.default;
  const t = geomType.toLowerCase();
  if (t.includes('opening')) return COLORS.opening;
  if (t.includes('closing')) return COLORS.closing;
  if (t.includes('elevation')) return COLORS.elevation;
  return COLORS.default;
}

function basePolygonStyle(colors) {
  return new Style({
    fill: new Fill({ color: colors.fill }),
    stroke: new Stroke({ color: colors.stroke, width: 2 }),
  });
}

// ── Context geometry style ────────────────────────────────────────────────────

/**
 * Style function for features loaded from geom_contexts.
 * Dispatches on the actual OL geometry type so that Point/MultiPoint,
 * LineString/MultiLineString, and Polygon/MultiPolygon all render correctly.
 *
 * MultiPoint (elevation readings) → one dot+Z-label per coordinate.
 * MultiPoint (other)              → one dot per coordinate, no label.
 * Line/MultiLine                  → coloured stroke, no fill.
 * Polygon/MultiPolygon            → coloured fill + stroke.
 */
export function contextFeatureStyle(feature) {
  const geomType = feature.get('geometry_type') || '';
  const colors = pickColors(geomType);
  const geometry = feature.getGeometry();
  if (!geometry) return null;

  const kind = geometry.getType(); // e.g. 'MultiPolygon', 'MultiPoint', 'MultiLineString'

  // ── Point / MultiPoint ────────────────────────────────────────────────────
  if (kind === 'Point' || kind === 'MultiPoint') {
    const isElevation = geomType.toLowerCase().includes('elevation');
    const suffix = geomType.toLowerCase().includes('opening') ? ' (op)'
                 : geomType.toLowerCase().includes('closing') ? ' (cl)'
                 : '';

    const coords = kind === 'MultiPoint'
      ? geometry.getCoordinates()
      : [geometry.getCoordinates()];

    return coords.map(coord => {
      const z = coord.length > 2 ? coord[2] : null;
      return new Style({
        geometry: new Point(coord),
        image: new CircleStyle({
          radius: isElevation ? 5 : 4,
          fill: new Fill({ color: colors.fill }),
          stroke: new Stroke({ color: colors.stroke, width: 1.5 }),
        }),
        ...(isElevation && z != null ? {
          text: new Text({
            text: `${Number(z).toFixed(2)}m${suffix}`,
            font: 'bold 11px Arial, sans-serif',
            fill: new Fill({ color: '#000' }),
            stroke: new Stroke({ color: '#fff', width: 2.5 }),
            offsetY: -14,
          }),
        } : {}),
      });
    });
  }

  // ── LineString / MultiLineString ──────────────────────────────────────────
  if (kind === 'LineString' || kind === 'MultiLineString') {
    return new Style({
      stroke: new Stroke({ color: colors.stroke, width: 2 }),
    });
  }

  // ── Polygon / MultiPolygon (default) ──────────────────────────────────────
  return basePolygonStyle(colors);
}

// ── Reference layer styles ────────────────────────────────────────────────────

export function trenchOutlineStyle(feature) {
  const title = feature && (feature.get('title') || feature.get('identifier'));
  return new Style({
    fill: new Fill({ color: COLORS.trench.fill }),
    stroke: new Stroke({ color: COLORS.trench.stroke, width: 1.5, lineDash: [6, 4] }),
    text: title ? new Text({
      text: String(title),
      font: 'bold 13px Arial, sans-serif',
      fill: new Fill({ color: '#333' }),
      stroke: new Stroke({ color: '#fff', width: 3 }),
      overflow: true,
      placement: 'point',
    }) : undefined,
  });
}

// ── Record-point styles (bag / parent bag / parent find) ───────────────────

/**
 * Highlight point for the record currently being viewed (i.e. the bag's own
 * point, or the bag-point for an analysis record). Bright yellow star-like
 * marker with a white halo so it stands out from topo points.
 */
export function bagPointStyle(feature) {
  const label = feature && feature.get('label');
  return [
    new Style({
      image: new CircleStyle({
        radius: 11,
        fill: new Fill({ color: 'rgba(255, 255, 255, 0.95)' }),
        stroke: new Stroke({ color: '#000', width: 1 }),
      }),
    }),
    new Style({
      image: new CircleStyle({
        radius: 7,
        fill: new Fill({ color: '#ffd400' }),
        stroke: new Stroke({ color: '#7a5a00', width: 2 }),
      }),
      text: label ? new Text({
        text: String(label),
        font: 'bold 12px Arial, sans-serif',
        fill: new Fill({ color: '#000' }),
        stroke: new Stroke({ color: '#fff', width: 3 }),
        offsetY: -16,
      }) : undefined,
    }),
  ];
}

export function parentBagPointStyle(feature) {
  const label = feature && feature.get('label');
  return new Style({
    image: new CircleStyle({
      radius: 6,
      fill: new Fill({ color: '#ff9800' }),
      stroke: new Stroke({ color: '#7a4a00', width: 1.5 }),
    }),
    text: label ? new Text({
      text: String(label),
      font: '11px Arial, sans-serif',
      fill: new Fill({ color: '#7a4a00' }),
      stroke: new Stroke({ color: '#fff', width: 2.5 }),
      offsetY: -14,
    }) : undefined,
  });
}

export function parentFindPointStyle(feature) {
  const label = feature && feature.get('label');
  return new Style({
    image: new CircleStyle({
      radius: 6,
      fill: new Fill({ color: '#e53935' }),
      stroke: new Stroke({ color: '#5d0000', width: 1.5 }),
    }),
    text: label ? new Text({
      text: String(label),
      font: '11px Arial, sans-serif',
      fill: new Fill({ color: '#5d0000' }),
      stroke: new Stroke({ color: '#fff', width: 2.5 }),
      offsetY: -14,
    }) : undefined,
  });
}

// Small grey dot for sibling finds in the same context (Find map).
export function siblingFindPointStyle() {
  return new Style({
    image: new CircleStyle({
      radius: 4,
      fill: new Fill({ color: 'rgba(120, 120, 120, 0.8)' }),
      stroke: new Stroke({ color: '#444', width: 1 }),
    }),
  });
}

// Lightly-shaded outline for non-current trenches on the Trench map.
export function siblingTrenchStyle(feature) {
  const title = feature && (feature.get('title') || feature.get('identifier'));
  return new Style({
    fill: new Fill({ color: 'rgba(120, 120, 120, 0.06)' }),
    stroke: new Stroke({ color: '#888', width: 1, lineDash: [4, 4] }),
    text: title ? new Text({
      text: String(title),
      font: '11px Arial, sans-serif',
      fill: new Fill({ color: '#666' }),
      stroke: new Stroke({ color: '#fff', width: 2 }),
      overflow: true,
      placement: 'point',
    }) : undefined,
  });
}

// Bolder version of the trench outline for the focused trench on the
// Trench map.
export function currentTrenchStyle(feature) {
  const title = feature && (feature.get('title') || feature.get('identifier'));
  return new Style({
    fill: new Fill({ color: 'rgba(255, 212, 0, 0.10)' }),
    stroke: new Stroke({ color: '#7a5a00', width: 2.5 }),
    text: title ? new Text({
      text: String(title),
      font: 'bold 14px Arial, sans-serif',
      fill: new Fill({ color: '#333' }),
      stroke: new Stroke({ color: '#fff', width: 3 }),
      overflow: true,
      placement: 'point',
    }) : undefined,
  });
}

export function siblingContextStyle() {
  return new Style({
    fill: new Fill({ color: COLORS.sibling.fill }),
    stroke: new Stroke({ color: COLORS.sibling.stroke, width: 1 }),
  });
}

/**
 * Topo-point style — colour varies by topo_point_type label.
 * Labels containing "fixed" → orange; "photogrammetry" → pink; else grey.
 */
export function topoPointStyle(feature) {
  const typeLabel = (feature.get('topo_point_type') || '').toLowerCase();
  let colors = COLORS.topoDefault;
  if (typeLabel.includes('fixed')) colors = COLORS.topoFixed;
  else if (typeLabel.includes('photogramm')) colors = COLORS.topoPgram;

  const identifier = feature.get('identifier') || '';
  const z = feature.get('z');
  const labelText = z != null
    ? `${identifier}\n${Number(z).toFixed(2)}m`
    : identifier;

  return new Style({
    image: new CircleStyle({
      radius: 5,
      fill: new Fill({ color: colors.fill }),
      stroke: new Stroke({ color: colors.stroke, width: 1.5 }),
    }),
    text: new Text({
      text: labelText,
      font: '10px Arial, sans-serif',
      fill: new Fill({ color: '#000' }),
      stroke: new Stroke({ color: '#fff', width: 2 }),
      offsetX: 10,
      textAlign: 'left',
    }),
  });
}

// ── ASU style (purple — used on Context, Find, Media, RelatedContext maps)
export function asuStyle() {
  return new Style({
    fill:   new Fill({ color: 'rgba(156, 39, 176, 0.10)' }),
    stroke: new Stroke({ color: '#9c27b0', width: 1.5 }),
  });
}

// ── Media (photo / photogrammetry) styles ─────────────────────────────────
export function mediaPointStyle() {
  return new Style({
    image: new CircleStyle({
      radius: 7,
      fill:   new Fill({ color: '#ffd54f' }),
      stroke: new Stroke({ color: '#7a5a00', width: 2 }),
    }),
  });
}

export function mediaPolyStyle() {
  return new Style({
    fill:   new Fill({ color: 'rgba(255, 213, 79, 0.30)' }),
    stroke: new Stroke({ color: '#7a5a00', width: 2 }),
  });
}

/**
 * Photogrammetry target style — black dot inside white circle, with the
 * target identifier as a label. Removed targets are greyed out.
 */
export function targetStyle(feature) {
  const removed = feature.get('status') === 'removed';
  const circleStroke = removed ? '#9e9e9e' : '#000000';
  const circleFill   = removed ? '#f0f0f0' : '#ffffff';
  const labelFill    = removed ? '#9e9e9e' : '#000000';
  const labelHalo    = removed ? '#f0f0f0' : '#ffffff';
  return new Style({
    image: new CircleStyle({
      radius: 6,
      fill:   new Fill({ color: circleFill }),
      stroke: new Stroke({ color: circleStroke, width: 1.5 }),
    }),
    text: new Text({
      text: feature.get('identifier') || '',
      font: '11px sans-serif',
      offsetY: -12,
      fill:   new Fill({ color: labelFill }),
      stroke: new Stroke({ color: labelHalo, width: 3 }),
    }),
  });
}
