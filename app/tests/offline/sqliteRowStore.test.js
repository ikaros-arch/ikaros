/**
 * `db` here is a minimal in-memory fake implementing exactly the statement
 * shapes `sqliteRowStore.js` issues — not a real SQL engine. That's enough
 * to prove the store's own logic (swap semantics, pk fast path, LRU), which
 * is the part this repo's code actually owns; the real SQL only runs for
 * real on the device (verify there, not here — see `sqliteConnection.js`'s
 * header).
 */
import { describe, it, expect, vi } from 'vitest';
import { createSqliteRowStore, migrate } from '../../src/offline/sqliteRowStore';

function createFakeSqliteDb() {
  const rows = []; // {view, pk, data}
  const meta = new Map(); // view -> {synced_at_xid, synced_at}
  const syncMeta = new Map(); // key -> value

  function execOne(statement, values = []) {
    // No provisional rows in this fake (those are tested on real SQLite in
    // sqliteRowStore.sql.test.js), so "server rows only" is every row.
    if (statement === 'DELETE FROM view_rows WHERE view = ? AND pending IS NULL') {
      const [view] = values;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].view === view) rows.splice(i, 1);
    } else if (statement === 'INSERT OR REPLACE INTO view_rows (view, pk, data) VALUES (?, ?, ?)') {
      const [view, pk, data] = values;
      const existing = rows.findIndex((r) => r.view === view && r.pk === pk);
      if (existing === -1) rows.push({ view, pk, data });
      else rows[existing] = { view, pk, data };
    } else if (/^DELETE FROM view_rows WHERE view = \? AND pk IN \(\?(,\?)*\)$/.test(statement)) {
      const [view, ...pks] = values;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].view === view && pks.includes(rows[i].pk)) rows.splice(i, 1);
      }
    } else if (statement === 'DELETE FROM view_rows') {
      rows.length = 0;
    } else if (statement === 'DELETE FROM view_meta') {
      meta.clear();
    } else if (statement === 'DELETE FROM sync_meta') {
      syncMeta.clear();
    } else if (statement === 'DELETE FROM media') {
      // nothing modelled in this fake
    } else {
      throw new Error(`fake sqlite: unhandled statement "${statement}"`);
    }
  }

  const queryCalls = [];

  return {
    execute: vi.fn(async () => {}),
    executeSet: vi.fn(async (statements) => {
      for (const { statement, values } of statements) execOne(statement, values);
    }),
    run: vi.fn(async (sql, values) => {
      if (sql.startsWith('INSERT INTO view_meta')) {
        const [view, xid, at] = values;
        meta.set(view, { synced_at_xid: xid, synced_at: at });
        return;
      }
      if (sql.startsWith('INSERT INTO sync_meta')) {
        const [key, value] = values;
        syncMeta.set(key, value);
        return;
      }
      throw new Error(`fake sqlite: unhandled run "${sql}"`);
    }),
    query: vi.fn(async (sql, values) => {
      queryCalls.push(sql);
      if (sql === 'SELECT data FROM view_rows WHERE view = ?') {
        const [view] = values;
        return { values: rows.filter((r) => r.view === view).map((r) => ({ data: r.data })) };
      }
      if (sql === 'SELECT data FROM view_rows WHERE view = ? ORDER BY pk LIMIT ? OFFSET ?') {
        const [view, limit, offset] = values;
        const page = rows.filter((r) => r.view === view)
          .sort((a, b) => (a.pk < b.pk ? -1 : 1))
          .slice(offset, offset + limit);
        return { values: page.map((r) => ({ data: r.data })) };
      }
      if (sql === 'SELECT data FROM view_rows WHERE view = ? AND pk = ?') {
        const [view, pk] = values;
        return { values: rows.filter((r) => r.view === view && r.pk === pk).map((r) => ({ data: r.data })) };
      }
      if (sql === 'SELECT synced_at_xid, synced_at FROM view_meta WHERE view = ?') {
        const [view] = values;
        const m = meta.get(view);
        return { values: m ? [m] : [] };
      }
      if (sql === 'SELECT value FROM sync_meta WHERE key = ?') {
        const [key] = values;
        return { values: syncMeta.has(key) ? [{ value: syncMeta.get(key) }] : [] };
      }
      if (sql === 'PRAGMA table_info(view_rows)') {
        return { values: ['view', 'pk', 'data', 'pending'].map((name) => ({ name })) };
      }
      if (sql.startsWith('PRAGMA ')) {
        const name = sql.slice('PRAGMA '.length);
        const pragmas = { page_count: 10, page_size: 4096, freelist_count: 2 };
        return { values: [{ [name]: pragmas[name] ?? 0 }] };
      }
      if (sql.startsWith('SELECT view, count(*) AS row_count')) {
        const byView = new Map();
        for (const r of rows) {
          const entry = byView.get(r.view) ?? { view: r.view, row_count: 0, bytes: 0 };
          entry.row_count += 1;
          entry.bytes += r.data.length;
          byView.set(r.view, entry);
        }
        return { values: [...byView.values()].sort((a, b) => b.bytes - a.bytes) };
      }
      throw new Error(`fake sqlite: unhandled query "${sql}"`);
    }),
    queryCalls,
  };
}

