/**
 * @vitest-environment node
 *
 * Phase I.2, WP6: the queue as the user sees it — states, labels, links.
 */
import { describe, it, expect } from 'vitest';
import { queueState, routeFor, describeQueue, queueCounts } from '../../src/offline/queueView';
import { routeWrite } from '../../src/offline/offlineWrites';
import { createOutbox } from '../../src/offline/outbox';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';
import { createNodeSqliteDb } from './nodeSqliteDb';

const item = (uuid, view, payload = {}, status = 'queued', extra = {}) => ({
  id: uuid, uuid, view, status, payload: { uuid, ...payload }, lastError: null, ...extra,
});

describe('queueState', () => {
  it('waiting, sending, failed', () => {
    const states = queueState([
      item('b1', 'edit_bag_pottery'), item('b2', 'edit_bag_pottery', {}, 'sending'),
      item('b3', 'edit_bag_pottery', {}, 'failed'),
    ]).map((i) => i.state);
    expect(states).toEqual(['waiting', 'sending', 'failed']);
  });

  // A refused context holds its ASU, and the bag in that ASU, on hold — the
  // same chain flush.js holds back.
  it('puts the chain under a failed record on hold, naming what it waits for', () => {
    const states = queueState([
      item('c1', 'edit_context_filldeposit', {}, 'failed'),
      item('a1', 'edit_context_asu', { parent_filldeposit: 'c1' }),
      item('b1', 'edit_bag_pottery', { asu: 'a1' }),
      item('b2', 'edit_bag_pottery', { asu: 'other' }),
    ]);
    expect(states.map((i) => [i.uuid, i.state, i.blockedBy])).toEqual([
      ['c1', 'failed', null], ['a1', 'blocked', 'c1'], ['b1', 'blocked', 'a1'], ['b2', 'waiting', null],
    ]);
    expect(queueCounts(states)).toEqual({ total: 4, failed: 1, blocked: 2 });
  });
});

describe('routeFor', () => {
  it('opens each kind where the app shows it', () => {
    expect(routeFor(item('b1', 'edit_bag_bone_animal'))).toBe('/Bag/AnimalBone/b1');
    expect(routeFor(item('b1', 'edit_bag_seeds'))).toBe('/Bag/Seed/b1');
    expect(routeFor(item('c1', 'edit_context_cut'))).toBe('/Context/c1');
    expect(routeFor(item('f1', 'edit_find'))).toBe('/Find/f1');
    // An ASU has no page of its own: its context.
    expect(routeFor(item('a1', 'edit_context_asu', { parent_surface: 'c2' }))).toBe('/Context/c2');
    // A bag posted without a category has no type page.
    expect(routeFor(item('b1', 'edit_bag'))).toBeNull();
  });
});

describe('describeQueue', () => {
  it('labels records as the pickers do, from their provisional rows', async () => {
    const db = createNodeSqliteDb();
    await migrate(db);
    const rowStore = createSqliteRowStore(db);
    const outbox = createOutbox(db);
    await rowStore.replaceView('list_trenches', [{ uuid: 't1', identifier: 'B4', title: 'B4' }]);
    await rowStore.replaceView('list_terms', [], 'type');
    const ctx = { offline: true, rowStore, outbox };
    await routeWrite('POST', 'edit_context_cut', { uuid: 'c1', trench: 't1', identifier: 7 }, ctx);
    await routeWrite('POST', 'edit_bag_pottery', { uuid: 'b1', trench: 't1', identifier: 12 }, ctx);

    const described = await describeQueue(await outbox.list(), rowStore);

    expect(described.map((i) => [i.kind, i.label, i.route])).toEqual([
      ['context', 'B4 7 ( )', '/Context/c1'],
      ['bag', 'Bag 12', '/Bag/Pottery/b1'],
    ]);
  });

  it('falls back to kind and number when the mirror has no label', async () => {
    const described = await describeQueue([item('f1', 'edit_find', { identifier: '4' })], null);
    expect(described[0].label).toBe('Find 4');
  });
});
