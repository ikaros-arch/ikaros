/**
 * #111: typed and pasted coordinates → geometry vertices.
 */
import { describe, it, expect } from 'vitest';
import proj4 from 'proj4';
import EMLID_CSV from '../fixtures/emlidExport.csv?raw';
import {
  appendVertices, checkVertices, coordsToVertices, detectHeader, dropClosingVertex,
  fillMissingZ, modeForType, parseCoordinateText, parseCsvText, parseEmlidText,
  parseGeoJsonText, parseNumber, parseRowsText, splitDelimited, verticesExtent,
  verticesToCoords,
} from '../../src/helpers/coordinateEntry';

// Emlid Flow CSV export, as exported (#111); only the Author column is
// replaced with a placeholder.
const EMLID_CSV_POINTS = [
  { x: 375827.544, y: 4083258.983, z: 12.873 },
  { x: 375827.704, y: 4083258.161, z: 12.937 },
  { x: 375826.983, y: 4083257.953, z: 12.908 },
  { x: 375826.708, y: 4083258.870, z: 12.871 },
];

// Total-station style export: point number, E, N, Z, code (#111).
const NUMBERED_ROWS = [
  [1, '375827.510', '4083259.141', '13.108'],
  [2, '375827.612', '4083258.557', '13.141'],
  [3, '375827.679', '4083258.240', '13.147'],
  [4, '375826.955', '4083257.986', '13.010'],
  [5, '375826.728', '4083258.874', '13.032'],
];
const numbered = (sep) => NUMBERED_ROWS.map(r => [...r, 'ASU_49'].join(sep)).join('\n');
const NUMBERED_POINTS = NUMBERED_ROWS.map(([, x, y, z]) => ({ x: +x, y: +y, z: +z }));

const UTM35 = '+proj=utm +zone=35 +datum=WGS84 +units=m +no_defs';
const toUtm = ([lon, lat]) => proj4('EPSG:4326', UTM35, [lon, lat]);
const toLonLat = ([x, y]) => proj4(UTM35, 'EPSG:4326', [x, y]);

// Emlid Flow "copy point", exactly as copied from the app (#111).
const EMLID_POINT = `Easting

375827.510 m

Northing

4083259.141 m

Elevation

13.108 m
`;
const EMLID_POINT_2 = EMLID_POINT
  .replace('375827.510', '375830.002')
  .replace('4083259.141', '4083262.500')
  .replace('13.108', '13.250');

const P1 = { x: 375827.51, y: 4083259.141, z: 13.108 };
const P2 = { x: 375830.002, y: 4083262.5, z: 13.25 };

// Keros site centre in EPSG:32635.
const CENTER = toUtm([25.64687372, 36.89245276]);

describe('parseNumber', () => {
  it.each([
    ['375827.510 m', 375827.51],
    ['13,108', 13.108],
    ['13,108 m', 13.108],
    ['4,083,259.141', 4083259.141],
    ['4 083 259.141', 4083259.141],
    ['4 083 259,141', 4083259.141],
    ['−2.5 m', -2.5],
    ['  -0.75  ', -0.75],
    ['12 metres', 12],
    [42, 42],
  ])('reads %j as %d', (raw, expected) => {
    expect(parseNumber(raw)).toBeCloseTo(expected, 6);
  });

  it.each(['', 'abc', '42 ft', '1.2.3', '12 m m', null, undefined, NaN])(
    'rejects %j', (raw) => {
      expect(parseNumber(raw)).toBeNaN();
    });
});

describe('parseEmlidText', () => {
  it('reads the copied point exactly', () => {
    expect(parseEmlidText(EMLID_POINT)).toEqual({ vertices: [P1], errors: [] });
  });

  it('reads several points pasted together, in order', () => {
    const { vertices, errors } = parseEmlidText(EMLID_POINT + '\n' + EMLID_POINT_2);
    expect(errors).toEqual([]);
    expect(vertices).toEqual([P1, P2]);
  });

  it('tolerates CRLF, no blank lines, no unit and same-line values', () => {
    const text = 'Easting: 375827,510\r\nNorthing\r\n4083259.141\r\nElevation 13.108';
    expect(parseEmlidText(text)).toEqual({ vertices: [P1], errors: [] });
  });

  it('ignores the other fields of a copy', () => {
    const text = `Name\nP7\nLatitude\n36.89°\n${EMLID_POINT}Antenna height\n1.8 m`;
    expect(parseEmlidText(text)).toEqual({ vertices: [P1], errors: [] });
  });

  it('reports a point without elevation instead of guessing one', () => {
    const text = EMLID_POINT_2.split('Elevation')[0] + EMLID_POINT;
    const { vertices, errors } = parseEmlidText(text);
    expect(vertices).toEqual([P1]);
    expect(errors).toEqual(['Point 1: no Elevation']);
  });

  it('reports an unreadable value and drops that point', () => {
    const { vertices, errors } = parseEmlidText(EMLID_POINT.replace('13.108 m', '43.0 ft'));
    expect(vertices).toEqual([]);
    expect(errors).toEqual(['Point 1: could not read Elevation "43.0 ft" as metres']);
  });
});

