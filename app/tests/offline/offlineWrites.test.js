/**
 * @vitest-environment node
 *
 * Phase I.2, WP3: which writes the outbox takes, and what each does to the
 * mirror. Real outbox and row store on `node:sqlite`.
 */
import { describe, it, expect } from 'vitest';
import { routeWrite, isOfflineCreatable, parseWriteTarget } from '../../src/offline/offlineWrites';
import { createOutbox } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { PENDING_FIELD } from '../../src/offline/provisional';
import { runOfflineRequest } from '../../src/offline/offlineFallback';
import { createNodeSqliteDb } from './nodeSqliteDb';
import { createInitialAsu } from '../../src/helpers/initialAsu';
import { stashUpload } from '../../src/offline/uploadQueue';

async function setup() {
  const db = createNodeSqliteDb();
  await migrate(db);
  const rowStore = createSqliteRowStore(db);
  const outbox = createOutbox(db);
  await rowStore.replaceView('list_trenches', [{ uuid: 't1', identifier: 'PapTT B4', title: 'K26 PAP TT B4' }]);
  await rowStore.replaceView('list_context_asu', [{ value: 'a1', context: 'c1', context_label: 1 }], 'value');
  await rowStore.replaceView('edit_context_asu', [{ uuid: 'a1', identifier: '001' }]);
  await rowStore.replaceView('list_terms', [], 'type');
  await rowStore.replaceView('list_bags', [{ uuid: 's1', trench: 't1', identifier: '1' }]);
  return { rowStore, outbox, ctx: (offline) => ({ offline, rowStore, outbox }) };
}

const bag = { uuid: 'p1', trench: 't1', asu: 'a1', identifier: 3, date_collected: '2026-10-11' };

describe('parseWriteTarget / isOfflineCreatable', () => {
  it('reads the view and the record uuid from a query string', () => {
    expect(parseWriteTarget('edit_bag_pottery?uuid=eq.p1&select=*')).toEqual({ view: 'edit_bag_pottery', uuid: 'p1', uuids: ['p1'] });
    expect(parseWriteTarget('edit_bag_pottery')).toEqual({ view: 'edit_bag_pottery', uuid: null, uuids: [] });
    // How a table save deletes rows (useTableSave).
    expect(parseWriteTarget('edit_context_asu?uuid=eq(any).{a,b}&limit=2&order=uuid'))
      .toEqual({ view: 'edit_context_asu', uuid: null, uuids: ['a', 'b'] });
  });

  it('v1 creates bags (WP3), contexts, ASUs, finds (WP4) and photos (WP8), and nothing else', () => {
    for (const v of ['edit_bag_pottery', 'edit_bag', 'edit_context_filldeposit', 'edit_context_cut',
      'edit_context_section', 'edit_context_asu', 'edit_find', 'edit_photo_bag', 'edit_photo_field']) {
      expect(isOfflineCreatable(v)).toBe(true);
    }
    for (const v of ['edit_trench', 'edit_object_pottery', 'upload']) {
      expect(isOfflineCreatable(v)).toBe(false);
    }
  });
});

describe('routeWrite: create offline', () => {
  it('queues the bag, shows it, and answers like return=representation', async () => {
    const { rowStore, outbox, ctx } = await setup();

    const res = await routeWrite('POST', 'edit_bag_pottery', bag, ctx(true));

    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ uuid: 'p1', identifier: '3', [PENDING_FIELD]: 'p1' });
    expect((await outbox.list()).map((i) => [i.view, i.uuid])).toEqual([['edit_bag_pottery', 'p1']]);
    const list = await runOfflineRequest('get', 'list_bags?trench=eq.t1&order=identifier.asc', {}, rowStore);
    expect(list.data.map((r) => r.identifier)).toEqual(['1', '3']);
  });

  it('online, a create is left to the network', async () => {
    const { outbox, ctx } = await setup();
    expect(await routeWrite('POST', 'edit_bag_pottery', bag, ctx(false))).toBeNull();
    expect(await outbox.list()).toEqual([]);
  });

  it('a type not yet creatable offline is not taken (the caller refuses it)', async () => {
    const { outbox, ctx } = await setup();
    expect(await routeWrite('POST', 'edit_trench', { uuid: 't9' }, ctx(true))).toBeNull();
    expect(await outbox.list()).toEqual([]);
  });

  // The generic "New" (useCrudActions) posts no uuid and lets the server
  // assign one. Offline the device must, or nothing could address the record
  // later and every replay retry would insert another row.
  it('gives a payload without a uuid one, and uses it everywhere', async () => {
    const { rowStore, outbox, ctx } = await setup();
    const [row] = await routeWrite('POST', 'edit_bag_pottery', { identifier: 3 }, ctx(true));

    expect(row.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const [item] = await outbox.list();
    expect([item.uuid, item.payload.uuid]).toEqual([row.uuid, row.uuid]);
    expect(await rowStore.provisionalRecords()).toEqual([row.uuid]);
  });
});

