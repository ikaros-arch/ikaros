/**
 * Apothiki offline (#55, step 6): check-ins queued with no connection, laid
 * over list_apothiki_items when read, and the scan resolver answered from the
 * mirror. Runs on the real SQLite row store (node:sqlite), as offlineWrites does.
 */
import { describe, it, expect } from 'vitest';
import { routeWrite, discardPending, isOfflineCreatable } from '../../src/offline/offlineWrites';
import { createOutbox } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { PENDING_FIELD } from '../../src/offline/provisional';
import { runOfflineRequest, OfflineViewNotCachedError } from '../../src/offline/offlineFallback';
import { overlayPendingCheckins, withCheckinAggregates } from '../../src/offline/apothiki';
import { offlineAccess } from '../../src/offline/editLock';
import { describeQueue } from '../../src/offline/queueView';
import { OFFLINE_VIEW_NAMES } from '../../src/offline/manifest';
import { createNodeSqliteDb } from './nodeSqliteDb';

const IN_LAB = 'term-in-lab';

const unchecked = (uuid, identifier, extra = {}) => ({
  uuid, kind: 'bag', identifier, category_text: 'Pottery', trench: 't1', trench_text: 'Trench A',
  context_text: 'A 12⚹2', date_collected: '2026-06-01', project_uuid: 'pr1', area_uuid: 'ar1',
  checkin: null, checkin_status: null, checkin_reason: null, checkin_reason_text: null, checkin_comment: null,
  checkin_method: null, checked_at: null, checked_by: null, checked_by_text: null, first_present_at: null,
  crate: null, crate_identifier: null, crate_title: null, location: null, location_path: null, room: null,
  ...extra,
});

const inCrate1 = {
  checkin: 'k0', checkin_status: 'present', checked_at: '2026-06-01T15:00:00+00:00', checked_by: 'p1',
  checked_by_text: 'A. Person', first_present_at: '2026-06-01T15:00:00+00:00',
  crate: 'c1', crate_identifier: '0001', crate_title: 'Pottery A', location: 's1', location_path: 'Room 1 › Stack 1', room: 'r1',
};

async function setup() {
  const db = createNodeSqliteDb();
  await migrate(db);
  const rowStore = createSqliteRowStore(db);
  const outbox = createOutbox(db);
  await rowStore.replaceView('list_apothiki_items', [unchecked('b1', '245', inCrate1), unchecked('b2', '246')]);
  await rowStore.replaceView('list_crates', [
    { uuid: 'c1', identifier: '0001', title: 'Pottery A', location: 's1', location_path: 'Room 1 › Stack 1', room: 'r1' },
    { uuid: 'c2', identifier: '0002', title: 'Obsidian', location: 's2', location_path: 'Room 1 › Stack 2', room: 'r1' },
  ]);
  await rowStore.replaceView('list_checkins', []);
  await rowStore.replaceView('edit_actor', [{ uuid: 'p1', name: 'A. Person' }]);
  await rowStore.replaceView('list_terms', [{ type: 'checkin_reason', terms: [{ value: IN_LAB, label: 'In lab' }] }], 'type');
  // For the bag-created-offline case.
  await rowStore.replaceView('list_trenches', [{ uuid: 't1', identifier: 'A', title: 'Trench A', project_uuid: 'pr1', area: 'ar1' }]);
  await rowStore.replaceView('list_context_asu', [{ value: 'a1', context: 'x1', context_label: 12 }], 'value');
  await rowStore.replaceView('edit_context_asu', [{ uuid: 'a1', identifier: '2' }]);
  return { rowStore, outbox, ctx: { offline: true, rowStore, outbox } };
}

const checkin = (uuid, bag, over = {}) => ({
  uuid, bag, find: null, crate: 'c2', status: 'present', reason: null, comment: null,
  method: 'scan', checked_at: '2026-11-08T10:00:00.000Z', checked_by: 'p1', ...over,
});

const get = async (rowStore, q) => (await runOfflineRequest('GET', q, {}, rowStore)).data;

