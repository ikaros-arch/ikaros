/**
 * Bookkeeping for cached thumbnails, in the `media` table `sqliteRowStore.js`
 * already defines. Separate from the row store because it answers a different
 * question (which files are on disk) while sharing the one database handle.
 *
 * Why a table at all, when the files are on disk: the display path
 * (`mediaIndex.js`) has to answer "is this cached?" *synchronously*, inside
 * `iiifImageUrl()`, so it loads the whole key set once at start-up. Reading
 * one indexed column beats a filesystem stat per thumbnail.
 *
 * `uuid` holds the photo row's uuid and `path` the cache key — the key is
 * what display looks up, the uuid is kept for tracing a file back to a record.
 */
export function createSqliteMediaStore(db) {
  return {
    /** Every cached key, for `mediaIndex.js`'s in-memory set. */
    async keys() {
      const { values } = await db.query('SELECT path FROM media', []);
      return values.map((r) => r.path);
    },

    async record({ uuid, subtype, key, bytes }) {
      await db.run(
        'INSERT OR REPLACE INTO media (uuid, subtype, path, bytes, cached_at) VALUES (?, ?, ?, ?, ?)',
        [uuid, subtype, key, bytes, new Date().toISOString()]
      );
    },

    /** Sum of cached bytes — the "X MB used" figure in Settings. */
    async totalBytes() {
      const { values } = await db.query('SELECT sum(bytes) AS total FROM media', []);
      return values[0]?.total ?? 0;
    },

    async count() {
      const { values } = await db.query('SELECT count(*) AS n FROM media', []);
      return values[0]?.n ?? 0;
    },

    async clear() {
      await db.run('DELETE FROM media', []);
    },
  };
}
