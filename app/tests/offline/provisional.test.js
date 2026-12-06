/**
 * @vitest-environment node
 *
 * Phase I.2, WP2: a bag created offline, as the mirror shows it before sync.
 *
 * The fixture is modelled on a real bag (2026-10-11). Projecting real bags'
 * `edit_bag` rows and comparing with what the server's `list_bags` and
 * `list_bags_lookup` return gave identical rows for all 31 tried, so these
 * expectations are the server's output, not a guess at it. (The origin suffix
 * in `list_bags_lookup` follows migration 067, which fixed that view's join.)
 */
import { describe, it, expect } from 'vitest';
import {
  PENDING_FIELD, projectBag, resolveBagLookups, stripPending,
} from '../../src/offline/provisional';
import { createInMemoryRowStore } from '../../src/offline/rowStore';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { runOfflineRequest } from '../../src/offline/offlineFallback';
import { createNodeSqliteDb } from './nodeSqliteDb';

const POTTERY = '957c664a-f0c9-4c6a-b7d4-c5a24632cc29';

const lookups = {
  trench: {
    uuid: 't1', identifier: 'PapTT B4', title: 'K26 PAP TT B4', project_uuid: 'pr1', area: 'ar1',
  },
  asu: { value: 'a1', context: 'c1', context_label: 1, asu_label: '⚹ 001' },
  asuRecord: { uuid: 'a1', identifier: '001' },
  terms: [
    { type: 'bag_category', terms: [{ value: POTTERY, label: 'Pottery', text_value: 'pottery' }] },
    // In `type` order, as the SQLite store returns them (pk order).
    { type: 'bag_origin', terms: [{ value: 'or1', label: 'excavation' }] },
    { type: 'bag_status', terms: [{ value: 'st1', label: 'Registered' }] },
  ],
};

// What NewBag posts (its formData plus updated_at/updated_by).
const payload = {
  uuid: 'p1',
  bag_category: POTTERY,
  trench: 't1',
  asu: 'a1',
  identifier: 3, // an integer input; the column is varchar
  date_collected: '2026-10-11',
  created_by: 'actor1',
  updated_at: '2026-10-11T09:00:00Z',
  updated_by: 'actor1',
};

const project = (over = {}) => projectBag({
  view: 'edit_bag_pottery', payload, createdAt: '2026-10-11T09:00:01Z', lookups, ...over,
});
const rowFor = (out, view) => out.find((o) => o.view === view).rows[0];

describe('projectBag', () => {
  it('produces the record views and both lists, each with its pk', () => {
    expect(project().map(({ view, pk }) => [view, pk])).toEqual([
      ['edit_bag_pottery', 'uuid'],
      ['edit_bag', 'uuid'],
      ['list_bags', 'uuid'],
      ['list_bags_lookup', 'value'],
      ['list_apothiki_items', 'uuid'],
    ]);
  });

  it('does not repeat edit_bag when the form posted there (no category chosen)', () => {
    expect(project({ view: 'edit_bag' }).map((o) => o.view)).toEqual(['edit_bag', 'list_bags', 'list_bags_lookup', 'list_apothiki_items']);
  });

  it('adds the bag to list_apothiki_items, not yet checked in, so it can go into a crate before it syncs', () => {
    expect(rowFor(project(), 'list_apothiki_items')).toMatchObject({
      uuid: 'p1',
      kind: 'bag',
      identifier: '3',
      category_text: 'Pottery',
      trench: 't1',
      trench_text: 'K26 PAP TT B4',
      context_text: 'PapTT B4 1⚹001',
      date_collected: '2026-10-11',
      project_uuid: 'pr1',
      area_uuid: 'ar1',
      checkin_status: null,
      crate: null,
    });
  });

  it('the record row is the payload, with the identifier as the server returns it', () => {
    expect(rowFor(project(), 'edit_bag_pottery')).toEqual({
      ...payload, identifier: '3', created_at: '2026-10-11T09:00:01Z',
    });
  });

  it('list_bags gets the joined labels from the mirror', () => {
    expect(rowFor(project(), 'list_bags')).toMatchObject({
      uuid: 'p1',
      trench_text: 'K26 PAP TT B4',
      context_text: 'PapTT B4 1⚹001',
      context: 'c1',
      context_identifier: 1,
      identifier: '3',
      bag_category_text: 'Pottery',
      project_uuid: 'pr1',
      area_uuid: 'ar1',
      date_collected: '2026-10-11',
      phase_text: null,
    });
  });

  it('list_bags_lookup gets the picker label', () => {
    expect(rowFor(project(), 'list_bags_lookup')).toEqual({
      value: 'p1', label: 'Bag 3 - PapTT B4 1⚹001', object_category: 'Pottery',
    });
  });

  // As fixed by migration 067; before it the server never showed the suffix.
  it('list_bags_lookup ends with the origin when the bag has one', () => {
    const out = project({ payload: { ...payload, bag_origin: 'or1' } });
    expect(rowFor(out, 'list_bags_lookup').label).toBe('Bag 3 - PapTT B4 1⚹001 (excavation)');
    expect(rowFor(out, 'list_bags').bag_origin_text).toBe('excavation');
  });

  it('resolves a status term from any vocabulary, as the view joins vocab.terms by value', () => {
    const out = project({ payload: { ...payload, status: 'st1' } });
    expect(rowFor(out, 'list_bags').status).toBe('Registered');
  });

  // Known fields only: what the mirror cannot answer stays null, and the
  // strings are what the server's concat()/|| would produce.
  it('leaves labels null when the mirror does not have them, as the server would', () => {
    const out = project({ lookups: { trench: null, asu: null, asuRecord: null, terms: [] } });
    expect(rowFor(out, 'list_bags')).toMatchObject({
      trench_text: null, context_text: ' ', context: null, bag_category_text: null,
    });
    expect(rowFor(out, 'list_bags_lookup').label).toBe('Bag 3');
  });
});