describe('migrate', () => {
  // The column migration for older databases runs on real SQLite, in
  // sqliteRowStore.sql.test.js; this only checks the base schema.
  it('creates the view_rows, view_meta, sync_meta, media and outbox tables', async () => {
    const db = createFakeSqliteDb();
    await migrate(db);
    const sql = db.execute.mock.calls[0][0];
    for (const table of ['view_rows', 'view_meta', 'sync_meta', 'media', 'outbox']) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
    }
  });
});

describe('sync meta', () => {
  it('round-trips a value, upserts on a second write, and is wiped by clear()', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    expect(await store.getSyncMeta('scope')).toBeNull();
    await store.setSyncMeta('scope', 'a');
    await store.setSyncMeta('scope', 'b');
    expect(await store.getSyncMeta('scope')).toBe('b');
    await store.clear();
    expect(await store.getSyncMeta('scope')).toBeNull();
  });
});

describe('createSqliteRowStore', () => {
  it('reclaims the freed space on clear, rather than leaving the file at its old size', async () => {
    const db = createFakeSqliteDb();
    const store = createSqliteRowStore(db);
    await store.replaceView('list_bags', [{ uuid: 'b1' }]);
    await store.clear();
    // Outside a transaction: neither statement is legal inside one.
    expect(db.execute).toHaveBeenCalledWith('PRAGMA wal_checkpoint(TRUNCATE);', false);
    expect(db.execute).toHaveBeenCalledWith('VACUUM;', false);
  });

  it('reports where the database\u2019s bytes went', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    await store.replaceView('list_bags', [{ uuid: 'b1', note: 'x'.repeat(200) }]);
    await store.replaceView('list_terms', [{ uuid: 't1' }]);
    const stats = await store.stats();
    expect(stats.fileBytes).toBe(10 * 4096);
    expect(stats.freeBytes).toBe(2 * 4096);
    expect(stats.byView[0].view).toBe('list_bags'); // biggest first
    expect(stats.byView[0].rows).toBe(1);
    expect(stats.byView[0].bytes).toBeGreaterThan(stats.byView[1].bytes);
  });

  it('returns an empty array for a view never written', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    expect(await store.getRows('list_bags')).toEqual([]);
  });

  it('replaceView swaps the whole row set, not a merge', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    await store.replaceView('list_bags', [{ uuid: '1' }, { uuid: '2' }]);
    await store.replaceView('list_bags', [{ uuid: '3' }]);
    expect(await store.getRows('list_bags')).toEqual([{ uuid: '3' }]);
  });

  it('keeps separate views separate', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    await store.replaceView('list_bags', [{ uuid: 'b1' }]);
    await store.replaceView('list_terms', [{ value: 't1' }]);
    expect(await store.getRows('list_bags')).toEqual([{ uuid: 'b1' }]);
    expect(await store.getRows('list_terms')).toEqual([{ value: 't1' }]);
  });

  it('getRowByPk finds a single row without loading the whole view, and null when absent', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    await store.replaceView('list_bags', [{ uuid: 'b1', identifier: 'Bag 1' }, { uuid: 'b2' }]);
    expect(await store.getRowByPk('list_bags', 'b1')).toEqual({ uuid: 'b1', identifier: 'Bag 1' });
    expect(await store.getRowByPk('list_bags', 'missing')).toBeNull();
  });

  it('respects a custom pk column', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    await store.replaceView('list_terms', [{ value: 'v1', label: 'Pottery' }], 'value');
    expect(await store.getRowByPk('list_terms', 'v1')).toEqual({ value: 'v1', label: 'Pottery' });
  });

  it('getMeta is null until setMeta is called', async () => {
    const store = createSqliteRowStore(createFakeSqliteDb());
    expect(await store.getMeta('list_bags')).toBeNull();
    await store.setMeta('list_bags', { syncedAtXid: 42, syncedAt: '2026-10-02T00:00:00Z' });
    expect(await store.getMeta('list_bags')).toEqual({ syncedAtXid: 42, syncedAt: '2026-10-02T00:00:00Z' });
  });

  it('clear() empties rows and meta', async () => {
    const db = createFakeSqliteDb();
    const store = createSqliteRowStore(db);
    await store.replaceView('list_bags', [{ uuid: '1' }]);
    await store.setMeta('list_bags', { syncedAtXid: 1, syncedAt: 'x' });
    await store.clear();
    expect(await store.getRows('list_bags')).toEqual([]);
    expect(await store.getMeta('list_bags')).toBeNull();
  });

  it('caches parsed rows — a second getRows for the same view does not re-query', async () => {
    const db = createFakeSqliteDb();
    const store = createSqliteRowStore(db);
    await store.replaceView('list_bags', [{ uuid: '1' }]);
    await store.getRows('list_bags');
    const callsAfterFirst = db.queryCalls.length;
    await store.getRows('list_bags');
    expect(db.queryCalls.length).toBe(callsAfterFirst); // no new query
  });

  it('replaceView invalidates that view\'s cache entry', async () => {
    const db = createFakeSqliteDb();
    const store = createSqliteRowStore(db);
    await store.replaceView('list_bags', [{ uuid: '1' }]);
    await store.getRows('list_bags'); // now cached
    await store.replaceView('list_bags', [{ uuid: '2' }]);
    expect(await store.getRows('list_bags')).toEqual([{ uuid: '2' }]); // not the stale cached '1'
  });

  it('evicts the least-recently-used view once past the LRU limit', async () => {
    const db = createFakeSqliteDb();
    const store = createSqliteRowStore(db, { lruLimit: 2 });
    await store.replaceView('a', [{ uuid: '1' }]);
    await store.replaceView('b', [{ uuid: '2' }]);
    await store.replaceView('c', [{ uuid: '3' }]);

    await store.getRows('a'); // cached: [a]
    await store.getRows('b'); // cached: [a, b]
    await store.getRows('a'); // hit, bumps 'a' to most-recently-used: [b, a]
    await store.getRows('c'); // miss, caches 'c' -> over limit -> evicts 'b' (now oldest): [a, c]

    const callsBefore = db.queryCalls.length;
    await store.getRows('a'); // survived the eviction -> still cached, no new query
    expect(db.queryCalls.length).toBe(callsBefore);
    await store.getRows('b'); // evicted -> must re-query (checked last: re-inserting 'b' now evicts 'a' in turn)
    expect(db.queryCalls.length).toBe(callsBefore + 1);
  });
});

