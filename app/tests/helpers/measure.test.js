/**
 * #107: the map measuring tool's arithmetic, and the Z recovery it shares
 * with the geometry editors — without a map.
 */
import { describe, it, expect } from 'vitest';
import Feature from 'ol/Feature';
import VectorSource from 'ol/source/Vector';
import { LineString, Point, Polygon } from 'ol/geom';
import LayerGroup from 'ol/layer/Group';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import OSM from 'ol/source/OSM';
import {
  Z_SNAP_TOL, collectZLines, formatArea, formatDz, formatLength, lineRows, lookupZ,
  measureLine, measurePolygon, polygonRows, rowsText, segmentLabel, sequencesOf,
  snapSources, withZ, withZAt, zAt,
} from '../../src/helpers/measure';

// A source as OpenLayers shapes it, without OpenLayers.
const fakeGeom = (type, coords, stride = 3) => ({
  getType: () => type, getStride: () => stride, getCoordinates: () => coords,
});
const fakeSource = (...geoms) => ({
  getFeatures: () => geoms.map(g => ({ getGeometry: () => g })),
});

// Near the Keros site centre in EPSG:32635.
const E = 380000;
const N = 4083000;

describe('sequencesOf', () => {
  it('returns every ring or line of a geometry as a coordinate sequence', () => {
    const ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
    expect(sequencesOf('Point', [1, 2])).toEqual([[[1, 2]]]);
    expect(sequencesOf('MultiPoint', [[1, 2], [3, 4]])).toEqual([[[1, 2], [3, 4]]]);
    expect(sequencesOf('LineString', ring)).toEqual([ring]);
    expect(sequencesOf('MultiLineString', [ring, ring])).toEqual([ring, ring]);
    expect(sequencesOf('Polygon', [ring, ring])).toEqual([ring, ring]);
    expect(sequencesOf('MultiPolygon', [[ring], [ring, ring]])).toEqual([ring, ring, ring]);
    expect(sequencesOf('Circle', [0, 0])).toEqual([]);
  });
});

describe('collectZLines', () => {
  it('collects sequences from geometries that carry a Z and skips the rest', () => {
    const line3d = fakeGeom('LineString', [[0, 0, 1], [10, 0, 2]]);
    const line2d = fakeGeom('LineString', [[0, 0], [10, 0]], 2);
    const lines = collectZLines([
      fakeSource(line3d, line2d, null),
      null,
      fakeSource(fakeGeom('Polygon', [[[0, 0, 5], [1, 0, 5], [0, 1, 5], [0, 0, 5]]])),
    ]);
    expect(lines).toEqual([
      [[0, 0, 1], [10, 0, 2]],
      [[0, 0, 5], [1, 0, 5], [0, 1, 5], [0, 0, 5]],
    ]);
  });

  it('reads a real OpenLayers source', () => {
    const src = new VectorSource({
      features: [
        new Feature(new LineString([[E, N, 10], [E + 4, N, 12]])),
        new Feature(new Point([E, N])),
        new Feature(new Polygon([[[E, N, 1], [E + 1, N, 1], [E, N + 1, 1], [E, N, 1]]])),
      ],
    });
    const lines = collectZLines([src]);
    expect(lines).toHaveLength(2);
    expect(lookupZ([E + 2, N], lines)).toBeCloseTo(11, 9);
  });
});

describe('lookupZ', () => {
  const lines = [[[0, 0, 10], [10, 0, 20]], [[0, 5, 1], [10, 5, NaN]]];

  it('takes the Z of a vertex within the tolerance', () => {
    expect(lookupZ([0.03, 0], lines)).toBe(10);
  });

  it('takes the nearest of several vertices within the tolerance', () => {
    const close = [[[0, 0, 1]], [[0.01, 0, 2]], [[0.04, 0, 3]]];
    expect(lookupZ([0.012, 0], close)).toBe(2);
  });

  it('passes over a nearer vertex that has no Z', () => {
    expect(lookupZ([0, 0], [[[0, 0, NaN]], [[0.02, 0, 7]]])).toBe(7);
  });

  it('interpolates along an edge both of whose ends have a Z', () => {
    expect(lookupZ([2.5, 0.01], lines)).toBeCloseTo(12.5, 9);
  });

  it('does not interpolate along an edge with an end without Z', () => {
    expect(lookupZ([5, 5], lines)).toBeNull();
  });

  it('gives null beyond the tolerance and beyond an edge’s ends', () => {
    expect(lookupZ([5, Z_SNAP_TOL * 2], lines)).toBeNull();
    expect(lookupZ([10.2, 0], lines)).toBeNull();
  });

  it('honours a wider tolerance when given one', () => {
    expect(lookupZ([5, 0.5], lines, 1)).toBeCloseTo(15, 9);
  });
});

