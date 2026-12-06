import { describe, it, expect, vi } from 'vitest';
import { createSqliteMediaStore } from '../../src/offline/mediaStore';

/** Minimal fake implementing exactly the statements mediaStore.js issues. */
function fakeDb() {
  const rows = new Map();
  return {
    run: vi.fn(async (sql, values) => {
      if (sql.startsWith('INSERT OR REPLACE INTO media')) {
        const [uuid, subtype, path, bytes, cachedAt] = values;
        rows.set(path, { uuid, subtype, path, bytes, cached_at: cachedAt });
        return;
      }
      if (sql === 'DELETE FROM media') { rows.clear(); return; }
      throw new Error(`unhandled run: ${sql}`);
    }),
    query: vi.fn(async (sql) => {
      if (sql === 'SELECT path FROM media') return { values: [...rows.values()].map((r) => ({ path: r.path })) };
      if (sql === 'SELECT sum(bytes) AS total FROM media') {
        return { values: [{ total: rows.size ? [...rows.values()].reduce((s, r) => s + r.bytes, 0) : null }] };
      }
      if (sql === 'SELECT count(*) AS n FROM media') return { values: [{ n: rows.size }] };
      throw new Error(`unhandled query: ${sql}`);
    }),
    rows,
  };
}

describe('createSqliteMediaStore', () => {
  it('records a thumbnail and lists its key', async () => {
    const store = createSqliteMediaStore(fakeDb());
    await store.record({ uuid: 'p1', subtype: 'bag', key: 'bag__a.jpg', bytes: 18_000 });
    expect(await store.keys()).toEqual(['bag__a.jpg']);
    expect(await store.count()).toBe(1);
  });

  it('re-recording the same key replaces it rather than failing', async () => {
    const db = fakeDb();
    const store = createSqliteMediaStore(db);
    await store.record({ uuid: 'p1', subtype: 'bag', key: 'bag__a.jpg', bytes: 100 });
    await store.record({ uuid: 'p1', subtype: 'bag', key: 'bag__a.jpg', bytes: 200 });
    expect(await store.count()).toBe(1);
    expect(await store.totalBytes()).toBe(200);
  });

  it('totalBytes is 0 when nothing is cached (sum() returns NULL, not 0)', async () => {
    expect(await createSqliteMediaStore(fakeDb()).totalBytes()).toBe(0);
  });

  it('clear() empties the table', async () => {
    const store = createSqliteMediaStore(fakeDb());
    await store.record({ uuid: 'p1', subtype: 'bag', key: 'bag__a.jpg', bytes: 1 });
    await store.clear();
    expect(await store.keys()).toEqual([]);
  });
});
