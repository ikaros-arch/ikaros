/**
 * Opens (or reuses) the on-device SQLite connection for the offline cache.
 * The one file in Step 3 that cannot be unit-tested — `@capacitor-community/
 * sqlite` only runs on a real connection (native or `jeep-sqlite` on web);
 * verify this against the iPad, not here. Everything that depends on a `db`
 * (`sqliteRowStore.js`) takes it as a parameter instead of importing this
 * module, so that code stays testable without one.
 *
 * `checkConnectionsConsistency` + `isConnection` before `createConnection`:
 * the plugin throws if asked to create a connection that already exists
 * (e.g. a Vite HMR reload, or the app resuming from the background without
 * a full relaunch) — this is the documented guard against that.
 */
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';

const DB_NAME = 'ikaros_offline';
const DB_VERSION = 1;

let connectionPromise = null;

/** @returns {Promise<import('@capacitor-community/sqlite').SQLiteDBConnection>} */
export async function openOfflineDb() {
  if (!connectionPromise) connectionPromise = connect();
  return connectionPromise;
}

async function connect() {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const consistent = (await sqlite.checkConnectionsConsistency()).result;
  const alreadyOpen = consistent && (await sqlite.isConnection(DB_NAME, false)).result;
  const db = alreadyOpen
    ? await sqlite.retrieveConnection(DB_NAME, false)
    : await sqlite.createConnection(DB_NAME, false, 'no-encryption', DB_VERSION, false);
  await db.open();
  return db;
}
