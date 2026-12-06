/**
 * rowNavPath: where a table row click navigates (#60).
 */
import { describe, it, expect } from 'vitest';
import { rowNavPath } from '../../src/helpers/rowNav';

const ID = 'fd804e77-6fd1-4e92-8e62-1534652422fe';

describe('rowNavPath', () => {
  describe('with a recordPath (tables embedded in another record page)', () => {
    it('builds an absolute path from the row subtype', () => {
      expect(rowNavPath({ id: ID, sub: 'Pottery', recordPath: '/Bag' }))
        .toBe(`/Bag/Pottery/${ID}`);
    });

    it('turns a multi-word subtype into its route slug', () => {
      // Real list_bags label, spelt as the menus spell it (recordRoutes).
      expect(rowNavPath({ id: ID, sub: 'Animal bone', recordPath: '/Bag' }))
        .toBe(`/Bag/AnimalBone/${ID}`);
    });

    it('tolerates a trailing slash on recordPath', () => {
      expect(rowNavPath({ id: ID, sub: 'Pottery', recordPath: '/Bag/' }))
        .toBe(`/Bag/Pottery/${ID}`);
    });

    it("ignores the surrounding page's :type param", () => {
      // e.g. a sub-bag list on /Analysis/Pottery/<id> must not borrow "Pottery"
      expect(rowNavPath({ id: ID, type: 'Pottery', recordPath: '/Bag' }))
        .toBe(`/Bag/${ID}`);
    });

    it('accepts numeric ids, as PostgREST returns them', () => {
      expect(rowNavPath({ id: 42, sub: 'Shell', recordPath: '/Analysis' }))
        .toBe('/Analysis/Shell/42');
    });
  });

  describe('without a recordPath (record drawers on a list page)', () => {
    it('stays relative to the current route, prefixed with the subtype', () => {
      expect(rowNavPath({ id: ID, sub: 'Pottery' })).toBe(`Pottery/${ID}`);
    });

    it("falls back to the route's :type param", () => {
      expect(rowNavPath({ id: ID, type: 'Obsidian' })).toBe(`Obsidian/${ID}`);
    });

    it('falls back to a sibling path', () => {
      expect(rowNavPath({ id: ID })).toBe(`./${ID}`);
    });
  });

  it('returns null without an id', () => {
    expect(rowNavPath({ id: undefined, sub: 'Pottery', recordPath: '/Bag' })).toBeNull();
    expect(rowNavPath({ id: '', recordPath: '/Bag' })).toBeNull();
  });
});