describe('withZ', () => {
  const lines = [[[0, 0, 10], [10, 0, 20]]];

  it('keeps a coordinate that already has a Z, as the same array', () => {
    const c = [5, 0, 99];
    expect(withZ(c, lines)).toBe(c);
  });

  it('fills a missing or NaN Z', () => {
    expect(withZ([5, 0], lines)).toEqual([5, 0, 15]);
    expect(withZ([5, 0, NaN], lines)).toEqual([5, 0, 15]);
  });

  it('leaves a coordinate it cannot place unchanged', () => {
    const c = [5, 3];
    expect(withZ(c, lines)).toBe(c);
  });
});

describe('measureLine', () => {
  it('measures each segment and the total horizontally', () => {
    const m = measureLine([[E, N], [E + 3, N + 4], [E + 3, N + 10]]);
    expect(m.segments.map(s => s.length)).toEqual([5, 6]);
    expect(m.length).toBe(11);
  });

  it('gives Δz and slope length where both ends have a Z', () => {
    const m = measureLine([[E, N, 10], [E + 3, N, 14], [E + 3, N + 4, 13]]);
    expect(m.segments[0]).toEqual({ length: 3, dz: 4, slopeLength: 5 });
    expect(m.segments[1].dz).toBe(-1);
    expect(m.slopeLength).toBeCloseTo(5 + Math.hypot(4, 1), 9);
    expect(m.dz).toBe(3);
  });

  it('reports a fall as a negative Δz', () => {
    expect(measureLine([[0, 0, 12], [1, 0, 10.5]]).dz).toBe(-1.5);
  });

  it('leaves Δz and slope unknown where a height is unknown', () => {
    const m = measureLine([[0, 0, 10], [3, 0], [3, 4, 2]]);
    expect(m.segments.map(s => s.dz)).toEqual([null, null]);
    expect(m.segments[0].slopeLength).toBeNull();
    expect(m.slopeLength).toBeNull();
    expect(m.dz).toBe(-8);
    expect(m.length).toBe(7);
  });

  it('gives no total slope length when only some segments have one', () => {
    const m = measureLine([[0, 0, 1], [3, 0, 1], [3, 4]]);
    expect(m.segments[0].slopeLength).toBe(3);
    expect(m.slopeLength).toBeNull();
  });

  it('ignores a point clicked twice', () => {
    const m = measureLine([[0, 0], [3, 4], [3, 4], [3, 10]]);
    expect(m.segments).toHaveLength(2);
    expect(m.length).toBe(11);
  });

  it('measures nothing from fewer than two points', () => {
    for (const coords of [[], [[0, 0, 1]], undefined]) {
      expect(measureLine(coords)).toEqual({ segments: [], length: 0, slopeLength: null, dz: null });
    }
  });
});

describe('measurePolygon', () => {
  const rect = [[E, N], [E + 10, N], [E + 10, N + 5], [E, N + 5]];

  it('measures area and perimeter, including the closing edge', () => {
    expect(measurePolygon(rect)).toEqual({ area: 50, perimeter: 30 });
  });

  it('gives the same result for a closed ring and either winding', () => {
    expect(measurePolygon([...rect, rect[0]])).toEqual({ area: 50, perimeter: 30 });
    expect(measurePolygon([...rect].reverse())).toEqual({ area: 50, perimeter: 30 });
  });

  it('keeps a square centimetre at UTM northings', () => {
    const tiny = [[E, N], [E + 0.01, N], [E + 0.01, N + 0.01], [E, N + 0.01]];
    expect(measurePolygon(tiny).area).toBeCloseTo(0.0001, 10);
  });

  it('measures the footprint, not the surface, of a sloping polygon', () => {
    const sloping = [[0, 0, 0], [10, 0, 10], [10, 5, 10], [0, 5, 0]];
    expect(measurePolygon(sloping)).toEqual({ area: 50, perimeter: 30 });
  });

  it('has no area with fewer than three distinct points', () => {
    expect(measurePolygon([])).toEqual({ area: 0, perimeter: 0 });
    expect(measurePolygon([[0, 0], [3, 4], [3, 4]])).toEqual({ area: 0, perimeter: 10 });
  });
});

describe('formatting', () => {
  it('shows lengths in cm below a metre, m to two decimals, km from a kilometre', () => {
    expect(formatLength(0)).toBe('0 cm');
    expect(formatLength(0.374)).toBe('37 cm');
    expect(formatLength(0.996)).toBe('1.00 m');
    expect(formatLength(12.3456)).toBe('12.35 m');
    expect(formatLength(1500)).toBe('1.500 km');
    expect(formatLength(-0.2)).toBe('−20 cm');
    expect(formatLength(NaN)).toBe('');
    expect(formatLength(null)).toBe('');
  });

  it('always signs a height difference', () => {
    expect(formatDz(0.35)).toBe('+35 cm');
    expect(formatDz(-1.2)).toBe('−1.20 m');
    expect(formatDz(0.001)).toBe('±0 cm');
    expect(formatDz(null)).toBe('');
  });

  it('shows areas in m², and in ha from a hectare', () => {
    expect(formatArea(0.25)).toBe('0.250 m²');
    expect(formatArea(50)).toBe('50.00 m²');
    expect(formatArea(25000)).toBe('2.50 ha');
    expect(formatArea(undefined)).toBe('');
  });
});