describe('parseRowsText', () => {
  it('reads space-, tab-, semicolon- and comma-separated rows', () => {
    const text = [
      '375827.510 4083259.141 13.108',
      '375830.002\t4083262.500\t13.250',
      '375827,510; 4083259,141; 13,108',
      '375830.002,4083262.500,13.250',
    ].join('\n');
    expect(parseRowsText(text)).toEqual({ vertices: [P1, P2, P1, P2], errors: [] });
  });

  it('skips one header line and leading point names', () => {
    const text = 'Name,E,N,Z\nP1,375827.510,4083259.141,13.108\nP2,375830.002,4083262.500,13.250';
    expect(parseRowsText(text)).toEqual({ vertices: [P1, P2], errors: [] });
  });

  it('leaves z null for two-column rows', () => {
    expect(parseRowsText('375827.51 4083259.141').vertices)
      .toEqual([{ x: 375827.51, y: 4083259.141, z: null }]);
  });

  it('reports rows it cannot read, by line number', () => {
    const { vertices, errors } = parseRowsText('375827.51 4083259.141 13.1\nfoo bar\n1 2 3 4 5');
    expect(vertices).toHaveLength(1);
    expect(errors).toEqual([
      'Line 2: no coordinates in "foo bar"',
      'Line 3: expected E N Z, got "1 2 3 4 5"',
    ]);
  });
});

describe('rows with point numbers and codes', () => {
  it.each([['tab', '\t'], ['comma', ','], ['space', ' ']])('reads %s-separated rows', (_, sep) => {
    expect(parseRowsText(numbered(sep))).toEqual({ vertices: NUMBERED_POINTS, errors: [] });
    expect(parseCoordinateText(numbered(sep)).kind).toBe('rows');
  });

  it.each(['1.5', '2.0'])('does not take a decimal first value (%s) for a point number', (first) => {
    expect(parseRowsText(`${first} 375827.51 4083259.141 13.108`).errors[0]).toMatch(/expected E N Z/);
  });
});

describe('a point-number column across the paste', () => {
  // As pasted while testing #111: row 4 has lost its elevation.
  const text = [
    '1,375827.510,4083259.141,13.108,ASU_49',
    '2,375827.612,4083258.557,13.141,ASU_49',
    '4,375826.955,4083257.986,ASU_49',
  ].join('\n');

  it('reads a row missing its elevation as E N, not as number-as-easting', () => {
    const { vertices, errors } = parseRowsText(text);
    expect(errors).toEqual([]);
    expect(vertices[2]).toEqual({ x: 375826.955, y: 4083257.986, z: null });
  });

  it('so the check reports the missing elevation', () => {
    const { vertices } = parseRowsText(text);
    expect(checkVertices(vertices).errors).toEqual(['Vertex 3: no elevation']);
  });

  it('leaves three-number rows alone when no row has a point number', () => {
    expect(parseRowsText('375827.51 4083259.141 13.108\n375830.002 4083262.5 13.25').vertices)
      .toEqual([P1, P2]);
    // Whole-metre coordinates look like point numbers; without a numbered
    // row they must still read as E N Z.
    expect(parseRowsText('375827 4083259 13\n375830 4083262 14').vertices).toEqual([
      { x: 375827, y: 4083259, z: 13 }, { x: 375830, y: 4083262, z: 14 },
    ]);
  });
});