describe('routeWrite: edit a pending record (decision 1)', () => {
  it('merges into the queued create and re-projects, offline', async () => {
    const { rowStore, outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_bag_pottery', bag, ctx(true));

    // The page saves back the whole row it loaded, mark included.
    const loaded = (await rowStore.getRowByPk('edit_bag_pottery', 'p1'));
    const res = await routeWrite('PATCH', 'edit_bag_pottery?uuid=eq.p1', { ...loaded, identifier: '4' }, ctx(true));

    expect(res[0]).toMatchObject({ uuid: 'p1', identifier: '4' });
    const [item] = await outbox.list();
    expect(item.payload.identifier).toBe('4');
    expect(item.payload).not.toHaveProperty(PENDING_FIELD);
    expect((await rowStore.getRowByPk('list_bags', 'p1')).identifier).toBe('4');
  });

  // The server does not have it yet, so even online the edit goes in the queue.
  it('does the same online', async () => {
    const { outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_bag_pottery', bag, ctx(true));
    expect(await routeWrite('PATCH', 'edit_bag_pottery?uuid=eq.p1', { identifier: '5' }, ctx(false))).not.toBeNull();
    expect((await outbox.findByUuid('p1')).payload.identifier).toBe('5');
  });

  // The bag page's shared sheet saves through edit_bag, whatever the subtype.
  it('accepts an edit through edit_bag for a bag queued under its subtype view', async () => {
    const { outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_bag_pottery', bag, ctx(true));
    const res = await routeWrite('PATCH', 'edit_bag?uuid=eq.p1', { description: 'sherds' }, ctx(true));
    expect(res[0]).toMatchObject({ uuid: 'p1', description: 'sherds' });
    expect((await outbox.findByUuid('p1')).view).toBe('edit_bag_pottery');
  });

  it('an edit to a record that is not queued is not taken', async () => {
    const { ctx } = await setup();
    expect(await routeWrite('PATCH', 'edit_bag?uuid=eq.s1', { a: 1 }, ctx(true))).toBeNull();
  });
});

describe('routeWrite: delete a pending record', () => {
  it('discards it: out of the queue and out of every view', async () => {
    const { rowStore, outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_bag_pottery', bag, ctx(true));

    const res = await routeWrite('DELETE', 'edit_bag_pottery?uuid=eq.p1', {}, ctx(true));

    expect(res[0].uuid).toBe('p1');
    expect(await outbox.list()).toEqual([]);
    expect(await rowStore.provisionalRecords()).toEqual([]);
    expect((await rowStore.getRows('list_bags')).map((r) => r.uuid)).toEqual(['s1']);
  });
});

describe('routeWrite: contexts, ASUs and finds (WP4)', () => {
  async function seeded() {
    const s = await setup();
    await s.rowStore.replaceView('list_areas', [{ uuid: 'ar1', title: 'Dhaskalio' }]);
    await s.rowStore.replaceView('list_trenches', [
      { uuid: 't1', identifier: 'PapTT B4', title: 'K26 PAP TT B4', area: 'ar1', project_uuid: 'pr1' },
    ]);
    await s.rowStore.replaceView('list_terms', [
      { type: 'context_type', terms: [{ value: 'ct-fill', label: 'Fill/Deposit', text_value: 'filldeposit' }] },
    ], 'type');
    return s;
  }

  /** The field chain: context → ASU in it → bag in that ASU → find, all offline. */
  it('a whole chain created offline reads back like server rows, all marked pending', async () => {
    const { rowStore, outbox, ctx } = await seeded();
    await routeWrite('POST', 'edit_context_filldeposit',
      { uuid: 'c1', trench: 't1', identifier: 12, context_type: 'ct-fill' }, ctx(true));
    await routeWrite('POST', 'edit_context_asu',
      { uuid: 'a2', parent_filldeposit: 'c1', identifier: '002' }, ctx(true));
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'b9', trench: 't1', asu: 'a2', identifier: 7 }, ctx(true));
    await routeWrite('POST', 'edit_find', { uuid: 'f1', trench: 't1', asu: 'a2', identifier: 4 }, ctx(true));

    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['c1', 'a2', 'b9', 'f1']);
    // The pickers the next form in the chain uses:
    expect((await rowStore.getRowByPk('list_context', 'c1')).label).toBe('PapTT B4 12 (Fill/Deposit )');
    expect((await rowStore.getRowByPk('list_context_asu', 'a2')).label).toBe('PapTT B4 12⚹002 (Fill/Deposit)');
    // ...and the bag and find, resolved through the pending ASU and context:
    expect((await rowStore.getRowByPk('list_bags', 'b9')).context_text).toBe('PapTT B4 12⚹002');
    expect((await rowStore.getRowByPk('list_finds_lookup', 'f1')).label).toBe('SF 4 - PapTT B4 12⚹002');
    // The context page's ASU sheet query:
    const asus = await runOfflineRequest('get', 'edit_context_asu?parent_filldeposit=eq.c1', {}, rowStore);
    expect(asus.data.map((r) => r.identifier)).toEqual(['002']);
  });

  // Decided 2026-10-11: a pending context takes its empty ASUs with it; only
  // something *in* the context or its ASUs stops the discard, and says what.
  it('discarding a context takes its empty ASUs with it', async () => {
    const { outbox, rowStore, ctx } = await seeded();
    await routeWrite('POST', 'edit_context_filldeposit', { uuid: 'c1', trench: 't1' }, ctx(true));
    await routeWrite('POST', 'edit_context_asu', { uuid: 'a2', parent_filldeposit: 'c1', identifier: '2' }, ctx(true));

    expect(await routeWrite('DELETE', 'edit_context_filldeposit?uuid=eq.c1', {}, ctx(true))).not.toBeNull();
    expect(await outbox.list()).toEqual([]);
    expect(await rowStore.provisionalRecords()).toEqual([]);
  });

  // The ASU would go with the context anyway; the bag in it is what is in the way.
  it('refuses while a bag is in one of its ASUs, naming the bag', async () => {
    const { outbox, ctx } = await seeded();
    await routeWrite('POST', 'edit_context_filldeposit', { uuid: 'c1', trench: 't1' }, ctx(true));
    await routeWrite('POST', 'edit_context_asu', { uuid: 'a2', parent_filldeposit: 'c1', identifier: '2' }, ctx(true));
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'b1', trench: 't1', asu: 'a2', identifier: '7' }, ctx(true));

    await expect(routeWrite('DELETE', 'edit_context_filldeposit?uuid=eq.c1', {}, ctx(true)))
      .rejects.toThrow(/belong to this one \(1\): bag 7 \(in ASU 2\)\. Delete or move/);
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['c1', 'a2', 'b1']);
  });
});

