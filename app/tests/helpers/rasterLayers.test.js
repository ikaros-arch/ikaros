/**
 * #71: which rasters belong on a trench, context or photogrammetry map, which
 * are on to begin with, and how they are listed and stacked
 * (helpers/rasterLayers.js), plus the lookups in services/rasterLayers.js
 * with their request injected.
 *
 * Dates are built from local time (new Date(y, m, d, h)) so the tests hold in
 * any timezone: the code works in the viewer's calendar days.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('services/query', () => ({ makeRequest: vi.fn(), LIVE_ONLY_HEADER: 'X-Live-Only' }));

import {
  MAP_RASTER_COLUMNS, dayLabel, defaultLevels, defaultShown, groupMapRasters, mapRasterOrder, mapRastersQuery,
  mosaicLevels, newRecordRasterScope, periodEnd, placeMapRasters, rasterLabel, rasterLevel, rasterSteps,
  stepIndexFor,
} from '../../src/helpers/rasterLayers';
import { fetchMapRasters } from '../../src/services/rasterLayers';

const T = '0507fe8c-d528-4a06-a3d7-6fc101c7a3c8';
const C = 'becc8819-e992-498e-b588-f04af4d86cae';
const A1 = '11111111-1111-4111-8111-111111111111';
const A2 = '22222222-2222-4222-8222-222222222222';
const S1 = '8c7be8f2-249b-485c-8ac0-9b90941f54fb';
const S2 = '703306b4-1251-4b8f-99b1-3f14ff138d58';
const AREA = 'faf8d164-f555-42b1-9093-63ddda21893b';
const at = (month, dayOfMonth, hour = 12) => new Date(2026, month - 1, dayOfMonth, hour).getTime();
const iso = (month, dayOfMonth, hour = 12) => new Date(at(month, dayOfMonth, hour)).toISOString();
const GEOM = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
const TAIL = `&status_text_value=eq.ready&geom=not.is.null&select=${MAP_RASTER_COLUMNS}&order=recorded_at.desc.nullslast,created_at.desc`;
let n = 0;
const raster = (extra = {}) => ({ uuid: `r${n += 1}`, geom: GEOM, file_metadata: { band_count: 4 }, ...extra });

describe('mapRastersQuery', () => {
  it('asks for a photogrammetry record\'s rasters by parent', () => {
    expect(mapRastersQuery({ parentMedia: S1 })).toBe(`list_raster?parent_media=eq.${S1}${TAIL}`);
  });

  it('asks for a trench\'s rasters', () => {
    expect(mapRastersQuery({ trench: T })).toBe(`list_raster?trench=eq.${T}${TAIL}`);
  });

  it('asks for rasters of any of the contexts when there is no trench', () => {
    expect(mapRastersQuery({ contexts: [C, A1] })).toBe(`list_raster?contexts=ov.{${C},${A1}}${TAIL}`);
  });

  it('asks for either the trench or the contexts when both are known', () => {
    expect(mapRastersQuery({ trench: T, contexts: [C, A1, C] }))
      .toBe(`list_raster?or=(trench.eq.${T},contexts.ov.{${C},${A1}})${TAIL}`);
  });

  it('adds the area\'s own rasters, those of no trench, as a third choice', () => {
    expect(mapRastersQuery({ trench: T, area: AREA }))
      .toBe(`list_raster?or=(trench.eq.${T},and(area.eq.${AREA},trench.is.null))${TAIL}`);
    expect(mapRastersQuery({ contexts: [C], area: AREA }))
      .toBe(`list_raster?or=(contexts.ov.{${C}},and(area.eq.${AREA},trench.is.null))${TAIL}`);
  });

  it('asks for an area\'s own rasters, those of no trench, on the area\'s map', () => {
    expect(mapRastersQuery({ area: AREA })).toBe(`list_raster?area=eq.${AREA}&trench=is.null${TAIL}`);
    expect(mapRastersQuery({ trench: T, area: 'x' })).toBe(`list_raster?trench=eq.${T}${TAIL}`);
    expect(mapRastersQuery({ area: 'x' })).toBeNull();
  });

  it('only ever asks for ready rasters that have a footprint', () => {
    for (const scope of [{ parentMedia: S1 }, { trench: T }, { contexts: [C] }, { trench: T, contexts: [C] }]) {
      expect(mapRastersQuery(scope)).toContain('&status_text_value=eq.ready&geom=not.is.null&');
    }
  });

  it('is null when the scope names nothing', () => {
    for (const scope of [null, undefined, {}, { trench: null }, { contexts: [] }, { parentMedia: '' }]) {
      expect(mapRastersQuery(scope)).toBeNull();
    }
  });

  it('never puts anything but uuids into the query', () => {
    expect(mapRastersQuery({ trench: `${T})&select=*` })).toBeNull();
    expect(mapRastersQuery({ parentMedia: 'x&status=neq.1' })).toBeNull();
    expect(mapRastersQuery({ trench: T, contexts: ['a}),or=(x', A1, 42, null] })).toBe(`list_raster?or=(trench.eq.${T},contexts.ov.{${A1}})${TAIL}`);
  });
});

describe('fetchMapRasters', () => {
  const answering = (answers) => vi.fn(async (method, path) => {
    const key = Object.keys(answers).find((k) => path.startsWith(k));
    return key ? answers[key] : [];
  });

  it('looks up a context\'s ASUs and area, then asks for those: not for the rest of the trench', async () => {
    const request = answering({
      list_context_asu: [{ value: A1, area_uuid: AREA }, { value: A2, area_uuid: AREA }],
      list_raster: [raster({ uuid: 'mine', contexts: [A2], trench: T, area: AREA })],
    });
    const rows = await fetchMapRasters({ context: C, period: '[2026-05-01,2026-05-03)' }, request);
    expect(request.mock.calls[0][1]).toBe(`list_context_asu?context=eq.${C}&select=value,area_uuid`);
    expect(request.mock.calls[1][1])
      .toBe(`list_raster?or=(contexts.ov.{${C},${A1},${A2}},and(area.eq.${AREA},trench.is.null))${TAIL}`);
    expect(rows.map((r) => [r.uuid, r.level])).toEqual([['mine', 'context']]);
  });

  it('still asks for the context itself when it has no ASUs', async () => {
    const request = answering({});
    await fetchMapRasters({ context: C }, request);
    expect(request.mock.calls[1][1]).toBe(`list_raster?contexts=ov.{${C}}${TAIL}`);
  });

  it('asks live and outside the data scope: rasters are not mirrored offline', async () => {
    const request = vi.fn(async () => []);
    await fetchMapRasters({ trench: T }, request);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][3]).toEqual({ 'X-Live-Only': '1', 'X-Skip-Scope': '1' });
  });

  it('asks nothing for an empty scope, and gives an empty list for an empty answer', async () => {
    const request = vi.fn(async () => null);
    expect(await fetchMapRasters(null, request)).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    expect(await fetchMapRasters({ trench: T }, request)).toEqual([]);
  });

  it('dates a raster by its photogrammetry session when it has no date of its own', async () => {
    const request = answering({
      list_raster: [
        raster({ uuid: 'a', trench: T, parent_media: S1 }),
        raster({ uuid: 'b', trench: T, parent_media: S2, recorded_at: iso(6, 1) }),
        raster({ uuid: 'c', trench: T, parent_media: S1 }),
        raster({ uuid: 'd', trench: T }),
      ],
      list_photogrammetry: [{ uuid: S1, recorded_at: iso(5, 7) }],
    });
    const rows = await fetchMapRasters({ trench: T }, request);
    // Only the sessions whose rasters lack a date are asked for, once each.
    expect(request.mock.calls[1][1]).toBe(`list_photogrammetry?uuid=in.(${S1})&select=uuid,recorded_at`);
    expect(request.mock.calls[1][3]).toEqual({ 'X-Live-Only': '1', 'X-Skip-Scope': '1' });
    expect(rows.map((r) => [r.uuid, r.at])).toEqual([['a', at(5, 7)], ['b', at(6, 1)], ['c', at(5, 7)], ['d', null]]);
  });

  it('asks for no sessions when every raster has its own date, and survives the lookup failing', async () => {
    const dated = answering({ list_raster: [raster({ trench: T, parent_media: S1, recorded_at: iso(6, 1) })] });
    await fetchMapRasters({ trench: T }, dated);
    expect(dated).toHaveBeenCalledTimes(1);
    const failing = vi.fn(async (method, path) => {
      if (path.startsWith('list_photogrammetry')) throw new Error('403');
      return [raster({ uuid: 'a', trench: T, parent_media: S1 })];
    });
    expect((await fetchMapRasters({ trench: T }, failing)).map((r) => [r.uuid, r.at])).toEqual([['a', null]]);
  });
});

describe('rasterLevel', () => {
  it('is the most specific thing the raster is linked to', () => {
    expect(rasterLevel({ area: AREA, trench: T, contexts: [A1] })).toBe('context');
    expect(rasterLevel({ area: AREA, trench: T, contexts: [] })).toBe('trench');
    expect(rasterLevel({ area: AREA, trench: T, contexts: null })).toBe('trench');
    expect(rasterLevel({ area: AREA, trench: null })).toBe('area');
    expect(rasterLevel({})).toBeNull();
  });
});

describe('placeMapRasters', () => {
  const rows = () => [
    raster({ uuid: 'ctx', area: AREA, trench: T, contexts: [A1] }),
    raster({ uuid: 'other-ctx', area: AREA, trench: T, contexts: [A2] }),
    raster({ uuid: 'trench', area: AREA, trench: T, contexts: [] }),
    raster({ uuid: 'area', area: AREA, trench: null, contexts: null }),
    raster({ uuid: 'other-area', area: S2, trench: null }),
    raster({ uuid: 'unlinked' }),
  ];

  it('a context\'s map gets the rasters linked to it and its area\'s, not the rest of the trench\'s', () => {
    expect(placeMapRasters(rows(), { contexts: [C, A1], area: AREA }).map((r) => [r.uuid, r.level]))
      .toEqual([['ctx', 'context'], ['area', 'area']]);
  });

  it('a trench\'s map gets every raster of the trench and its area\'s', () => {
    expect(placeMapRasters(rows(), { trench: T, area: AREA }).map((r) => [r.uuid, r.level]))
      .toEqual([['ctx', 'context'], ['other-ctx', 'context'], ['trench', 'trench'], ['area', 'area']]);
  });

  it('an area\'s map gets the area\'s own', () => {
    expect(placeMapRasters(rows(), { area: AREA }).map((r) => [r.uuid, r.level])).toEqual([['area', 'area']]);
  });

  it('gets no area rasters when the area is not known', () => {
    expect(placeMapRasters(rows(), { trench: T }).map((r) => r.uuid)).toEqual(['ctx', 'other-ctx', 'trench']);
  });

  it('a photogrammetry record\'s map gets all that was asked for, as one level', () => {
    expect(placeMapRasters(rows(), { parentMedia: S1 }).map((r) => r.level)).toEqual(Array(6).fill('session'));
  });

  it('prefers the raster\'s own date to its session\'s, and never uses the day it was uploaded', () => {
    const placed = placeMapRasters([
      raster({ uuid: 'own', trench: T, parent_media: S1, recorded_at: iso(6, 1), created_at: iso(11, 15) }),
      raster({ uuid: 'session', trench: T, parent_media: S1, created_at: iso(11, 15) }),
      raster({ uuid: 'none', trench: T, parent_media: S2, created_at: iso(11, 15) }),
      raster({ uuid: 'bad', trench: T, recorded_at: 'soon' }),
    ], { trench: T }, { [S1]: iso(5, 7) });
    expect(placed.map((r) => r.at)).toEqual([at(6, 1), at(5, 7), null, null]);
  });

  it('leaves out rasters that cannot be placed, and does not change the rows given', () => {
    const given = [raster({ trench: T, geom: null }), { geom: GEOM, trench: T }, null, raster({ uuid: 'ok', trench: T })];
    const placed = placeMapRasters(given, { trench: T });
    expect(placed.map((r) => r.uuid)).toEqual(['ok']);
    expect(given[3]).not.toHaveProperty('level');
    expect(placeMapRasters(null, { trench: T })).toEqual([]);
  });
});

describe('periodEnd', () => {
  it('is the last moment of the day the context was closed', () => {
    // Postgres writes a date range with the day AFTER the last one, excluded.
    expect(periodEnd('[2026-05-06,2026-05-09)')).toBe(at(5, 9, 0) - 1);
    expect(periodEnd('[2026-05-06,2026-05-08]')).toBe(at(5, 9, 0) - 1);
    expect(periodEnd('(,2026-05-09)')).toBe(at(5, 9, 0) - 1);
  });

  it('is null when there is no closing date', () => {
    for (const range of ['[2026-05-06,)', '[2026-05-06,infinity)', 'empty', '', null, undefined, 42, '(,)']) {
      expect(periodEnd(range)).toBeNull();
    }
  });
});

describe('dayLabel', () => {
  it('is the calendar day where the viewer is', () => {
    expect(dayLabel(at(5, 7, 0))).toBe('2026-05-07');
    expect(dayLabel(at(12, 31, 23))).toBe('2026-12-31');
    expect(dayLabel(null)).toBeNull();
  });
});

describe('rasterSteps and stepIndexFor', () => {
  const rows = [
    { uuid: 'a', at: at(5, 7, 9) }, { uuid: 'b', at: at(6, 1) }, { uuid: 'c', at: at(5, 7, 15) },
    { uuid: 'd', at: null }, { uuid: 'e', at: at(5, 20) },
  ];

  it('one stop per day a raster was recorded, oldest first, reaching to the end of that day\'s rasters', () => {
    expect(rasterSteps(rows)).toEqual([
      { label: '2026-05-07', at: at(5, 7, 15) }, { label: '2026-05-20', at: at(5, 20) }, { label: '2026-06-01', at: at(6, 1) },
    ]);
    expect(rasterSteps([{ at: null }])).toEqual([]);
    expect(rasterSteps(null)).toEqual([]);
  });

  it('starts at the last stop on or before the map\'s date', () => {
    const steps = rasterSteps(rows);
    expect(stepIndexFor(steps, null)).toBe(2);
    expect(stepIndexFor(steps, at(5, 25))).toBe(1);
    expect(stepIndexFor(steps, at(5, 20))).toBe(1);
    expect(stepIndexFor(steps, at(5, 20) - 1)).toBe(0);
    expect(stepIndexFor(steps, at(9, 1))).toBe(2);
  });

  it('starts at the first stop when every raster is later, and nowhere when there are no stops', () => {
    expect(stepIndexFor(rasterSteps(rows), at(4, 1))).toBe(0);
    expect(stepIndexFor([], null)).toBe(-1);
  });
});

describe('defaultLevels', () => {
  it('a context\'s map starts with its own and the area\'s; a trench\'s likewise; a session\'s with none', () => {
    expect(defaultLevels({ context: C })).toEqual(['context', 'area']);
    expect(defaultLevels({ trench: T, area: AREA })).toEqual(['trench', 'area']);
    expect(defaultLevels({ area: AREA })).toEqual(['area']);
    expect(defaultLevels({ parentMedia: S1 })).toEqual([]);
    expect(defaultLevels(null)).toEqual([]);
  });
});

describe('defaultShown', () => {
  const ortho = (uuid, level, when, extra = {}) => ({ uuid, level, at: when, file_metadata: { band_count: 4 }, ...extra });
  const rows = [
    ortho('ctx-may', 'context', at(5, 7), { parent_media: S1 }),
    ortho('ctx-june', 'context', at(6, 1), { parent_media: S2 }),
    ortho('trench-may', 'trench', at(5, 10)),
    ortho('area-april', 'area', at(4, 20)),
    ortho('area-june', 'area', at(6, 8)),
  ];

  it('per level, the newest image there is when no date is set', () => {
    expect(defaultShown(rows, ['context', 'area'])).toEqual(['ctx-june', 'area-june']);
    expect(defaultShown(rows, ['trench', 'area'], null)).toEqual(['trench-may', 'area-june']);
  });

  it('per level, the newest image on or before the date', () => {
    expect(defaultShown(rows, ['context', 'area'], at(5, 20))).toEqual(['ctx-may', 'area-april']);
    expect(defaultShown(rows, ['context', 'area'], at(5, 7))).toEqual(['ctx-may', 'area-april']);
  });

  it('nothing for a level whose images are all later', () => {
    expect(defaultShown(rows, ['context', 'area'], at(5, 1))).toEqual(['area-april']);
    expect(defaultShown(rows, ['context', 'area'], at(4, 1))).toEqual([]);
  });

  it('only the levels asked for', () => {
    expect(defaultShown(rows, ['area'])).toEqual(['area-june']);
    expect(defaultShown(rows, [])).toEqual([]);
  });

  it('takes the tiles of one session together, and only those in the same level', () => {
    const tiles = [
      ortho('north', 'area', at(6, 8), { parent_media: S1 }),
      ortho('old', 'area', at(4, 20), { parent_media: S2 }),
      ortho('south', 'area', at(6, 8), { parent_media: S1 }),
      ortho('same-session-trench', 'trench', at(6, 8), { parent_media: S1 }),
    ];
    expect(defaultShown(tiles, ['area'])).toEqual(['north', 'south']);
  });

  it('does not take two rasters that merely both lack a session as one', () => {
    expect(defaultShown([ortho('x', 'area', at(6, 8)), ortho('y', 'area', at(6, 8) - 5)], ['area'])).toEqual(['x']);
  });

  it('leaves elevation models off', () => {
    const withDem = [
      ortho('dem', 'area', at(6, 9), { file_metadata: { band_count: 1 }, parent_media: S1 }),
      ortho('photo', 'area', at(6, 8), { parent_media: S1 }),
    ];
    expect(defaultShown(withDem, ['area'])).toEqual(['photo']);
    expect(defaultShown([withDem[0]], ['area'])).toEqual([]);
  });

  it('takes the first listed where no image of the level has a date, but never an undated one over a dated', () => {
    expect(defaultShown([ortho('p', 'area', null), ortho('q', 'area', null)], ['area'], at(5, 1))).toEqual(['p']);
    expect(defaultShown([ortho('p', 'area', null), ortho('q', 'area', at(4, 20))], ['area'])).toEqual(['q']);
    expect(defaultShown([ortho('p', 'area', null), ortho('q', 'area', at(6, 20))], ['area'], at(5, 1))).toEqual([]);
  });
});

describe('mosaicLevels and a mosaic level in defaultShown', () => {
  const ortho = (uuid, when, extra = {}) => ({ uuid, level: 'context', at: when, file_metadata: { band_count: 4 }, ...extra });
  const rows = [ortho('june', at(6, 1)), ortho('may-a', at(5, 7)), ortho('may-b', at(5, 20)), ortho('undated', null),
    ortho('dem', at(5, 7), { file_metadata: { band_count: 1 } })];

  it('only a trench\'s map shows all its context rasters together', () => {
    expect(mosaicLevels({ trench: T, area: AREA })).toEqual(['context']);
    expect(mosaicLevels({ context: C })).toEqual([]);
    expect(mosaicLevels({ area: AREA })).toEqual([]);
    expect(mosaicLevels(null)).toEqual([]);
  });

  it('every image on or before the date, not only the newest', () => {
    expect(defaultShown(rows, ['context'], null, ['context'])).toEqual(['june', 'may-b', 'may-a']);
    expect(defaultShown(rows, ['context'], at(5, 20), ['context'])).toEqual(['may-b', 'may-a']);
    expect(defaultShown(rows, ['context'], at(5, 1), ['context'])).toEqual([]);
  });

  it('all of them where none has a date, and only for the levels named', () => {
    expect(defaultShown([ortho('p', null), ortho('q', null)], ['context'], at(5, 1), ['context'])).toEqual(['p', 'q']);
    expect(defaultShown(rows, ['context'], null, ['area'])).toEqual(['june']);
  });
});

describe('groupMapRasters', () => {
  const rows = [
    { uuid: 'a', level: 'area', title: 'Kavos drone', raster_type_text: 'Orthophoto', at: at(6, 5) },
    { uuid: 'c1', level: 'context', title: 'Kav1_1a2a Orthophoto', raster_type_text: 'Orthophoto', at: null },
    { uuid: 't', level: 'trench', identifier: 'Kav1_EoS' },
    { uuid: 'c2', level: 'context', title: 'Kav1 DEM', raster_type_text: 'DEM', at: at(5, 7) },
  ];

  it('groups by what the raster shows, the most specific first, keeping the order within', () => {
    const groups = groupMapRasters(rows, { trench: T });
    expect(groups.map((g) => [g.label, g.rasters.map((r) => r.uuid)])).toEqual([
      ['Contexts', ['c1', 'c2']], ['Trench', ['t']], ['Area', ['a']],
    ]);
    expect(groups[0].rasters[0]).toMatchObject({ label: 'Kav1_1a2a Orthophoto', detail: 'Orthophoto' });
    expect(groups[0].rasters[1].detail).toBe('DEM, 2026-05-07');
    expect(groups[0].rasters[0].row).toBe(rows[1]);
  });

  it('calls the context group by what it is on a context\'s own map', () => {
    expect(groupMapRasters(rows, { context: C }).map((g) => g.label)).toEqual(['This context', 'Trench', 'Area']);
  });

  it('lists a photogrammetry record\'s rasters as its own', () => {
    expect(groupMapRasters([{ uuid: 's', level: 'session' }], { parentMedia: S1 }).map((g) => g.label)).toEqual(['From this record']);
  });

  it('has no empty groups', () => {
    expect(groupMapRasters([], { trench: T })).toEqual([]);
    expect(groupMapRasters(null)).toEqual([]);
  });
});

describe('rasterLabel', () => {
  it('prefers the title, then the identifier, then the file name', () => {
    expect(rasterLabel({ title: 'T', identifier: 'I', filename: 'f.tif' })).toBe('T');
    expect(rasterLabel({ title: '', identifier: 'I', filename: 'f.tif' })).toBe('I');
    expect(rasterLabel({ filename: 'f.tif' })).toBe('f.tif');
    expect(rasterLabel({})).toBe('Raster');
  });
});

describe('mapRasterOrder', () => {
  const dem = { file_metadata: { band_count: 1 } };
  const photo = { file_metadata: { band_count: 4 } };

  it('puts the area under the trench under the context, whatever their kind or age', () => {
    const rows = [
      { uuid: 'ctx-dem-old', level: 'context', at: at(4, 1), ...dem },
      { uuid: 'area-photo-new', level: 'area', at: at(6, 8), ...photo },
      { uuid: 'trench-photo', level: 'trench', at: at(5, 1), ...photo },
    ];
    expect(mapRasterOrder(rows).map((r) => r.uuid)).toEqual(['area-photo-new', 'trench-photo', 'ctx-dem-old']);
    expect(rows[0].uuid).toBe('ctx-dem-old');
  });

  it('within a level, puts elevation models under images, and older under newer', () => {
    const rows = [
      { uuid: 'ortho-new', level: 'trench', at: at(6, 2), ...photo },
      { uuid: 'dem-new', level: 'trench', at: at(6, 2), ...dem },
      { uuid: 'ortho-old', level: 'trench', at: at(5, 1), ...photo },
      { uuid: 'dem-old', level: 'trench', at: at(5, 1), ...dem },
    ];
    expect(mapRasterOrder(rows).map((r) => r.uuid)).toEqual(['dem-old', 'dem-new', 'ortho-old', 'ortho-new']);
  });

  it('falls back on when the record was made for a raster with no date', () => {
    const rows = [
      { uuid: 'x', level: 'session', at: null, created_at: iso(7, 1), ...photo },
      { uuid: 'y', level: 'session', at: at(5, 1), ...photo },
    ];
    expect(mapRasterOrder(rows).map((r) => r.uuid)).toEqual(['y', 'x']);
  });
});

describe('the whole-project map (/Map)', () => {
  const AREA2 = '851af341-0f19-45eb-8fb8-b6e47cc70351';
  const ALL = { all: true };

  it('asks for every ready raster with a footprint', () => {
    expect(mapRastersQuery(ALL)).toBe(`list_raster?status_text_value=eq.ready&geom=not.is.null&select=${MAP_RASTER_COLUMNS}&order=recorded_at.desc.nullslast,created_at.desc`);
    expect(mapRastersQuery({ all: 'yes' })).toBeNull();
  });

  it('places every raster at its own level, and leaves out one linked to nothing', () => {
    const rows = [
      raster({ uuid: 'a', area: AREA }), raster({ uuid: 't', area: AREA, trench: T }),
      raster({ uuid: 'c', area: AREA, trench: T, contexts: [A1] }), raster({ uuid: 'x' }),
    ];
    expect(placeMapRasters(rows, ALL).map((r) => [r.uuid, r.level])).toEqual([['a', 'area'], ['t', 'trench'], ['c', 'context']]);
  });

  it('starts with each area\'s newest orthophoto, not only the newest of all', () => {
    const photo = (uuid, area, when, extra = {}) => ({ uuid, area, level: 'area', at: when, file_metadata: { band_count: 4 }, ...extra });
    const rows = [
      photo('kavos-june', AREA, at(6, 4)), photo('kavos-april', AREA, at(4, 20)),
      photo('dhask-june', AREA2, at(6, 5), { parent_media: S1 }), photo('dhask-june-2', AREA2, at(6, 5), { parent_media: S1 }),
    ];
    expect(defaultLevels(ALL)).toEqual(['area']);
    expect(defaultShown(rows, defaultLevels(ALL)).sort()).toEqual(['dhask-june', 'dhask-june-2', 'kavos-june']);
    expect(defaultShown(rows, defaultLevels(ALL), at(5, 1))).toEqual(['kavos-april']);
  });

  it('picks per trench too, and treats contexts as one mosaic', () => {
    const photo = (uuid, level, trench, when) => ({ uuid, level, trench, at: when, file_metadata: { band_count: 4 } });
    const rows = [photo('t1', 'trench', T, at(5, 1)), photo('t2', 'trench', A2, at(5, 2)), photo('c1', 'context', T, at(5, 3)), photo('c2', 'context', A2, at(5, 4))];
    expect(defaultShown(rows, ['trench']).sort()).toEqual(['t1', 't2']);
    expect(mosaicLevels(ALL)).toEqual(['context']);
    expect(defaultShown(rows, ['context'], null, mosaicLevels(ALL))).toEqual(['c2', 'c1']);
  });

  it('names its groups in the plural', () => {
    const rows = [{ uuid: 'a', level: 'area' }, { uuid: 't', level: 'trench' }, { uuid: 'c', level: 'context' }];
    expect(groupMapRasters(rows, ALL).map((g) => g.label)).toEqual(['Contexts', 'Trenches', 'Areas']);
  });
});


describe('newRecordRasterScope (#111)', () => {
  const T = '0507fe8c-d528-4a06-a3d7-6fc101c7a3c8';
  const A = 'faf8d164-f555-42b1-9093-63ddda21893b';
  const C = '8c7be8f2-249b-485c-8ac0-9b90941f54fb';
  const trenches = [{ uuid: T, area: A }];

  it('a new ASU shows its parent context\'s rasters', () => {
    expect(newRecordRasterScope({ trench: T, parent_context: C }, trenches)).toEqual({ context: C });
  });

  it('a new context, bag or find shows its trench\'s and that trench\'s area\'s', () => {
    expect(newRecordRasterScope({ trench: T, asu: null }, trenches)).toEqual({ trench: T, area: A });
  });

  it('a trench not in the list still gets its own rasters', () => {
    expect(newRecordRasterScope({ trench: T }, [])).toEqual({ trench: T, area: null });
  });

  it('a new trench shows its area\'s', () => {
    expect(newRecordRasterScope({ area: A }, trenches)).toEqual({ area: A });
  });

  it('nothing before the form names anything', () => {
    expect(newRecordRasterScope({ uuid: 'x' }, trenches)).toBeNull();
    expect(newRecordRasterScope(null)).toBeNull();
  });
});
