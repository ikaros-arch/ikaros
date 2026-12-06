import { describe, it, expect } from 'vitest';
import {
  applyScopeToQuery,
  parseTableName,
  hasActiveScope,
} from '../../src/services/scopeFilter';

describe('parseTableName', () => {
  it('returns the table name when there is no query', () => {
    expect(parseTableName('list_bags')).toBe('list_bags');
  });
  it('strips the query string', () => {
    expect(parseTableName('list_bags?order=id')).toBe('list_bags');
  });
  it('handles empty input', () => {
    expect(parseTableName('')).toBe('');
    expect(parseTableName(undefined)).toBe('');
  });
});

describe('applyScopeToQuery', () => {
  const T = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const T2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const A = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const P = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

  it('passes through when scope is empty', () => {
    expect(applyScopeToQuery('list_bags', { project: [], area: [], trench: [] }))
      .toBe('list_bags');
  });

  it('passes through tables not in the SCOPE_MAP', () => {
    expect(applyScopeToQuery('list_terms', { trench: [T] })).toBe('list_terms');
  });

  it('appends a single dimension filter', () => {
    expect(applyScopeToQuery('list_bags', { trench: [T] }))
      .toBe(`list_bags?trench=in.(${T})`);
  });

  it('joins multiple uuids with commas (OR within dim)', () => {
    expect(applyScopeToQuery('list_bags', { trench: [T, T2] }))
      .toBe(`list_bags?trench=in.(${T},${T2})`);
  });

  it('combines multiple dimensions with & (AND across dims)', () => {
    const out = applyScopeToQuery('list_context', { area: [A], trench: [T] });
    expect(out).toBe(`list_context?area=in.(${A})&trench=in.(${T})`);
  });

  it('preserves existing query parameters', () => {
    const out = applyScopeToQuery('list_bags?order=identifier', { trench: [T] });
    expect(out).toBe(`list_bags?order=identifier&trench=in.(${T})`);
  });

  it('skips dimensions the table does not support', () => {
    // list_projects only supports the project dimension, so area/trench are skipped
    expect(applyScopeToQuery('list_projects', { area: [A], trench: [T] }))
      .toBe('list_projects');
  });

  it('uses the per-table column name', () => {
    // list_finds maps trench → trench_uuid
    expect(applyScopeToQuery('list_finds', { trench: [T] }))
      .toBe(`list_finds?trench_uuid=in.(${T})`);
  });

  it('filters by project_uuid directly (post-migration 041)', () => {
    expect(applyScopeToQuery('list_bags', { project: [P] }))
      .toBe(`list_bags?project_uuid=in.(${P})`);
  });

  it('filters by area_uuid directly (post-migration 041)', () => {
    expect(applyScopeToQuery('list_finds', { area: [A] }))
      .toBe(`list_finds?area_uuid=in.(${A})`);
  });
});

describe('hasActiveScope', () => {
  it('is false when all dims are empty', () => {
    expect(hasActiveScope({ project: [], area: [], trench: [] })).toBe(false);
  });
  it('is true when any dim has uuids', () => {
    expect(hasActiveScope({ project: [], area: [], trench: ['x'] })).toBe(true);
  });
});
