/**
 * @vitest-environment node
 *
 * Phase I.2, WP5: duplicate numbers — warn, never block. The rules (per
 * trench, per context for ASUs, leading zeros ignored, sub-bags exempt) come
 * from the live data; see the header of src/offline/duplicates.js.
 */
import { describe, it, expect } from 'vitest';
import {
  normaliseIdentifier, kindOfView, duplicateQuery, findDuplicates, describeDuplicates,
  checkDuplicates, checkSentForDuplicates,
} from '../../src/offline/duplicates';
import { routeWrite } from '../../src/offline/offlineWrites';
import { createOutbox } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { runOfflineRequest } from '../../src/offline/offlineFallback';
import { flushOutbox, takeSentForCheck } from '../../src/offline/flush';
import { createNodeSqliteDb } from './nodeSqliteDb';

describe('normaliseIdentifier', () => {
  it.each([
    ['001', '1'], [1, '1'], [' 245 ', '245'], ['0', '0'], ['00', '0'], ['A12', 'a12'], ['0b', 'b'],
  ])('%j -> %j', (input, out) => expect(normaliseIdentifier(input)).toBe(out));

  it('empty means no number', () => {
    for (const v of [null, undefined, '', '  ']) expect(normaliseIdentifier(v)).toBeNull();
  });
});

describe('kindOfView', () => {
  it('maps every v1 create view to its kind', () => {
    expect(kindOfView('edit_bag_pottery')).toBe('bag');
    expect(kindOfView('edit_bag')).toBe('bag');
    expect(kindOfView('edit_context_cut')).toBe('context');
    expect(kindOfView('edit_context_asu')).toBe('asu');
    expect(kindOfView('edit_find')).toBe('find');
    expect(kindOfView('edit_trench')).toBeNull();
  });
});

describe('duplicateQuery', () => {
  it('scopes bags, contexts and finds by trench, ASUs by context', () => {
    expect(duplicateQuery('bag', { trench: 't1' })).toMatch(/^list_bags\?trench=eq\.t1&/);
    expect(duplicateQuery('context', { trench: 't1' })).toMatch(/^list_context_parent\?trench_uuid=eq\.t1&/);
    expect(duplicateQuery('find', { trench: 't1' })).toMatch(/^list_finds\?trench_uuid=eq\.t1&/);
    // NewAsu keeps the parent as parent_context; a stored ASU as parent_<type>.
    expect(duplicateQuery('asu', { parent_context: 'c1' })).toMatch(/^list_context_asu\?context=eq\.c1&/);
    expect(duplicateQuery('asu', { parent_surface: 'c2' })).toMatch(/context=eq\.c2&/);
  });

  it('nothing to check before the trench (or context) is chosen', () => {
    expect(duplicateQuery('bag', { identifier: '1' })).toBeNull();
  });
});

describe('findDuplicates', () => {
  const bags = [
    { uuid: 'b1', identifier: '245', bag_category_text: 'Pottery', parent_bag: null },
    { uuid: 'b2', identifier: '0246', bag_category_text: 'Obsidian', parent_bag: null },
    { uuid: 'f1', identifier: '300', bag_category_text: 'Flotation', parent_bag: null },
    { uuid: 's1', identifier: '300', bag_category_text: 'Seeds', parent_bag: 'f1' },
  ];

  it('finds the same number, whatever the category, and names it', () => {
    expect(findDuplicates('bag', { uuid: 'new', trench: 't1', identifier: 245 }, bags))
      .toEqual([{ uuid: 'b1', identifier: '245', detail: 'Pottery' }]);
    expect(findDuplicates('bag', { uuid: 'new', identifier: '246' }, bags).map((d) => d.uuid)).toEqual(['b2']);
  });

  it('never reports the record itself (an edit re-checking its own number)', () => {
    expect(findDuplicates('bag', { uuid: 'b1', identifier: '245' }, bags)).toEqual([]);
  });

  // Sub-bags can carry the parent's number: not duplicates of each other.
  it('exempts parent and sub-bags, and sub-bags of the same parent', () => {
    expect(findDuplicates('bag', { uuid: 'new', identifier: '300', parent_bag: 'f1' }, bags)).toEqual([]);
    expect(findDuplicates('bag', { uuid: 'f1', identifier: '300' }, bags)).toEqual([]);
    // ...but an unrelated bag with that number is reported.
    expect(findDuplicates('bag', { uuid: 'new', identifier: '300' }, bags).map((d) => d.uuid)).toEqual(['f1', 's1']);
  });

  it('ASUs compare by number within the context, leading zeros ignored', () => {
    const asus = [{ value: 'a1', asu_label: '⚹ 001' }, { value: 'a2', asu_label: '⚹ 2' }];
    expect(findDuplicates('asu', { uuid: 'new', parent_context: 'c1', identifier: '1' }, asus))
      .toEqual([{ uuid: 'a1', identifier: '001', detail: null }]);
  });

  it('no number, no duplicates', () => {
    expect(findDuplicates('bag', { uuid: 'new', identifier: '' }, bags)).toEqual([]);
  });
});

