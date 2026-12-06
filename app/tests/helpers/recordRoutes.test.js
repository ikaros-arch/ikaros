/**
 * helpers/recordRoutes: how links to typed record pages are spelt and
 * matched (#60). Labels below are real vocabulary labels (see
 * tests/fixtures/recordCategories.json).
 */
import { describe, it, expect } from 'vitest';
import {
  categorySlug,
  findConfig,
  linkBasePath,
  recordPath,
  redirectTarget,
  termLabel,
} from '../../src/helpers/recordRoutes';

const ID = 'fd804e77-6fd1-4e92-8e62-1534652422fe';
const BAG_CONFIGS = [
  { type: 'Pottery' }, { type: 'Animal Bone' }, { type: 'Seed' },
  { type: 'Soil Chemistry' }, { type: 'Other' }, { type: 'Uncategorised' },
];
const CONTEXT_CONFIGS = [{ type: 'Fill' }, { type: 'GraveFill' }];

describe('categorySlug', () => {
  it('spells labels as the menus do', () => {
    expect(categorySlug('Pottery')).toBe('Pottery');
    expect(categorySlug('Animal bone')).toBe('AnimalBone');
    expect(categorySlug('Grave fill')).toBe('GraveFill');
    expect(categorySlug('Soil chemistry')).toBe('SoilChemistry');
  });

  it('is empty for no label', () => {
    expect(categorySlug(null)).toBe('');
    expect(categorySlug(undefined)).toBe('');
    expect(categorySlug('  ')).toBe('');
  });
});

describe('findConfig', () => {
  it('matches a slug, a raw label and a decoded label alike', () => {
    for (const param of ['AnimalBone', 'Animalbone', 'animal bone', 'Animal bone']) {
      expect(findConfig(BAG_CONFIGS, param)?.type, param).toBe('Animal Bone');
    }
    expect(findConfig(CONTEXT_CONFIGS, 'Grave fill')?.type).toBe('GraveFill');
  });

  it('matches nothing for an unknown or missing type, or a uuid', () => {
    expect(findConfig(BAG_CONFIGS, 'Bone_animal')?.type).toBeUndefined();
    expect(findConfig(BAG_CONFIGS, ID)).toBeUndefined();
    expect(findConfig(BAG_CONFIGS, undefined)).toBeUndefined();
    expect(findConfig(undefined, 'Pottery')).toBeUndefined();
  });

  it('opens every page its own links point at', () => {
    for (const { type } of BAG_CONFIGS) {
      expect(findConfig(BAG_CONFIGS, categorySlug(type))?.type).toBe(type);
    }
  });
});

describe('recordPath', () => {
  it('builds /<page>/<Category>/<id>', () => {
    expect(recordPath('Bag', 'Human bone', ID)).toBe(`/Bag/HumanBone/${ID}`);
    expect(recordPath('/Context/', 'Grave fill', ID)).toBe(`/Context/GraveFill/${ID}`);
  });

  it('leaves the category out when there is none, for the page to resolve', () => {
    expect(recordPath('Context', undefined, ID)).toBe(`/Context/${ID}`);
    expect(recordPath('Bag', null, ID)).toBe(`/Bag/${ID}`);
  });

  it('is null without an id, and keeps numeric ids', () => {
    expect(recordPath('Bag', 'Pottery', undefined)).toBeNull();
    expect(recordPath('Bag', 'Pottery', '')).toBeNull();
    expect(recordPath('Find', null, 7)).toBe('/Find/7');
  });
});

describe('linkBasePath', () => {
  it('appends the category segment and drops trailing slashes', () => {
    expect(linkBasePath('/Bag/', 'Animal bone')).toBe('/Bag/AnimalBone');
    expect(linkBasePath('/Analysis/HumanBone/', null)).toBe('/Analysis/HumanBone');
  });

  it('gives the bare base for a row without a category, not /Bag/null', () => {
    expect(linkBasePath('/Bag/', null)).toBe('/Bag');
    expect(linkBasePath('/Bag/', undefined)).toBe('/Bag');
  });

  it('stays relative without a base', () => {
    expect(linkBasePath('', 'Animal bone')).toBe('AnimalBone');
    expect(linkBasePath(undefined, null)).toBe('');
  });
});

describe('termLabel', () => {
  const terms = [{ value: 'a', label: 'Animal bone', text_value: 'bone_animal' }];

  it('names a term by its label, never its text_value', () => {
    expect(termLabel(terms, 'a')).toBe('Animal bone');
  });

  it('is null when there is nothing to look up', () => {
    expect(termLabel(terms, 'missing')).toBeNull();
    expect(termLabel(undefined, 'a')).toBeNull();
    expect(termLabel(terms, null)).toBeNull();
  });
});

describe('redirectTarget', () => {
  const base = { page: 'Bag', id: ID, configs: BAG_CONFIGS };

  it('goes to the category page', () => {
    expect(redirectTarget({ ...base, found: { category: 'Soil chemistry' } }))
      .toBe(`/Bag/SoilChemistry/${ID}`);
  });

  it('uses the fallback for a record with no category', () => {
    expect(redirectTarget({ ...base, found: { category: null }, fallbackCategory: 'Uncategorised' }))
      .toBe(`/Bag/Uncategorised/${ID}`);
  });

  it('uses the fallback for a category with no page, rather than landing on the overview', () => {
    expect(redirectTarget({ ...base, found: { category: 'Bone tool' }, fallbackCategory: 'Uncategorised' }))
      .toBe(`/Bag/Uncategorised/${ID}`);
    expect(redirectTarget({ ...base, found: { category: 'Bone tool' } })).toBeNull();
  });

  it('is null when the record was not found, whatever the fallback', () => {
    expect(redirectTarget({ ...base, found: undefined, fallbackCategory: 'Uncategorised' })).toBeNull();
  });

  it('never redirects back to the bare uuid', () => {
    expect(redirectTarget({ ...base, found: { category: null } })).toBeNull();
  });

  it('trusts the category when the caller gives no configs', () => {
    expect(redirectTarget({ page: 'Context', id: ID, found: { category: 'Grave fill' } }))
      .toBe(`/Context/GraveFill/${ID}`);
  });
});