describe('check-ins offline', () => {
  it('can be created offline; crates and locations cannot', () => {
    expect(isOfflineCreatable('edit_checkin')).toBe(true);
    expect(isOfflineCreatable('edit_crate')).toBe(false);
    expect(isOfflineCreatable('edit_location')).toBe(false);
  });

  it('queues a batch, one item per check-in, and adds each to the history', async () => {
    const { rowStore, outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'b2'), checkin('k2', 'b1')], ctx);

    expect((await outbox.list()).map((i) => [i.view, i.uuid])).toEqual([['edit_checkin', 'k1'], ['edit_checkin', 'k2']]);
    const [row] = await get(rowStore, 'list_checkins?item=eq.b2');
    expect(row).toMatchObject({
      uuid: 'k1', kind: 'bag', item_identifier: '246', crate_identifier: '0002', crate_title: 'Obsidian',
      location_path: 'Room 1 › Stack 2', checked_by_text: 'A. Person', [PENDING_FIELD]: 'k1',
    });
  });

  it("moves the bag in list_apothiki_items, so the crates' contents are right before it syncs", async () => {
    const { rowStore, ctx } = await setup();
    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'b1')], ctx);

    expect(await get(rowStore, 'list_apothiki_items?crate=eq.c1')).toEqual([]);
    const [moved] = await get(rowStore, 'list_apothiki_items?crate=eq.c2');
    expect(moved).toMatchObject({
      uuid: 'b1', checkin_status: 'present', crate_identifier: '0002', location: 's2',
      location_path: 'Room 1 › Stack 2', checked_at: '2026-11-08T10:00:00.000Z',
      // Its first check-in is history: a move does not re-certify it.
      first_present_at: '2026-06-01T15:00:00+00:00',
    });
  });

  it('records an absence with its reason and no crate', async () => {
    const { rowStore, ctx } = await setup();
    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'b1', { status: 'absent', crate: null, reason: IN_LAB })], ctx);
    const [row] = await get(rowStore, 'list_apothiki_items?uuid=eq.b1');
    expect(row).toMatchObject({ checkin_status: 'absent', checkin_reason_text: 'In lab', crate: null, location_path: null });
  });

  it('certifies an unchecked bag on its first present check-in', async () => {
    const { rowStore, ctx } = await setup();
    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'b2')], ctx);
    const [row] = await get(rowStore, 'list_apothiki_items?uuid=eq.b2');
    expect(row.first_present_at).toBe('2026-11-08T10:00:00.000Z');
  });

  it('keeps the bag when the check-in is discarded: back where it was, not gone', async () => {
    const { rowStore, outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'b1')], ctx);
    await discardPending({ uuid: 'k1', rowStore, outbox });

    const rows = await get(rowStore, 'list_apothiki_items?order=identifier');
    expect(rows.map((r) => r.uuid)).toEqual(['b1', 'b2']);
    expect(rows[0]).toMatchObject({ crate: 'c1', crate_identifier: '0001', checkin: 'k0' });
    expect(rows[0][PENDING_FIELD]).toBeUndefined();
  });

  it('lets a bag created offline be checked in before either syncs', async () => {
    const { rowStore, outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_bag', {
      uuid: 'nb', trench: 't1', asu: 'a1', identifier: 300, date_collected: '2026-11-08',
    }, ctx);
    const [fresh] = await get(rowStore, 'list_apothiki_items?uuid=eq.nb');
    expect(fresh).toMatchObject({ kind: 'bag', identifier: '300', context_text: 'A 12⚹2', checkin_status: null });

    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'nb')], ctx);
    expect((await get(rowStore, 'list_apothiki_items?crate=eq.c2')).map((r) => r.uuid)).toEqual(['nb']);
    // The check-in waits in the queue behind the bag it names (dependsOn).
    expect((await outbox.list()).map((i) => i.uuid)).toEqual(['nb', 'k1']);
  });

  it('names a queued check-in in the sync queue, and opens its crate', async () => {
    const { rowStore, outbox, ctx } = await setup();
    await routeWrite('POST', 'edit_checkin', [checkin('k1', 'b2')], ctx);
    const [entry] = await describeQueue(await outbox.list(), rowStore);
    expect(entry.label).toBe('Check-in: Bag 246 → crate 0002');
    expect(entry.route).toBe('/Apothiki/Crate/c2');
  });
});

describe('overlayPendingCheckins', () => {
  const pending = (over) => ({
    uuid: 'k1', item: 'b1', status: 'present', crate: 'c2', checked_at: '2026-11-08T10:00:00.000Z', ...over,
  });

  it('uses the newest pending check-in per item', () => {
    const [row] = overlayPendingCheckins([unchecked('b1', '1')], [
      pending({ uuid: 'k1', crate: 'c1', checked_at: '2026-11-08T09:00:00.000Z' }),
      pending({ uuid: 'k2', crate: 'c2', checked_at: '2026-11-08T11:00:00.000Z' }),
    ]);
    expect(row).toMatchObject({ checkin: 'k2', crate: 'c2' });
  });

  it('compares times as times, not strings, across the server and device formats', () => {
    // As strings, "…T10:30:00+00:00" sorts after "…T10:30:00.500Z"; as times it is earlier.
    const [row] = overlayPendingCheckins(
      [unchecked('b1', '1', { checkin: 'k0', checkin_status: 'present', crate: 'c1', checked_at: '2026-11-08T10:30:00+00:00' })],
      [pending({ checked_at: '2026-11-08T10:30:00.500Z' })],
    );
    expect(row.checkin).toBe('k1');
  });

  it('leaves an item alone when the server already has a later check-in', () => {
    const server = unchecked('b1', '1', { checkin: 'k9', checkin_status: 'present', crate: 'c1', checked_at: '2026-11-09T08:00:00+00:00' });
    expect(overlayPendingCheckins([server], [pending()])[0]).toBe(server);
  });

  it('returns the rows untouched when nothing is queued', () => {
    const rows = [unchecked('b1', '1')];
    expect(overlayPendingCheckins(rows, [])).toBe(rows);
  });
});

