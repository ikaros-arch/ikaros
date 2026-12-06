/**
 * #111: hand-editing a geometry's vertex list, and keeping vertices (with
 * their Z and source) in step with OpenLayers' Modify.
 */
import { describe, it, expect } from 'vitest';
import {
  editVertex, editVertexAt, interpolateZ, missingZIndexes, moveVertex, reconcileModified,
  removeVertexAt,
} from '../../src/helpers/vertexEdit';

const A = { x: 0, y: 0, z: 10, src: 'gnss' };
const B = { x: 10, y: 0, z: 20, src: 'gnss' };
const C = { x: 10, y: 10, z: 30, src: 'typed' };
const D = { x: 5, y: 5, z: null, src: 'drawn' };
const xy = (v) => [v.x, v.y];

describe('missingZIndexes', () => {
  it('lists vertices without a finite Z', () => {
    expect(missingZIndexes([A, D, B, { ...C, z: undefined }])).toEqual([1, 3]);
    expect(missingZIndexes([A, B])).toEqual([]);
    // Sea level is a height, not a missing one.
    expect(missingZIndexes([{ ...A, z: 0 }])).toEqual([]);
  });
});

describe('editVertex', () => {
  it('makes a vertex typed when its E or N is typed', () => {
    expect(editVertex(A, 'x', 1)).toEqual({ ...A, x: 1, src: 'typed' });
    expect(editVertex(D, 'y', 2)).toEqual({ ...D, y: 2, src: 'typed' });
  });

  it('keeps a drawn vertex drawn when it is given a height', () => {
    expect(editVertex(D, 'z', 12.5)).toEqual({ ...D, z: 12.5, src: 'drawn' });
  });

  it('makes a measured vertex typed when its height is overridden', () => {
    expect(editVertex(A, 'z', 11)).toEqual({ ...A, z: 11, src: 'typed' });
    expect(editVertex({ ...A, src: 'pasted' }, 'z', 11).src).toBe('typed');
  });

  it('changes nothing when the value is unchanged', () => {
    expect(editVertex(A, 'z', 10)).toBe(A);
  });

  it('rejects an unknown field', () => {
    expect(() => editVertex(A, 'src', 'x')).toThrow(/unknown field/);
  });
});

describe('list operations', () => {
  it('editVertexAt edits only that vertex', () => {
    const vs = [A, D];
    expect(editVertexAt(vs, 1, 'z', 5)).toEqual([A, { ...D, z: 5 }]);
    expect(editVertexAt(vs, 0, 'z', 10)).toBe(vs);
    expect(editVertexAt(vs, 2, 'z', 5)).toBe(vs);
  });

  it('removeVertexAt', () => {
    expect(removeVertexAt([A, B, C], 1)).toEqual([A, C]);
    expect(removeVertexAt([A], 3)).toEqual([A]);
  });

  it('moveVertex swaps with a neighbour and clamps at the ends', () => {
    expect(moveVertex([A, B, C], 1, -1)).toEqual([B, A, C]);
    expect(moveVertex([A, B, C], 1, 1)).toEqual([A, C, B]);
    const vs = [A, B];
    expect(moveVertex(vs, 0, -1)).toBe(vs);
    expect(moveVertex(vs, 1, 1)).toBe(vs);
  });
});

describe('interpolateZ', () => {
  it('interpolates along the segment, clamped to its ends', () => {
    expect(interpolateZ(A, B, [2.5, 3])).toBeCloseTo(12.5);
    expect(interpolateZ(A, B, [-5, 0])).toBe(10);
    expect(interpolateZ(A, B, [50, 0])).toBe(20);
  });

  it('is null without both heights, and the end for a zero-length segment', () => {
    expect(interpolateZ(A, D, [1, 1])).toBeNull();
    expect(interpolateZ(A, { ...A }, [3, 3])).toBe(10);
  });
});

describe('reconcileModified', () => {
  it('keeps unmoved vertices exactly as they were', () => {
    const prev = [A, B, C];
    const out = reconcileModified(prev, prev.map(xy), { mode: 'polygon' });
    out.forEach((v, i) => expect(v).toBe(prev[i]));
  });

  it('makes a dragged vertex drawn and keeps its own Z', () => {
    const out = reconcileModified([A, B, C], [xy(A), [12, 1], xy(C)], { mode: 'line' });
    expect(out[1]).toEqual({ x: 12, y: 1, z: 20, src: 'drawn' });
    expect(out[0]).toBe(A);
  });

  it('takes the Z of a reference feature it was snapped onto', () => {
    const refZ = (c) => (c[0] === 12 ? 99 : null);
    const out = reconcileModified([A, B, C], [xy(A), [12, 1], xy(C)], { mode: 'line', refZ });
    expect(out[1].z).toBe(99);
  });

  it('interpolates the Z of a vertex inserted on an edge', () => {
    const out = reconcileModified([A, B, C], [xy(A), [5, 0], xy(B), xy(C)], { mode: 'line' });
    expect(out).toEqual([A, { x: 5, y: 0, z: 15, src: 'drawn' }, B, C]);
  });

  it('interpolates across a polygon\'s closing edge', () => {
    const out = reconcileModified([A, B, C], [xy(A), xy(B), xy(C), [5, 5]], { mode: 'polygon' });
    expect(out[3]).toEqual({ x: 5, y: 5, z: 20, src: 'drawn' });
  });

  it('leaves Z null where an inserted vertex has no neighbours to read from', () => {
    const out = reconcileModified([A, B], [xy(A), xy(B), [20, 0]], { mode: 'line' });
    expect(out[2]).toEqual({ x: 20, y: 0, z: null, src: 'drawn' });
  });

  it('falls back to matching by position, unknown positions get null Z', () => {
    const out = reconcileModified([A, B, C], [xy(C), [1, 1]], { mode: 'line' });
    expect(out).toEqual([C, { x: 1, y: 1, z: null, src: 'drawn' }]);
  });
});
