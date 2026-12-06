/**
 * What New Bag / New Find need before saving (helpers/newRecord.js). A surface
 * find may have no ASU, but only when the form's "Surface find" switch is on.
 */
import { describe, it, expect } from 'vitest';
import { missingNewRecordFields, newRecordRequiredFields, defaultTrenchProject } from '../../src/helpers/newRecord';

const bag = {
  bag_category: 'pot', trench: 't1', asu: 'asu1', identifier: 245, date_collected: '2026-06-01',
};

describe('missingNewRecordFields', () => {
  it('is empty for a complete bag', () => {
    expect(missingNewRecordFields(bag, 'bag_category')).toEqual([]);
  });

  it('requires an ASU unless the record is marked a surface find', () => {
    const noAsu = { ...bag, asu: null };
    expect(missingNewRecordFields(noAsu, 'bag_category')).toEqual(['asu']);
    expect(missingNewRecordFields(noAsu, 'bag_category', { surfaceFind: true })).toEqual([]);
  });

  it('still requires everything else for a surface find', () => {
    const missing = missingNewRecordFields({ asu: null }, 'artefact_category', { surfaceFind: true });
    expect(missing).toEqual(['artefact_category', 'trench', 'identifier', 'date_collected']);
  });

  it('treats an empty string as missing, and a number 0 as filled', () => {
    expect(missingNewRecordFields({ ...bag, identifier: '' }, 'bag_category')).toEqual(['identifier']);
    expect(missingNewRecordFields({ ...bag, identifier: 0 }, 'bag_category')).toEqual([]);
  });

  it('uses the category field it is given', () => {
    expect(newRecordRequiredFields('artefact_category')[0]).toBe('artefact_category');
  });
});

describe('defaultTrenchProject (#118)', () => {
  const one = [{ uuid: 'p-1' }];
  const two = [{ uuid: 'p-1' }, { uuid: 'p-2' }];

  it('uses the Data scope project when there is one', () => {
    expect(defaultTrenchProject('p-2', two)).toBe('p-2');
    expect(defaultTrenchProject('p-2', [])).toBe('p-2');
  });

  it('uses the only project when the scope picks none', () => {
    expect(defaultTrenchProject(undefined, one)).toBe('p-1');
  });

  it('leaves it empty when there are several projects to choose from', () => {
    expect(defaultTrenchProject(undefined, two)).toBeNull();
  });

  it('leaves it empty while projects have not loaded', () => {
    expect(defaultTrenchProject(undefined, [])).toBeNull();
    expect(defaultTrenchProject(null, undefined)).toBeNull();
  });
});
