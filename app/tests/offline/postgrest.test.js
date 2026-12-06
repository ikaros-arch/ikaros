/**
 * Query strings quoted in these tests are harvested verbatim from real
 * `makeRequest`/`or=` call sites across `app/src` (2026-10-02 grep survey),
 * not invented — the whole point of this module is to cover the subset of
 * PostgREST syntax the app actually sends.
 */
import { describe, it, expect } from 'vitest';
import {
  parseQuery, applyQuery, runOfflineQuery, splitTopLevel, likePatternToRegExp,
  compareValues, OfflineUnsupportedError,
} from '../../src/offline/postgrest';

describe('splitTopLevel', () => {
  it('splits on commas at depth 0, leaving nested parens/braces alone', () => {
    expect(splitTopLevel('a,b,c')).toEqual(['a', 'b', 'c']);
    expect(splitTopLevel('context_uuid.in.(1,2,3),asu_uuid.eq.4')).toEqual([
      'context_uuid.in.(1,2,3)', 'asu_uuid.eq.4',
    ]);
    expect(splitTopLevel('{"a,b"},c')).toEqual(['{"a,b"}', 'c']);
  });
});

describe('likePatternToRegExp', () => {
  it('translates * to .* and _ to a single char, escaping the rest', () => {
    expect(likePatternToRegExp('*foo*', false).test('xxfooxx')).toBe(true);
    expect(likePatternToRegExp('*foo*', false).test('bar')).toBe(false);
    expect(likePatternToRegExp('f_o', false).test('f.o')).toBe(true);
    expect(likePatternToRegExp('f_o', false).test('foo')).toBe(true); // _ matches any single char, including 'o'
    expect(likePatternToRegExp('f_o', false).test('ffoo')).toBe(false); // but exactly one char, not two
    expect(likePatternToRegExp('a.b', false).test('aXb')).toBe(false); // '.' is escaped, literal
  });

  it('is case-insensitive only for ilike', () => {
    expect(likePatternToRegExp('FOO', false).test('foo')).toBe(false);
    expect(likePatternToRegExp('FOO', true).test('foo')).toBe(true);
  });
});

describe('compareValues', () => {
  it('returns null — never a verdict — when either side is null/undefined', () => {
    expect(compareValues(null, 1)).toBeNull();
    expect(compareValues(1, undefined)).toBeNull();
  });

  it('compares numerically when both sides parse as numbers', () => {
    expect(compareValues('10', '9')).toBe(1); // numeric, not lexical ("10" < "9" as strings)
  });

  it('falls back to date, then plain string, comparison', () => {
    expect(compareValues('2026-01-01', '2026-02-01')).toBe(-1);
    expect(compareValues('b', 'a')).toBe(1);
  });
});

describe('parseQuery + applyQuery: comparison operators and 3-valued logic', () => {
  const rows = [
    { uuid: '1', identifier: 'A1', date_collected: '2026-01-01', bag_category: null },
    { uuid: '2', identifier: 'A2', date_collected: '2026-02-01', bag_category: 'pottery' },
    { uuid: '3', identifier: 'A3', date_collected: null, bag_category: 'pottery' },
  ];

  it('eq matches, and a null column never equals anything (SQL 3VL)', () => {
    const { rows: out } = runOfflineQuery(rows, 'list_bags?bag_category=eq.pottery');
    expect(out.map((r) => r.uuid)).toEqual(['2', '3']);
  });

  it('neq also excludes null rows, not just non-matching ones', () => {
    const { rows: out } = runOfflineQuery(rows, 'list_bags?bag_category=neq.pottery');
    expect(out).toEqual([]); // row 1 has bag_category = null -> neither eq nor neq is true
  });

  it('gte/lte on date-like strings', () => {
    const { rows: out } = runOfflineQuery(rows, 'list_bags?date_collected=gte.2026-01-15');
    expect(out.map((r) => r.uuid)).toEqual(['2']); // row 3's null date never satisfies gte
  });

  it('is.null and not.is.null', () => {
    expect(runOfflineQuery(rows, 'list_bags?date_collected=is.null').rows.map((r) => r.uuid)).toEqual(['3']);
    expect(runOfflineQuery(rows, 'list_bags?date_collected=not.is.null').rows.map((r) => r.uuid)).toEqual(['1', '2']);
  });
});

describe('ilike (real call sites use *wildcard* case-insensitively)', () => {
  it('matches "list_context_parent?context_type=ilike.Fill"-style filters', () => {
    const rows = [{ uuid: '1', context_type: 'Fill' }, { uuid: '2', context_type: 'Cut' }];
    const { rows: out } = runOfflineQuery(rows, 'list_context_parent?context_type=ilike.Fill');
    expect(out.map((r) => r.uuid)).toEqual(['1']);
  });
});

