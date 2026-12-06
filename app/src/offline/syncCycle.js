/**
 * One full sync cycle on demand (Phase I.2): send the outbox, sync the
 * mirror, tidy provisional rows, check what was sent for duplicate numbers,
 * and tell the UI. Used by Settings' *Update offline data* and the sync
 * queue's *Sync now*; the background poll runs the same steps around its
 * probe (hooks/useOfflineSyncPoll.js).
 *
 * `send` and `hasSession` are injected (the request layer and Keycloak live
 * outside offline/), and so is `sync`, so the order of the steps is testable.
 */
import { flushOutbox, queuedUuids, tidyProvisional } from './flush';
import { prepareSnapshot } from './snapshot';
import { reportDuplicatesAfterSync } from './syncDuplicates';
import { emitSyncEvent } from './syncEvents';

/**
 * @param {{rowStore: object, outbox: object, send: Function, hasSession: () => boolean,
 *   onProgress?: Function, sync?: Function}} opts
 * @returns {Promise<{flushed: object|null, result: object}>}
 */
export async function runSyncCycle({
  rowStore, outbox, send, hasSession, onProgress = () => {}, sync = prepareSnapshot,
}) {
  let flushed = null;
  try {
    flushed = await flushOutbox({ outbox, send, hasSession });
    // eslint-disable-next-line no-console -- worth seeing in a device console
    if (flushed.sent || flushed.failed || flushed.blocked || flushed.stopped) console.log('outbox flush:', flushed);
  } catch (e) {
    // A flush failing must not stop the read sync behind it.
    // eslint-disable-next-line no-console
    console.warn('outbox flush failed:', e?.message ?? e);
  }
  const queuedBeforeSync = await queuedUuids(outbox);
  try {
    const result = await sync({ rowStore, onProgress });
    if (!result?.skipped) {
      await tidyProvisional({ rowStore, outbox, queuedBeforeSync });
      try {
        await reportDuplicatesAfterSync(rowStore);
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('duplicate check after sync failed:', e?.message ?? e);
      }
    }
    return { flushed, result };
  } finally {
    emitSyncEvent('synced');
  }
}
