/**
 * #111 / migration 076: deriving a geometry's geometry_source from how its
 * vertices were added.
 */
import { describe, it, expect } from 'vitest';
import {
  GEOMETRY_SOURCE as S, deriveGeometrySource, sourceLabel, sourceTermUuid, sourceTextValue,
  tagUnknownVertices,
} from '../../src/helpers/geometrySource';

const v = (src) => ({ x: 0, y: 0, z: 0, ...(src ? { src } : {}) });

// Shaped like store.terms.geometry_source (api.list_terms).
const terms = {
  geometry_source: [
    { label: 'GNSS capture', value: 'u-gnss', text_value: 'gnss' },
    { label: 'Typed', value: 'u-typed', text_value: 'typed' },
    { label: 'Mixed', value: 'u-mixed', text_value: 'mixed' },
  ],
};

describe('deriveGeometrySource', () => {
  it('is the one source when every vertex shares it', () => {
    expect(deriveGeometrySource([v(S.GNSS), v(S.GNSS)])).toBe('gnss');
    expect(deriveGeometrySource([v(S.TYPED)])).toBe('typed');
  });

  it('is mixed when vertices came in different ways', () => {
    expect(deriveGeometrySource([v(S.GNSS), v(S.DRAWN), v(S.GNSS)])).toBe('mixed');
    expect(deriveGeometrySource([v(S.MIXED), v(S.TYPED)])).toBe('mixed');
  });

  it('is null (not written) when any vertex is of unknown origin', () => {
    expect(deriveGeometrySource([v(S.TYPED), v()])).toBeNull();
    expect(deriveGeometrySource([v(), v()])).toBeNull();
  });

  it('is null for no vertices', () => {
    expect(deriveGeometrySource([])).toBeNull();
    expect(deriveGeometrySource(undefined)).toBeNull();
  });
});

describe('tagUnknownVertices', () => {
  it('tags only vertices without a source', () => {
    expect(tagUnknownVertices([v(), v(S.DRAWN)], 'gnss')).toEqual([v(S.GNSS), v(S.DRAWN)]);
  });

  it('leaves them unknown when the recorded source is unknown', () => {
    const vs = [v(), v(S.DRAWN)];
    expect(tagUnknownVertices(vs, null)).toBe(vs);
  });
});

describe('term lookups', () => {
  it('maps text_value ↔ uuid and finds the label', () => {
    expect(sourceTermUuid(terms, 'typed')).toBe('u-typed');
    expect(sourceTextValue(terms, 'u-gnss')).toBe('gnss');
    expect(sourceLabel(terms, 'gnss')).toBe('GNSS capture');
  });

  it('returns null rather than guessing when a term is missing', () => {
    expect(sourceTermUuid(terms, 'pasted')).toBeNull();
    expect(sourceTermUuid({}, 'gnss')).toBeNull();
    expect(sourceTermUuid(terms, null)).toBeNull();
    expect(sourceTextValue(terms, 'u-unknown')).toBeNull();
    expect(sourceTextValue(terms, null)).toBeNull();
    expect(sourceLabel(terms, 'pasted')).toBe('pasted');
    expect(sourceLabel(terms, null)).toBeNull();
  });
});