// Phase I.3: applying a delta rather than swapping a whole view.
describe('createSqliteRowStore — row-level delta', () => {
  const seed = async (db) => {
    const store = createSqliteRowStore(db);
    await migrate(db);
    await store.replaceView('list_bags', [{ uuid: '1', n: 'a' }, { uuid: '2', n: 'b' }, { uuid: '3', n: 'c' }]);
    return store;
  };

  it('upsertRows replaces by pk without clearing the view', async () => {
    const db = createFakeSqliteDb();
    const store = await seed(db);
    await store.upsertRows('list_bags', [{ uuid: '2', n: 'B!' }]);
    const rows = await store.getRows('list_bags');
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.uuid === '2')).toEqual({ uuid: '2', n: 'B!' });
    expect(rows.find((r) => r.uuid === '1')).toEqual({ uuid: '1', n: 'a' });
  });

  it('upsertRows inserts rows new to the view', async () => {
    const db = createFakeSqliteDb();
    const store = await seed(db);
    await store.upsertRows('list_bags', [{ uuid: '4', n: 'd' }]);
    expect(await store.getRows('list_bags')).toHaveLength(4);
  });

  // A stale LRU entry would serve pre-delta rows to the next read.
  it('upsertRows invalidates the parsed cache', async () => {
    const db = createFakeSqliteDb();
    const store = await seed(db);
    await store.getRows('list_bags');            // populate the LRU
    await store.upsertRows('list_bags', [{ uuid: '1', n: 'A!' }]);
    const rows = await store.getRows('list_bags');
    expect(rows.find((r) => r.uuid === '1')).toEqual({ uuid: '1', n: 'A!' });
  });

  it('deleteRows drops only the named pks and invalidates the cache', async () => {
    const db = createFakeSqliteDb();
    const store = await seed(db);
    await store.getRows('list_bags');
    await store.deleteRows('list_bags', ['1', '3']);
    expect(await store.getRows('list_bags')).toEqual([{ uuid: '2', n: 'b' }]);
  });

  it('deleteRows ignores pks the view does not hold', async () => {
    const db = createFakeSqliteDb();
    const store = await seed(db);
    await store.deleteRows('list_bags', ['nope']);
    expect(await store.getRows('list_bags')).toHaveLength(3);
  });

  // SQLITE_MAX_VARIABLE_NUMBER is 999 on older builds, so a big delta must
  // be split across statements rather than bound as one giant IN list.
  it('deleteRows chunks large pk lists into several statements', async () => {
    const db = createFakeSqliteDb();
    const store = createSqliteRowStore(db);
    await migrate(db);
    const many = Array.from({ length: 1200 }, (_, i) => ({ uuid: String(i) }));
    await store.replaceView('list_bags', many);

    await store.deleteRows('list_bags', many.map((r) => r.uuid));
    expect(await store.getRows('list_bags')).toEqual([]);

    const sets = db.executeSet.mock.calls.at(-1)[0];
    expect(sets).toHaveLength(3); // 1200 pks at 500 per statement
    sets.forEach((s) => expect(s.values.length).toBeLessThanOrEqual(501)); // view + <=500 pks
  });

  it('upsertRows and deleteRows are no-ops on empty input', async () => {
    const db = createFakeSqliteDb();
    const store = await seed(db);
    await store.upsertRows('list_bags', []);
    await store.deleteRows('list_bags', []);
    expect(await store.getRows('list_bags')).toHaveLength(3);
  });
});