describe('cs (array/jsonb containment) — real shape: "parent_context=cs.{uuid}"', () => {
  const rows = [
    { uuid: 'p1', parent_context: ['ctx-1', 'ctx-2'] },
    { uuid: 'p2', parent_context: ['ctx-3'] },
    { uuid: 'p3', parent_context: null },
  ];

  it('matches rows whose array contains the (quoted) element', () => {
    const q = 'list_photo_field?parent_context=cs.{"ctx-1"}';
    expect(runOfflineQuery(rows, q).rows.map((r) => r.uuid)).toEqual(['p1']);
  });

  it('a non-array / null column never matches cs', () => {
    const q = 'list_photo_field?parent_context=cs.{"ctx-1"}';
    expect(runOfflineQuery(rows, q).rows.some((r) => r.uuid === 'p3')).toBe(false);
  });
});

describe('in — real shape: "trench=in.(uuid1,uuid2)"', () => {
  it('matches any listed value', () => {
    const rows = [{ uuid: '1', trench: 'a' }, { uuid: '2', trench: 'b' }, { uuid: '3', trench: 'c' }];
    const out = runOfflineQuery(rows, 'list_trenches?trench=in.(a,c)').rows;
    expect(out.map((r) => r.uuid)).toEqual(['1', '3']);
  });
});

describe('or — real shape: "or=(parent_uuid.eq.X,child_uuid.eq.X)"', () => {
  it('ORs the listed terms together, each independently parsed', () => {
    const rows = [
      { uuid: '1', parent_uuid: 'x', child_uuid: 'y' },
      { uuid: '2', parent_uuid: 'y', child_uuid: 'x' },
      { uuid: '3', parent_uuid: 'z', child_uuid: 'z' },
    ];
    const out = runOfflineQuery(rows, 'list_relationships?or=(parent_uuid.eq.x,child_uuid.eq.x)').rows;
    expect(out.map((r) => r.uuid)).toEqual(['1', '2']);
  });

  it('handles an in.(...) list nested inside an or= term without splitting on its commas', () => {
    const rows = [
      { uuid: 'g1', context_uuid: 'c1', asu_uuid: 'zzz' },
      { uuid: 'g2', context_uuid: 'zzz', asu_uuid: 'a2' },
      { uuid: 'g3', context_uuid: 'zzz', asu_uuid: 'zzz' },
    ];
    const q = 'list_geometries?or=(context_uuid.in.(c1,c2,c3),asu_uuid.in.(a1,a2,a3))';
    expect(runOfflineQuery(rows, q).rows.map((r) => r.uuid)).toEqual(['g1', 'g2']);
  });
});

describe('select — real shape includes aliasing: "select=uuid,sort_id:entry_id,..."', () => {
  it('projects and renames columns, dropping the rest', () => {
    const rows = [{ uuid: '1', entry_id: 'E1', name_modern: 'Keros', other: 'dropped' }];
    const q = 'list_records?select=uuid,sort_id:entry_id,placename:name_modern';
    expect(runOfflineQuery(rows, q).rows).toEqual([{ uuid: '1', sort_id: 'E1', placename: 'Keros' }]);
  });

  it('throws OfflineUnsupportedError for resource embedding (never seen in this app, but must not silently mishandle it)', () => {
    expect(() => parseQuery('list_bags?select=uuid,context(identifier)')).toThrow(OfflineUnsupportedError);
  });
});

describe('order — real shapes: single/multi-key, default and explicit nulls placement', () => {
  const rows = [
    { uuid: '1', position: 2, created_at: 't1' },
    { uuid: '2', position: null, created_at: 't2' },
    { uuid: '3', position: 1, created_at: 't3' },
  ];

  it('"order=position.nullslast,created_at" — explicit nulls placement + implicit asc on the second key', () => {
    const out = runOfflineQuery(rows, 'list_media_parent?order=position.nullslast,created_at').rows;
    expect(out.map((r) => r.uuid)).toEqual(['3', '1', '2']);
  });

  it('desc defaults to nulls first (SQL default) when unspecified', () => {
    const out = runOfflineQuery(rows, 'list_media_parent?order=position.desc').rows;
    expect(out.map((r) => r.uuid)).toEqual(['2', '1', '3']);
  });
});

describe('limit/offset + total (Content-Range emulation)', () => {
  it('applies limit/offset after filtering+sorting, and reports the pre-slice total', () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ uuid: String(i), n: i }));
    const { rows: out, total } = applyQuery(rows, parseQuery('list_bags?order=n&limit=2&offset=1'));
    expect(total).toBe(5);
    expect(out.map((r) => r.uuid)).toEqual(['1', '2']);
  });
});

describe('unsupported syntax never fails silently', () => {
  it('throws on an unrecognised operator', () => {
    expect(() => parseQuery('list_bags?identifier=fts.something')).toThrow(OfflineUnsupportedError);
  });

  it('throws on a malformed or= group', () => {
    expect(() => parseQuery('list_bags?or=parent_uuid.eq.x')).toThrow(OfflineUnsupportedError);
  });

  it('throws on an unrecognised order modifier', () => {
    expect(() => parseQuery('list_bags?order=identifier.sideways')).toThrow(OfflineUnsupportedError);
  });
});