describe('CSV with a header row', () => {
  it('reads the Emlid Flow export by column name', () => {
    const r = parseCoordinateText(EMLID_CSV);
    expect(r.kind).toBe('csv');
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.vertices).toEqual(EMLID_CSV_POINTS);
  });

  it('never takes "Easting RMS" or "Ellipsoidal height" for a coordinate', () => {
    const { cols } = detectHeader(EMLID_CSV);
    expect(cols).toMatchObject({ x: 4, y: 5, z: 6, name: 0, code: 1, status: 19, cs: 34 });
  });

  it('is read the same with the columns in another order', () => {
    const text = 'Elevation;Northing;Easting;Easting RMS\n13,108;4083259,141;375827,510;0,012';
    expect(parseCsvText(text)).toEqual({
      vertices: [{ x: 375827.51, y: 4083259.141, z: 13.108 }], errors: [], warnings: [],
    });
  });

  it('leaves z null without an elevation column', () => {
    expect(parseCsvText('E,N\n375827.51,4083259.141').vertices)
      .toEqual([{ x: 375827.51, y: 4083259.141, z: null }]);
  });

  it('refuses another coordinate system', () => {
    const text = EMLID_CSV.replaceAll('WGS 84 / UTM zone 35N + EGM2008 height', 'GGRS87 / Greek Grid');
    expect(parseCsvText(text).errors).toEqual(['Coordinates are in "GGRS87 / Greek Grid", not UTM zone 35N']);
  });

  it('warns about a float solution and about mixed codes', () => {
    const lines = EMLID_CSV.trim().split('\n');
    lines[2] = lines[2].replace(',FIX,', ',FLOAT,').replace('ASU_50', 'ASU_51');
    const r = parseCsvText(lines.join('\n'));
    expect(r.vertices).toHaveLength(4);
    expect(r.warnings).toEqual([
      'Not an RTK fix: "12*3 close 14*1 open point 2" (FLOAT)',
      'Rows have 2 different codes (ASU_50, ASU_51) — they will become one geometry',
    ]);
  });

  it('reports an unreadable row by its name', () => {
    const r = parseCsvText('Name,Easting,Northing,Elevation\nP1,375827.51,abc,13.1');
    expect(r.vertices).toEqual([]);
    expect(r.errors).toEqual(['Point "P1": could not read Northing']);
  });

  it('splitDelimited honours quotes', () => {
    expect(splitDelimited('a,"b,c","say ""hi""",', ',')).toEqual(['a', 'b,c', 'say "hi"', '']);
  });

  it('detectHeader ignores rows without easting/northing columns', () => {
    expect(detectHeader(numbered(','))).toBeNull();
    expect(detectHeader('Name,Code,Elevation')).toBeNull();
    expect(detectHeader('375827.51 4083259.141 13.1')).toBeNull();
  });
});

describe('parseGeoJsonText', () => {
  const ll1 = toLonLat([P1.x, P1.y]);
  const ll2 = toLonLat([P2.x, P2.y]);
  const ll3 = toLonLat([P1.x + 5, P1.y]);

  const expectVertex = (v, p) => {
    expect(v.x).toBeCloseTo(p.x, 3);
    expect(v.y).toBeCloseTo(p.y, 3);
    expect(v.z).toBe(p.z);
  };

  it('reprojects a WGS84 point and keeps its Z', () => {
    const r = parseGeoJsonText(JSON.stringify({ type: 'Point', coordinates: [...ll1, 13.108] }), { toUtm });
    expect(r.errors).toEqual([]);
    expect(r.mode).toBe('point');
    expect(r.crs).toBe('EPSG:4326');
    expectVertex(r.vertices[0], P1);
  });

  it('reads a polygon Feature and drops the closing vertex', () => {
    const ring = [[...ll1, 1], [...ll2, 2], [...ll3, 3], [...ll1, 1]];
    const r = parseGeoJsonText(JSON.stringify({
      type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] },
    }), { toUtm });
    expect(r.mode).toBe('polygon');
    expect(r.vertices.map(v => v.z)).toEqual([1, 2, 3]);
  });

  it('reads UTM coordinates named by a crs member, without reprojecting', () => {
    const r = parseGeoJsonText(JSON.stringify({
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::32635' } },
      features: [{ type: 'Feature', geometry: {
        type: 'LineString', coordinates: [[P1.x, P1.y, P1.z], [P2.x, P2.y, P2.z]],
      } }],
    }));
    expect(r).toEqual({ mode: 'line', vertices: [P1, P2], crs: 'EPSG:32635', errors: [], warnings: [] });
  });

  it('guesses UTM for large coordinates without a crs, with a warning', () => {
    const r = parseGeoJsonText(JSON.stringify({ type: 'Point', coordinates: [P1.x, P1.y, P1.z] }));
    expect(r.vertices).toEqual([P1]);
    expect(r.crs).toBe('EPSG:32635');
    expect(r.warnings).toHaveLength(1);
  });

  it('leaves z null when the GeoJSON is 2D', () => {
    const r = parseGeoJsonText(JSON.stringify({ type: 'Point', coordinates: ll1 }), { toUtm });
    expect(r.vertices[0].z).toBeNull();
  });

  it.each([
    ['not json', /Not valid JSON/],
    ['{"type":"Point"}', /malformed/],
    [JSON.stringify({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]], [[0.2, 0.2], [0.3, 0.2], [0.3, 0.3], [0.2, 0.2]]] }), /holes/],
    [JSON.stringify({ type: 'FeatureCollection', features: [{}, {}] }), /2 parts/],
    [JSON.stringify({ type: 'MultiPoint', coordinates: [[0, 0], [1, 1]] }), /single point/],
    [JSON.stringify({ type: 'Point', coordinates: [P1.x, P1.y], crs: { properties: { name: 'EPSG:2100' } } }), /Unsupported CRS/],
    [JSON.stringify({ type: 'GeometryCollection', geometries: [] }), /0 parts/],
  ])('rejects %s', (text, re) => {
    const r = parseGeoJsonText(text, { toUtm });
    expect(r.vertices).toEqual([]);
    expect(r.errors[0]).toMatch(re);
  });

  it('refuses WGS84 input when there is no projection to hand', () => {
    const r = parseGeoJsonText(JSON.stringify({ type: 'Point', coordinates: ll1 }));
    expect(r.errors[0]).toMatch(/no projection/);
  });
});

