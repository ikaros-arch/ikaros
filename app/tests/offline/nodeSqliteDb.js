/**
 * A real SQLite database for tests, in the shape of the
 * `@capacitor-community/sqlite` `SQLiteDBConnection` the offline stores take.
 *
 * The older store tests (`sqliteRowStore.test.js`, `mediaStore.test.js`) use
 * fakes that match statement strings, which cannot tell whether the SQL
 * itself is right. Node 22.13+ ships SQLite as `node:sqlite`, so new tests
 * can run the actual statements instead: a typo, a missing column or a
 * violated constraint fails here rather than on the iPad.
 *
 * Only the four methods the stores use, with the plugin's return shapes:
 *   execute(sql, transaction = true)            → {changes: {changes}}
 *   run(sql, values = [], transaction = true)   → {changes: {changes, lastId}}
 *   query(sql, values = [])                     → {values: rows}
 *   executeSet([{statement, values}], transaction = true) → {changes: {changes}}
 * The plugin wraps each call in a transaction unless told not to; so does this,
 * which is also what makes VACUUM (`transaction = false`) behave as on device.
 */
import { DatabaseSync } from 'node:sqlite';

export function createNodeSqliteDb(path = ':memory:') {
  const db = new DatabaseSync(path);

  function inTransaction(transaction, fn) {
    if (!transaction || db.isTransaction) return fn();
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    async execute(sql, transaction = true) {
      inTransaction(transaction, () => db.exec(sql));
      return { changes: { changes: 0 } };
    },
    async run(sql, values = [], transaction = true) {
      const r = inTransaction(transaction, () => db.prepare(sql).run(...values));
      return { changes: { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) } };
    },
    async query(sql, values = []) {
      return { values: db.prepare(sql).all(...values) };
    },
    async executeSet(set, transaction = true) {
      let changes = 0;
      inTransaction(transaction, () => {
        for (const { statement, values = [] } of set) {
          changes += Number(db.prepare(statement).run(...values).changes);
        }
      });
      return { changes: { changes } };
    },
    /** For tests only: close the handle (a file-backed db can then be reopened). */
    close: () => db.close(),
  };
}
