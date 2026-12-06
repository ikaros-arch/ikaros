/**
 * #84: the crop outline, without a map: what is kept of what was drawn, what
 * is wrong with it, and the value stored.
 */
import { describe, it, expect } from 'vitest';
import {
  clipEwkt, clipPolygons, clipPolygonsFromGeoJSON, clipProblem, polygonsExtent, ringCrossesItself,
} from '../../src/helpers/rasterCrop';

const SQUARE = [[[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]];
const BOWTIE = [[[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]];
const FOOTPRINT = [0, 0, 100, 100];

describe('clipPolygons', () => {
  it('keeps a drawn polygon as it is', () => {
    expect(clipPolygons([SQUARE])).toEqual([SQUARE]);
  });

  it('drops heights, closes an open ring and removes points clicked twice', () => {
    const drawn = [[[10, 10, 5], [20, 10, 5], [20, 10, 5], [20, 20, 5], [10, 20, 5]]];
    expect(clipPolygons([drawn])).toEqual([SQUARE]);
  });

  it('drops what has no area: two points, a line, a polygon with unusable coordinates', () => {
    expect(clipPolygons([[[[0, 0], [5, 5], [0, 0]]]])).toEqual([]);
    expect(clipPolygons([[[[0, 0], [5, 5], [10, 10], [0, 0]]]])).toEqual([]);
    expect(clipPolygons([[[[0, 0], ['x', 5], [10, 0], [0, 0]]]])).toEqual([]);
    expect(clipPolygons([null, 'polygon', [], [[]], [[[5, 5]]]])).toEqual([]);
    expect(clipPolygons(null)).toEqual([]);
  });

  it('keeps the good polygons when one is bad, and a polygon whose hole is bad without the hole', () => {
    const hole = [[12, 12], [14, 12], [14, 14], [12, 12]];
    expect(clipPolygons([[[[0, 0], [1, 1]]], SQUARE])).toEqual([SQUARE]);
    expect(clipPolygons([[SQUARE[0], hole, [[1, 1], [2, 2]]]])).toEqual([[SQUARE[0], hole]]);
  });
});

describe('clipPolygonsFromGeoJSON', () => {
  it('reads a stored outline, as an object or as text', () => {
    const stored = { type: 'MultiPolygon', crs: { type: 'name', properties: { name: 'EPSG:32635' } }, coordinates: [SQUARE, SQUARE] };
    expect(clipPolygonsFromGeoJSON(stored)).toEqual([SQUARE, SQUARE]);
    expect(clipPolygonsFromGeoJSON(JSON.stringify(stored))).toEqual([SQUARE, SQUARE]);
    expect(clipPolygonsFromGeoJSON({ type: 'Polygon', coordinates: SQUARE })).toEqual([SQUARE]);
  });

  it('is empty for no outline or anything else', () => {
    for (const value of [null, undefined, '', 'not json', { type: 'Point', coordinates: [1, 2] }, 42]) {
      expect(clipPolygonsFromGeoJSON(value)).toEqual([]);
    }
  });
});

describe('ringCrossesItself', () => {
  it('finds a figure of eight, and not a plain or a concave ring', () => {
    expect(ringCrossesItself(BOWTIE[0])).toBe(true);
    expect(ringCrossesItself(SQUARE[0])).toBe(false);
    expect(ringCrossesItself([[0, 0], [10, 0], [10, 10], [5, 3], [0, 10], [0, 0]])).toBe(false);
    expect(ringCrossesItself([[0, 0], [10, 0], [5, 8], [0, 0]])).toBe(false);
  });
});

describe('clipProblem', () => {
  it('is null for an outline over the raster', () => {
    expect(clipProblem([SQUARE], FOOTPRINT)).toBeNull();
    expect(clipProblem([SQUARE])).toBeNull();
  });

  it('asks for an outline when nothing usable was drawn', () => {
    expect(clipProblem([], FOOTPRINT)).toMatch(/Draw an outline/);
    expect(clipProblem([[[[0, 0], [1, 1]]]], FOOTPRINT)).toMatch(/Draw an outline/);
  });

  it('refuses an outline that crosses itself, in the outer ring or a hole', () => {
    expect(clipProblem([BOWTIE], FOOTPRINT)).toMatch(/crosses itself/);
    expect(clipProblem([SQUARE, BOWTIE], FOOTPRINT)).toMatch(/crosses itself/);
    const crossingHole = [[12, 12], [18, 18], [18, 12], [12, 18], [12, 12]];
    expect(clipProblem([[SQUARE[0], crossingHole]], FOOTPRINT)).toMatch(/crosses itself/);
  });

  it('refuses an outline wholly beside the raster, on any side, and accepts one that reaches over its edge', () => {
    const at = (dx, dy) => [[SQUARE[0].map(([x, y]) => [x + dx, y + dy])]];
    for (const [dx, dy] of [[200, 0], [-200, 0], [0, 200], [0, -200]]) {
      expect(clipProblem(at(dx, dy), FOOTPRINT)).toMatch(/beside the raster/);
    }
    expect(clipProblem(at(85, 0), FOOTPRINT)).toBeNull();     // 95..105: over the right edge
    expect(clipProblem(at(90, 0), FOOTPRINT)).toMatch(/beside/);   // 100..110: only touches it
    expect(clipProblem(at(200, 0), null)).toBeNull();         // no footprint known: not judged
  });
});

describe('polygonsExtent', () => {
  it('spans every polygon', () => {
    expect(polygonsExtent([SQUARE, [[[30, -5], [40, -5], [40, 5], [30, -5]]]])).toEqual([10, -5, 40, 20]);
  });
});

describe('clipEwkt', () => {
  it('writes a multipolygon that names EPSG:32635 itself', () => {
    expect(clipEwkt([SQUARE])).toBe('SRID=32635;MULTIPOLYGON(((10 10,20 10,20 20,10 20,10 10)))');
  });

  it('keeps every part and every hole', () => {
    const hole = [[12, 12], [14, 12], [14, 14], [12, 12]];
    expect(clipEwkt([[SQUARE[0], hole], [[[30, 30], [40, 30], [40, 40], [30, 30]]]]))
      .toBe('SRID=32635;MULTIPOLYGON(((10 10,20 10,20 20,10 20,10 10),(12 12,14 12,14 14,12 12)),((30 30,40 30,40 40,30 30)))');
  });

  it('rounds to millimetres and never writes an exponent', () => {
    const ring = [[357000.12345, 4083000.98765], [357010, 4083000], [357010, 4083010.0004], [357000.12345, 4083000.98765]];
    expect(clipEwkt([[ring]])).toBe('SRID=32635;MULTIPOLYGON(((357000.123 4083000.988,357010 4083000,357010 4083010,357000.123 4083000.988)))');
    expect(clipEwkt([[[[0.0000001, 0], [10, 0], [10, 10], [0.0000001, 0]]]])).not.toMatch(/e/i);
  });

  it('is null when nothing usable was drawn', () => {
    expect(clipEwkt([])).toBeNull();
    expect(clipEwkt([[[[0, 0], [1, 1]]]])).toBeNull();
  });
});