describe('stripPending', () => {
  it('removes the mark and nothing else', () => {
    expect(stripPending({ uuid: 'p1', a: 1, [PENDING_FIELD]: 'p1' })).toEqual({ uuid: 'p1', a: 1 });
  });

  it('passes through bodies without it, unchanged and uncopied', () => {
    const body = { a: 1 };
    expect(stripPending(body)).toBe(body);
    expect(stripPending(null)).toBeNull();
    expect(stripPending([{ a: 1 }])).toEqual([{ a: 1 }]);
  });
});

async function sqliteStore() {
  const db = createNodeSqliteDb();
  await migrate(db);
  return createSqliteRowStore(db);
}

describe.each([
  ['sqlite', sqliteStore],
  ['in-memory', async () => createInMemoryRowStore()],
])('a projected bag in the mirror (%s)', (_name, makeStore) => {
  async function seeded() {
    const store = await makeStore();
    await store.replaceView('list_trenches', [lookups.trench]);
    await store.replaceView('list_context_asu', [lookups.asu], 'value');
    await store.replaceView('edit_context_asu', [lookups.asuRecord]);
    await store.replaceView('list_terms', lookups.terms, 'type');
    return store;
  }

  it('resolveBagLookups finds what the labels are made from', async () => {
    const store = await seeded();
    expect(await resolveBagLookups(store, payload)).toEqual(lookups);
  });

  it('resolveBagLookups returns nulls for a bag with no trench or ASU yet', async () => {
    const store = await seeded();
    const found = await resolveBagLookups(store, { uuid: 'p2' });
    expect(found).toMatchObject({ trench: null, asu: null, asuRecord: null });
  });

  /**
   * The point of the whole WP: after "Add Bag" offline, the record page and
   * the bag list answer from the mirror with the new bag in them, marked.
   */
  it('is what the record page and the list read back, marked pending', async () => {
    const store = await seeded();
    await store.replaceView('list_bags', [{ uuid: 's1', trench: 't1', identifier: '1' }]);
    const out = projectBag({
      view: 'edit_bag_pottery', payload, createdAt: 'x', lookups: await resolveBagLookups(store, payload),
    });
    for (const { view, pk, rows } of out) {
      // eslint-disable-next-line no-await-in-loop
      await store.putProvisional(view, rows, payload.uuid, pk);
    }

    const record = await runOfflineRequest('get', 'edit_bag_pottery?uuid=eq.p1', {}, store);
    expect(record.data).toHaveLength(1);
    expect(record.data[0]).toMatchObject({ uuid: 'p1', identifier: '3', [PENDING_FIELD]: 'p1' });

    const list = await runOfflineRequest('get', 'list_bags?trench=eq.t1&order=identifier.asc', {}, store);
    expect(list.data.map((r) => [r.identifier, r[PENDING_FIELD] ?? null])).toEqual([['1', null], ['3', 'p1']]);

    const picker = await runOfflineRequest('get', 'list_bags_lookup?value=eq.p1', {}, store);
    expect(picker.data[0].label).toBe('Bag 3 - PapTT B4 1⚹001');
  });
});

describe('stripPending on a table save (Phase I.2)', () => {
  it('strips the mark from every row of an array body', () => {
    expect(stripPending([{ uuid: 'a', [PENDING_FIELD]: 'a' }, { uuid: 'b' }])).toEqual([{ uuid: 'a' }, { uuid: 'b' }]);
  });
});