describe('zAt', () => {
  const src = () => new VectorSource({
    features: [
      new Feature(new LineString([[E, N, 10], [E + 10, N, 20]])),
      new Feature(new Point([E + 500, N + 500, 3])),
    ],
  });

  it('finds the Z of a nearby feature through the spatial index', () => {
    expect(zAt([E + 5, N], [src()])).toBeCloseTo(15, 9);
    expect(zAt([E + 500, N + 500], [src()])).toBe(3);
  });

  it('asks the index only about the neighbourhood of the point', () => {
    const s = src();
    const asked = [];
    const spy = { getFeaturesInExtent: (box) => { asked.push(box); return s.getFeaturesInExtent(box); } };
    zAt([E + 5, N], [spy]);
    expect(asked).toEqual([[E + 5 - Z_SNAP_TOL, N - Z_SNAP_TOL, E + 5 + Z_SNAP_TOL, N + Z_SNAP_TOL]]);
  });

  it('falls back to all features for a source without an index, and skips nulls', () => {
    expect(zAt([5, 0], [null, fakeSource(fakeGeom('LineString', [[0, 0, 10], [10, 0, 20]]))])).toBeCloseTo(15, 9);
  });

  it('gives null away from every feature', () => {
    expect(zAt([E + 5, N + 3], [src()])).toBeNull();
    expect(zAt([E, N], [])).toBeNull();
  });

  it('fills a coordinate without Z, and keeps one that has it', () => {
    expect(withZAt([E + 5, N], [src()])).toEqual([E + 5, N, 15]);
    const c = [E + 5, N, 99];
    expect(withZAt(c, [src()])).toBe(c);
    const far = [E + 5, N + 3];
    expect(withZAt(far, [src()])).toBe(far);
  });
});

describe('snapSources', () => {
  const vec = (visible = true) => new VectorLayer({ source: new VectorSource(), visible });

  it('collects the sources of visible vector layers, groups included, tiles not', () => {
    const a = vec();
    const b = vec();
    const tiles = new TileLayer({ source: new OSM() });
    const group = new LayerGroup({ layers: [b] });
    expect(snapSources([tiles, a, group])).toEqual([a.getSource(), b.getSource()]);
  });

  it('passes over hidden layers and everything in a hidden group', () => {
    const hidden = vec(false);
    const inGroup = vec();
    const group = new LayerGroup({ layers: [inGroup], visible: false });
    expect(snapSources([hidden, group])).toEqual([]);
  });

  it('leaves out excluded layers and lists a shared source once', () => {
    const shared = new VectorSource();
    const a = new VectorLayer({ source: shared });
    const b = new VectorLayer({ source: shared });
    const own = vec();
    expect(snapSources([a, b, own], [own])).toEqual([shared]);
  });
});

describe('readout', () => {
  it('labels a segment with its length, and its Δz where known', () => {
    expect(segmentLabel({ length: 3, dz: null })).toBe('3.00 m');
    expect(segmentLabel({ length: 0.5, dz: -0.12 })).toBe('50 cm · Δz −12 cm');
  });

  it('lists distance, then slope, Δz and segment count only where they mean something', () => {
    expect(lineRows(measureLine([[0, 0], [3, 4]]))).toEqual([{ label: 'Distance', value: '5.00 m' }]);
    expect(lineRows(measureLine([[0, 0, 1], [3, 0, 5], [3, 4, 5]]))).toEqual([
      { label: 'Distance', value: '7.00 m' },
      { label: 'Slope distance', value: '9.00 m' },
      { label: 'Δz (end − start)', value: '+4.00 m' },
      { label: 'Segments', value: '2' },
    ]);
    expect(lineRows(measureLine([[0, 0]]))).toEqual([]);
    expect(lineRows(null)).toEqual([]);
  });

  it('lists area and perimeter once there is an area', () => {
    expect(polygonRows(measurePolygon([[0, 0], [10, 0], [10, 5], [0, 5]]))).toEqual([
      { label: 'Area', value: '50.00 m²' },
      { label: 'Perimeter', value: '30.00 m' },
    ]);
    expect(polygonRows(measurePolygon([[0, 0], [10, 0]]))).toEqual([]);
  });

  it('writes rows as text for the clipboard', () => {
    expect(rowsText([{ label: 'Area', value: '50.00 m²' }, { label: 'Perimeter', value: '30.00 m' }]))
      .toBe('Area: 50.00 m²\nPerimeter: 30.00 m');
  });
});