describe('parseCoordinateText', () => {
  it('detects each kind', () => {
    expect(parseCoordinateText('   ').kind).toBeNull();
    expect(parseCoordinateText(EMLID_POINT).kind).toBe('emlid');
    expect(parseCoordinateText('375827.51 4083259.141 13.108').kind).toBe('rows');
    expect(parseCoordinateText('{"type":"Point","coordinates":[375827.51,4083259.141,13.108]}').kind)
      .toBe('geojson');
  });
});

describe('checkVertices', () => {
  const opts = { center: CENTER };

  it('passes a vertex near the site', () => {
    expect(checkVertices([P1], opts)).toEqual({ errors: [], warnings: [] });
  });

  it('requires an elevation', () => {
    expect(checkVertices([{ ...P1, z: null }], opts).errors).toEqual(['no elevation']);
  });

  it('spots longitude/latitude', () => {
    expect(checkVertices([{ x: 25.6, y: 36.9, z: 1 }], opts).errors[0]).toMatch(/longitude\/latitude/);
  });

  it('spots swapped easting and northing', () => {
    expect(checkVertices([{ x: P1.y, y: P1.x, z: 1 }], opts).errors[0]).toMatch(/swapped/);
  });

  it('rejects a point outside the extent', () => {
    expect(checkVertices([{ x: 975827, y: 4083259, z: 1 }], opts).errors[0]).toMatch(/outside/);
  });

  it('only warns about a point far from the site centre, numbering vertices', () => {
    const far = { x: CENTER[0] + 30000, y: CENTER[1], z: 1 };
    expect(checkVertices([P1, far], opts)).toEqual({
      errors: [], warnings: ['Vertex 2: 30.0 km from the site centre'],
    });
  });
});

describe('vertex lists', () => {
  const A = { x: 0, y: 0, z: 1 };
  const B = { x: 10, y: 0, z: 2 };
  const C = { x: 10, y: 10, z: 3 };

  it('appendVertices replaces a point and extends a line', () => {
    expect(appendVertices('point', [A], [B])).toEqual([B]);
    expect(appendVertices('point', [A], [])).toEqual([A]);
    expect(appendVertices('line', [A], [B, C])).toEqual([A, B, C]);
  });

  it('appendVertices closes a polygon rather than duplicating its first vertex', () => {
    expect(appendVertices('polygon', [A, B, C], [{ ...A }])).toEqual([A, B, C]);
    expect(appendVertices('line', [A, B, C], [{ ...A }])).toHaveLength(4);
  });

  it('dropClosingVertex leaves an open ring and a two-point line alone', () => {
    expect(dropClosingVertex([A, B, C])).toEqual([A, B, C]);
    expect(dropClosingVertex([A, B, A])).toEqual([A, B, A]);
  });

  it('fillMissingZ only fills what is missing', () => {
    expect(fillMissingZ([{ x: 0, y: 0, z: null }, B], 5)).toEqual([{ x: 0, y: 0, z: 5 }, B]);
  });

  it('verticesExtent', () => {
    expect(verticesExtent([])).toBeNull();
    expect(verticesExtent([A, C])).toEqual([0, 0, 10, 10]);
  });

  it('verticesToCoords and coordsToVertices round-trip each type', () => {
    expect(verticesToCoords('point', [A])).toEqual([0, 0, 1]);
    expect(verticesToCoords('line', [A])).toEqual([[0, 0, 1], [0, 0, 1]]);
    expect(verticesToCoords('polygon', [A, B, C])).toEqual([[[0, 0, 1], [10, 0, 2], [10, 10, 3], [0, 0, 1]]]);
    expect(verticesToCoords('line', [])).toBeNull();
    for (const [mode, type] of [['point', 'Point'], ['line', 'LineString'], ['polygon', 'Polygon']]) {
      const vs = mode === 'point' ? [A] : [A, B, C];
      expect(coordsToVertices(type, verticesToCoords(mode, vs))).toEqual(vs);
      expect(modeForType(type)).toBe(mode);
    }
  });

  it('coordsToVertices drops placeholder repeats and keeps missing Z null', () => {
    expect(coordsToVertices('Polygon', [[[0, 0], [0, 0], [0, 0], [0, 0]]]))
      .toEqual([{ x: 0, y: 0, z: null }]);
    expect(coordsToVertices('MultiPolygon', [])).toEqual([]);
  });
});