/**
 * Migration 068 (2026-10-11): the database no longer makes ASU 1; the app
 * does, right after creating a context (helpers/initialAsu.js). Offline that
 * request goes through the router like any other, so it is queued behind its
 * context and shown at once — the bag form can use it straight away.
 */
describe('a context created offline, with its ASU 1 (helpers/initialAsu.js)', () => {
  async function seeded() {
    const s = await setup();
    await s.rowStore.replaceView('list_trenches', [{ uuid: 't1', identifier: 'PapTT B4', title: 'T', project_uuid: 'pr1' }]);
    // What NewContext does: create the context, then createInitialAsu with
    // makeRequest — which, offline, is routeWrite.
    const request = (method, table, body) => routeWrite(method, table, body, s.ctx(true));
    const createContext = async (view, payload) => {
      const [row] = await request('POST', view, payload);
      await createInitialAsu(request, view, row);
      return row;
    };
    return { ...s, createContext };
  }

  it.each([
    ['edit_context_filldeposit', 'parent_filldeposit'],
    ['edit_context_surface', 'parent_surface'],
    ['edit_context_section', 'parent_section'],
  ])('%s: ASU 1 is queued right behind it, and shown in the picker', async (view, column) => {
    const { rowStore, outbox, createContext } = await seeded();
    await createContext(view, { uuid: 'c1', trench: 't1', identifier: 12, created_by: 'me' });

    const [context, asu] = await outbox.list();
    expect(context.uuid).toBe('c1');
    expect(asu).toMatchObject({ view: 'edit_context_asu', payload: { [column]: 'c1', identifier: '1', created_by: 'me' } });
    expect((await rowStore.getRowByPk('list_context_asu', asu.uuid))).toMatchObject({
      label: 'PapTT B4 12⚹1', context: 'c1', asu_label: '⚹ 1',
    });
  });

  it.each(['edit_context_cut', 'edit_context_structure'])('%s: no ASU 1, as before', async (view) => {
    const { outbox, createContext } = await seeded();
    await createContext(view, { uuid: 'c1', trench: 't1' });
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['c1']);
  });

  it('discarding the context takes its untouched ASU 1 with it', async () => {
    const { rowStore, outbox, ctx, createContext } = await seeded();
    await createContext('edit_context_filldeposit', { uuid: 'c1', trench: 't1' });
    await routeWrite('DELETE', 'edit_context_filldeposit?uuid=eq.c1', {}, ctx(true));
    expect(await outbox.list()).toEqual([]);
    expect(await rowStore.provisionalRecords()).toEqual([]);
  });

  // A bag in ASU 1 makes it the user's: it is no longer silently removable.
  it('but not once a bag has been put in it', async () => {
    const { outbox, ctx, createContext } = await seeded();
    await createContext('edit_context_filldeposit', { uuid: 'c1', trench: 't1' });
    const asu1 = (await outbox.list())[1].uuid;
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'b1', trench: 't1', asu: asu1 }, ctx(true));
    await expect(routeWrite('DELETE', 'edit_context_filldeposit?uuid=eq.c1', {}, ctx(true)))
      .rejects.toThrow(/belong to this one/);
  });
});