describe('describeDuplicates', () => {
  it('says what, where, how often, and in which categories', () => {
    expect(describeDuplicates('bag', { identifier: '245' }, [{ detail: 'Pottery' }]))
      .toBe('Bag 245 is already used in this trench (Pottery).');
    expect(describeDuplicates('find', { identifier: '12' }, [{ detail: 'Metal' }, { detail: 'Metal' }]))
      .toBe('Find 12 is already used 2 times in this trench (Metal).');
    expect(describeDuplicates('asu', { identifier: '2' }, [{ detail: null }]))
      .toBe('ASU 2 is already used in this context.');
    expect(describeDuplicates('bag', { identifier: '1' }, [])).toBeNull();
  });
});

/** Against the mirror, as on the device: server rows and pending ones alike. */
describe('checkDuplicates against the mirror', () => {
  async function setup() {
    const db = createNodeSqliteDb();
    await migrate(db);
    const rowStore = createSqliteRowStore(db);
    const outbox = createOutbox(db);
    await rowStore.replaceView('list_trenches', [{ uuid: 't1', identifier: 'B4', title: 'B4' }]);
    await rowStore.replaceView('list_terms', [], 'type');
    await rowStore.replaceView('list_bags', [
      { uuid: 's1', trench: 't1', identifier: '10', bag_category_text: 'Pottery', parent_bag: null },
      { uuid: 's2', trench: 't2', identifier: '11', bag_category_text: 'Pottery', parent_bag: null },
    ]);
    const fetchRows = async (q) => (await runOfflineRequest('get', q, {}, rowStore)).data;
    return { rowStore, outbox, fetchRows, ctx: { offline: true, rowStore, outbox } };
  }

  it('finds a synced bag in the same trench, not one in another trench', async () => {
    const { fetchRows } = await setup();
    expect((await checkDuplicates('bag', { uuid: 'n', trench: 't1', identifier: '10' }, fetchRows)).map((d) => d.uuid)).toEqual(['s1']);
    expect(await checkDuplicates('bag', { uuid: 'n', trench: 't1', identifier: '11' }, fetchRows)).toEqual([]);
  });

  // Two bags numbered offline on the same device: the server has neither yet.
  it('finds a bag still waiting in the outbox', async () => {
    const { fetchRows, ctx } = await setup();
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'p1', trench: 't1', identifier: '12' }, ctx);
    expect((await checkDuplicates('bag', { uuid: 'n', trench: 't1', identifier: '012' }, fetchRows)).map((d) => d.uuid)).toEqual(['p1']);
  });

  /**
   * The after-sync check: what this device sent, against a mirror that now
   * also holds what another device recorded with the same number.
   */
  it('after a sync, reports what was sent and now has a twin', async () => {
    const { rowStore, outbox, fetchRows, ctx } = await setup();
    takeSentForCheck(); // start clean
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'p1', trench: 't1', identifier: '20' }, ctx);
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'p2', trench: 't1', identifier: '21' }, ctx);
    await flushOutbox({ outbox, send: async (i) => [i.payload], hasSession: () => true });
    // The sync: the server's rows for both, plus another device's bag 20.
    await rowStore.upsertRows('list_bags', [
      { uuid: 'p1', trench: 't1', identifier: '20', bag_category_text: 'Pottery', parent_bag: null },
      { uuid: 'p2', trench: 't1', identifier: '21', bag_category_text: 'Pottery', parent_bag: null },
      { uuid: 'other', trench: 't1', identifier: '20', bag_category_text: 'Shell', parent_bag: null },
    ]);

    const report = await checkSentForDuplicates(takeSentForCheck(), fetchRows);

    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({ kind: 'bag', record: { uuid: 'p1' } });
    expect(report[0].message).toBe('Bag 20 is already used in this trench (Shell).');
    expect(takeSentForCheck()).toEqual([]); // taken once
  });
});

describe('duplicateQuery narrows by number (record pages run it on every view)', () => {
  it('asks only for numbers ending in this one; the exact match is findDuplicates', () => {
    expect(duplicateQuery('bag', { trench: 't1', identifier: '0245' })).toMatch(/&identifier=ilike\.\*245$/);
    expect(duplicateQuery('asu', { parent_context: 'c1', identifier: '01' })).toMatch(/&asu_label=ilike\.\*1$/);
  });

  it('leaves integers and unusual numbers unnarrowed', () => {
    expect(duplicateQuery('context', { trench: 't1', identifier: 12 })).not.toMatch(/ilike/);
    expect(duplicateQuery('bag', { trench: 't1', identifier: '12/a' })).not.toMatch(/ilike/);
  });
});