describe('apothiki_lookup offline (the scan resolver)', () => {
  it('is not mirrored: it is answered from the items and crates', () => {
    expect(OFFLINE_VIEW_NAMES).not.toContain('apothiki_lookup');
    for (const v of ['list_apothiki_items', 'list_checkins', 'list_crates', 'list_locations', 'edit_crate', 'edit_location']) {
      expect(OFFLINE_VIEW_NAMES).toContain(v);
    }
  });

  it('resolves a scanned bag, a scanned crate, and nothing else', async () => {
    const { rowStore } = await setup();
    expect(await get(rowStore, 'apothiki_lookup?uuid=eq.b1')).toEqual([{
      uuid: 'b1', kind: 'bag', identifier: '245', summary: 'Pottery', trench_text: 'Trench A',
      context_text: 'A 12⚹2', date_collected: '2026-06-01',
    }]);
    expect(await get(rowStore, 'apothiki_lookup?uuid=eq.c2')).toMatchObject([{ uuid: 'c2', kind: 'crate', identifier: '0002', summary: 'Obsidian' }]);
    expect(await get(rowStore, 'apothiki_lookup?uuid=eq.nope')).toEqual([]);
  });

  it('answers a non-pk query from the whole union', async () => {
    const { rowStore } = await setup();
    expect((await get(rowStore, 'apothiki_lookup?kind=eq.crate&order=identifier')).map((r) => r.identifier)).toEqual(['0001', '0002']);
  });

  it('still refuses views that are neither mirrored nor derived', async () => {
    const { rowStore } = await setup();
    await expect(runOfflineRequest('GET', 'edit_checkin', {}, rowStore)).rejects.toBeInstanceOf(OfflineViewNotCachedError);
  });
});

describe('offlineAccess for Apothiki', () => {
  const args = { offlineAuthoring: true, group: 'apothiki', itemAccess: 'edit', roleCanEdit: true };
  it('allows check-ins offline, but not crate or location edits', () => {
    expect(offlineAccess({ ...args, id: 'apothiki.check' }).canCreate).toBe(true);
    expect(offlineAccess({ ...args, id: 'apothiki.crate' }).canCreate).toBe(false);
    expect(offlineAccess({ ...args, id: 'apothiki.location' }).canCreate).toBe(false);
  });

  it('still needs offline authoring, edit access and the role', () => {
    expect(offlineAccess({ ...args, id: 'apothiki.check', offlineAuthoring: false }).canCreate).toBe(false);
    expect(offlineAccess({ ...args, id: 'apothiki.check', roleCanEdit: false }).canCreate).toBe(false);
    expect(offlineAccess({ ...args, id: 'apothiki.check', itemAccess: 'view' }).canCreate).toBe(false);
  });
});

describe('withCheckinAggregates', () => {
  const none = (v) => ({ view_name: v, mode: 'none', touched: [], deleted: [] });

  it('refetches the crate and location counts whole when check-ins changed', () => {
    const out = withCheckinAggregates([
      { view_name: 'list_checkins', mode: 'rows', touched: ['k1'], deleted: [] },
      none('list_crates'), none('list_locations'), none('list_bags'),
    ]);
    expect(out.find((r) => r.view_name === 'list_crates').mode).toBe('whole');
    expect(out.find((r) => r.view_name === 'list_locations').mode).toBe('whole');
    expect(out.find((r) => r.view_name === 'list_bags').mode).toBe('none');
  });

  it('also when an item changed (a bag deleted leaves its crate one short)', () => {
    const out = withCheckinAggregates([
      { view_name: 'list_apothiki_items', mode: 'rows', touched: [], deleted: ['b1'] }, none('list_crates'),
    ]);
    expect(out[1].mode).toBe('whole');
  });

  it('leaves them alone when neither changed', () => {
    const delta = [none('list_checkins'), none('list_apothiki_items'), none('list_crates'), { view_name: 'list_bags', mode: 'rows', touched: ['x'], deleted: [] }];
    expect(withCheckinAggregates(delta)).toBe(delta);
  });
});