/**
 * The ASU table on a context's page saves every row at once — one
 * `?on_conflict=uuid` upsert (useTableSave), deletes as `uuid=eq(any).{…}`.
 * Offline that used to be refused outright ("Can't make changes while
 * offline"), which is where users naturally add ASU 2 (device test,
 * 2026-10-11).
 */
describe('routeWrite: a table save offline (the ASU table)', () => {
  // What useTableSave sends: every row, restamped, `geom`/`created_at` dropped.
  const restamp = (row) => ({ ...row, updated_at: '2026-10-11T12:00:00Z', updated_by: 'me', created_by: 'me' });

  async function withServerContext() {
    const s = await setup();
    await s.rowStore.replaceView('list_context_parent', [{ uuid: 'c0', identifier: 3, context_type: 'Fill/Deposit', trench_uuid: 't1' }]);
    await s.rowStore.replaceView('edit_context_asu', [
      { uuid: 's1', parent_filldeposit: 'c0', identifier: '1', title: 'Top', comment: null, updated_at: 'x' },
    ]);
    return s;
  }

  it('adds a new row and leaves the untouched synced rows alone', async () => {
    const { outbox, ctx, rowStore } = await withServerContext();
    const table = [
      restamp({ uuid: 's1', parent_filldeposit: 'c0', identifier: '1', title: 'Top', comment: '' }),
      restamp({ uuid: 'n2', parent_filldeposit: 'c0', identifier: '2', title: '', comment: '' }),
    ];
    const res = await routeWrite('POST', 'edit_context_asu?on_conflict=uuid', table, ctx(true));

    expect(res.map((r) => r.uuid)).toEqual(['s1', 'n2']);
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['n2']);
    const asus = await runOfflineRequest('get', 'edit_context_asu?parent_filldeposit=eq.c0', {}, rowStore);
    expect(asus.data.map((r) => r.identifier).sort()).toEqual(['1', '2']);
  });

  it('refuses the whole save if a synced row was changed, and applies nothing', async () => {
    const { outbox, ctx } = await withServerContext();
    const table = [
      restamp({ uuid: 's1', parent_filldeposit: 'c0', identifier: '1', title: 'Renamed' }),
      restamp({ uuid: 'n2', parent_filldeposit: 'c0', identifier: '2' }),
    ];
    await expect(routeWrite('POST', 'edit_context_asu?on_conflict=uuid', table, ctx(true)))
      .rejects.toThrow(/already synced/);
    expect(await outbox.list()).toEqual([]);
  });

  it("on a context created offline, edits its pending ASU 1 and adds ASU 2", async () => {
    const { outbox, ctx, rowStore } = await setup();
    const request = (method, table, body) => routeWrite(method, table, body, ctx(true));
    const [context] = await request('POST', 'edit_context_filldeposit', { uuid: 'c1', trench: 't1' });
    await createInitialAsu(request, 'edit_context_filldeposit', context);
    const asu1 = await runOfflineRequest('get', 'edit_context_asu?parent_filldeposit=eq.c1', {}, rowStore);

    // The table holds the provisional ASU 1 (mark stripped by makeRequest) plus a new row.
    const { _pending, ...asu1Row } = asu1.data[0];
    await request('POST', 'edit_context_asu?on_conflict=uuid', [
      restamp({ ...asu1Row, title: 'Upper fill' }),
      restamp({ uuid: 'n2', parent_filldeposit: 'c1', identifier: '2' }),
    ]);

    const items = await outbox.list();
    expect(items.map((i) => [i.view, i.payload.identifier])).toEqual([
      ['edit_context_filldeposit', undefined], ['edit_context_asu', '1'], ['edit_context_asu', '2'],
    ]);
    expect(items[1].payload.title).toBe('Upper fill');
  });

  it("deletes pending rows marked in the table, but offline won't delete synced ones", async () => {
    const { outbox, ctx } = await withServerContext();
    await routeWrite('POST', 'edit_context_asu', { uuid: 'n2', parent_filldeposit: 'c0', identifier: '2' }, ctx(true));
    await routeWrite('POST', 'edit_context_asu', { uuid: 'n3', parent_filldeposit: 'c0', identifier: '3' }, ctx(true));

    expect(await routeWrite('DELETE', 'edit_context_asu?uuid=eq(any).{s1,n2}&limit=2', {}, ctx(true))).toBeNull();
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['n2', 'n3']);

    const res = await routeWrite('DELETE', 'edit_context_asu?uuid=eq(any).{n2,n3}&limit=2&order=uuid', {}, ctx(true));
    expect(res.map((r) => r.uuid)).toEqual(['n2', 'n3']);
    expect(await outbox.list()).toEqual([]);
  });
});

