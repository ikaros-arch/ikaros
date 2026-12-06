/**
 * recordLabelFields: one mapping from a bag/find record to its label, shared
 * by the New Bag / New Find forms and the reprint on the record's Storage tab.
 * Lookup lists are shaped like the store's (trenches, areas, ASUs, terms, actors).
 */
import { describe, it, expect } from 'vitest';
import { recordLabelFields, missingLabelFields } from '../../src/helpers/label';

const lookups = {
  trenches: [{ uuid: 't1', identifier: 'A', area: 'ar1' }, { uuid: 't2', identifier: 'B', area: 'ar2' }],
  areas: [{ uuid: 'ar1', identifier: 'DK', title: 'Dhaskalio' }, { uuid: 'ar2', identifier: 'KV', title: 'Kavos' }],
  ASUs: [{ value: 'asu1', context_label: 12, asu_label: '⚹ 2' }],
  terms: {
    bag_category: [{ value: 'pot', label: 'Pottery' }, { value: 'flot', label: 'Flotation' }],
    artefact_category: [{ value: 'obs', label: 'Obsidian' }],
  },
  actors: [{ uuid: 'p1', initials: 'AP' }],
};

const bag = {
  uuid: 'bag-uuid', trench: 't1', asu: 'asu1', identifier: 245,
  bag_category: 'pot', date_collected: '2026-06-01', created_by: 'p1',
};

describe('recordLabelFields', () => {
  it('builds a complete bag label from a saved row', () => {
    const f = recordLabelFields(bag, 'bag', lookups);
    expect(f).toMatchObject({
      siteCode: 'D26', trench: 'A', contextLabel: 12, asuLabel: '⚹ 2', itemNumber: 245,
      qrData: 'bag-uuid', itemPrefix: 'Pot bag', itemSuffix: '', category: 'Pottery',
      initials: 'AP', dateCollected: '2026-06-01',
    });
    expect(missingLabelFields(f)).toEqual([]);
  });

  it('words samples by their category', () => {
    const f = recordLabelFields({ ...bag, bag_category: 'flot' }, 'bag', lookups);
    expect(f.itemPrefix).toBe('Sample');
    expect(f.itemSuffix).toBe('Flotation');
  });

  it('prints finds as SF, with the category from artefact_category', () => {
    const f = recordLabelFields({ ...bag, bag_category: undefined, artefact_category: 'obs' }, 'find', lookups);
    expect(f.itemPrefix).toBe('SF');
    expect(f.itemSuffix).toBe('');
    expect(f.category).toBe('Obsidian');
  });

  it('takes the site letter from the trench area: K outside Dhaskalio', () => {
    expect(recordLabelFields({ ...bag, trench: 't2' }, 'bag', lookups).siteCode).toBe('K26');
  });

  it('leaves unknown values blank rather than guessing, so the label is flagged incomplete', () => {
    const f = recordLabelFields({ ...bag, asu: 'gone', trench: 'nope' }, 'bag', lookups);
    expect(f.contextLabel).toBe('');
    expect(f.trench).toBe('');
    expect(missingLabelFields(f).length).toBeGreaterThan(0);
  });
});