describe('routeWrite: photos (WP8)', () => {
  async function seededPhotos() {
    const s = await setup();
    await s.rowStore.replaceView('list_bags', [{ uuid: 'b1', trench: 't1', asu: 'a1', context: 'c1', identifier: '5' }]);
    await s.rowStore.replaceView('edit_actor', [{ uuid: 'me', name: 'Hallvard' }]);
    return s;
  }
  const fs = () => ({
    writeFile: async () => {}, getUri: async ({ path }) => ({ uri: `file:///${path}` }),
  });
  const keep = (photoUuid) => stashUpload(
    { photoUuid, subtype: 'bag', file: { name: 'a.jpg', size: 10, type: 'image/jpeg' } },
    { fs: fs(), readBase64: async () => 'QQ==' },
  );
  const photo = { uuid: 'ph1', bag: 'b1', filename: 'ph1.jpg', identifier: '1', photographer: 'me' };

  it('saving a photo kept offline queues its file first, then the row, and lists it', async () => {
    const { rowStore, outbox, ctx } = await seededPhotos();
    await keep('ph1');
    await routeWrite('POST', 'edit_photo_bag', photo, ctx(true));

    expect((await outbox.list()).map((i) => [i.view, i.uuid])).toEqual([
      ['upload', 'ph1:file'], ['edit_photo_bag', 'ph1'],
    ]);
    const listed = await runOfflineRequest('get', 'list_photo_bag?bag=eq.b1', {}, rowStore);
    expect(listed.data[0]).toMatchObject({ uuid: 'ph1', filename: 'ph1.jpg', bag: 'b1', photographer_text: 'Hallvard', trench: 't1' });
  });

  // Online, but the file never reached the server: the row must not go first.
  it('online, a photo whose file is only on the device still goes through the queue', async () => {
    const { outbox, ctx } = await seededPhotos();
    await keep('ph1');
    expect(await routeWrite('POST', 'edit_photo_bag', photo, ctx(false))).not.toBeNull();
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['ph1:file', 'ph1']);
  });

  it('online, a photo whose file was uploaded goes to the server as before', async () => {
    const { ctx } = await seededPhotos();
    expect(await routeWrite('POST', 'edit_photo_bag', { ...photo, uuid: 'ph2' }, ctx(false))).toBeNull();
  });

  it('discarding the photo takes its file with it, device copy included', async () => {
    const { outbox, ctx, rowStore } = await seededPhotos();
    await keep('ph1');
    await routeWrite('POST', 'edit_photo_bag', photo, ctx(true));
    const removed = [];
    await routeWrite('DELETE', 'edit_photo_bag?uuid=eq.ph1', {}, { ...ctx(true), removeUploadFile: async (p) => removed.push(p.path) });
    expect(await outbox.list()).toEqual([]);
    expect(removed).toEqual(['offline-uploads/ph1.jpg']);
    expect(await rowStore.provisionalRecords()).toEqual([]);
  });

  it('the file alone cannot be discarded while its photo waits for it', async () => {
    const { ctx } = await seededPhotos();
    await keep('ph1');
    await routeWrite('POST', 'edit_photo_bag', photo, ctx(true));
    await expect(routeWrite('DELETE', 'upload?uuid=eq.ph1:file', {}, ctx(true))).rejects.toThrow(/belong to this one/);
  });
});
