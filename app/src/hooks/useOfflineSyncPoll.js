/**
 * Runs the background sync poll for the whole app (Phase I.3 step 8).
 *
 * **Mounted from `App.jsx`, deliberately.** The first version of this lived
 * in `useOfflineSnapshot`, which is only used by `OfflineDataCard` — so the
 * poll ran solely while the Settings page was open, which is close to the
 * opposite of what a background sync is for. It belongs at the app shell,
 * where it is alive for as long as the app is.
 *
 * Nothing here decides *what* to sync; that is `offline/poll.js`. This hook
 * only owns the lifecycle: start on mount, stop on unmount, and hand the
 * poller the live checks it needs.
 *
 * Overlap with a manual Update is handled in `prepareSnapshot` itself, not
 * here. A tick passes `skipIfBusy` and steps aside; the Update button waits
 * its turn. Keeping that in the function that writes the store means it holds
 * however many callers there turn out to be.
 */
import { useEffect, useRef } from 'react';
import { isNativeApp } from 'helpers/platform';
import { getOfflineRowStore, getOutbox, exposeOfflineDbTools } from '@/offline/offlineStore';
import { prepareSnapshot } from '@/offline/snapshot';
import { isOffline } from '@/offline/connectivity';
import { createPoller, pollOnce } from '@/offline/poll';
import { flushOutbox, queuedUuids, tidyProvisional } from '@/offline/flush';
import { reportDuplicatesAfterSync } from '@/offline/syncDuplicates';
import { emitSyncEvent } from '@/offline/syncEvents';
import { replayOutboxItem } from 'services/query';

/**
 * What the last ticks did, for a device console.
 *
 * A quiet tick is invisible by design — it applies nothing and logs nothing —
 * which leaves no way to tell "running, nothing changed" apart from "not
 * running at all". That ambiguity cost a debugging round on 2026-10-05, so
 * the counters exist to answer it: `__offlineDb.pollState()`.
 */
const stats = {
  started: false,
  ticks: 0,
  applied: 0,
  lastTickAt: null,
  lastChanged: null,
  lastError: null,
  lastFlush: null,
  tidied: 0,
};

/**
 * Each tick is **flush → sync → tidy** (Phase I.2):
 *  1. send what the outbox holds (`offline/flush.js`), so the sync that
 *     follows already sees the server with those records in it;
 *  2. the probe-gated sync, unchanged;
 *  3. after a sync, drop provisional rows whose record has left the outbox —
 *     by then the server's rows have replaced them, wherever it has them —
 *     and warn if anything sent turned out to share a number (WP5).
 *
 * @param {{onApplied?: (changedViews: string[]) => void, hasSession?: () => boolean}} [opts]
 *   `onApplied` is called after a tick actually applies something, with the
 *   views the probe flagged. The caller decides what to do with that — this
 *   hook deliberately knows nothing about which parts of the UI care.
 *   `hasSession` says whether there is a real signed-in session to send the
 *   outbox with; without it the flush waits.
 */
export function useOfflineSyncPoll({ onApplied, hasSession = () => false } = {}) {
  const native = isNativeApp();
  // Read at tick time, so a session that arrives later is seen without
  // restarting the poller.
  const hasSessionRef = useRef(hasSession);
  hasSessionRef.current = hasSession;

  useEffect(() => {
    if (!native) return undefined;

    // Open the outbox at launch, not on first write (Phase I.2): opening is
    // what returns items left mid-send by a killed app to the queue, and
    // what puts its console tools on `window.__offlineDb`.
    getOutbox().catch((error) => {
      // eslint-disable-next-line no-console -- nobody else to tell at launch
      console.warn('outbox failed to open:', error?.message ?? error);
    });

    const poller = createPoller({
      isOnline: () => !isOffline(),
      isVisible: () => typeof document === 'undefined' || !document.hidden,
      tick: async () => {
        stats.ticks += 1;
        stats.lastTickAt = new Date().toISOString();
        const rowStore = await getOfflineRowStore();
        const outbox = await getOutbox();
        try {
          stats.lastFlush = await flushOutbox({
            outbox,
            send: replayOutboxItem,
            hasSession: () => hasSessionRef.current(),
            onItem: ({ type, item, error }) => {
              // eslint-disable-next-line no-console -- worth seeing while this is new
              console.log(`outbox ${type}: ${item.view} ${item.uuid}${error ? ` — ${error}` : ''}`);
            },
          });
        } catch (error) {
          // The flush failing must not stop the read sync behind it.
          stats.lastError = error?.message ?? String(error);
          // eslint-disable-next-line no-console
          console.warn('outbox flush failed:', stats.lastError);
        }
        const queuedBeforeSync = await queuedUuids(outbox);
        const { changed, synced } = await pollOnce({
          rowStore,
          // A FULL sync, not just the flagged views: the watermark is
          // shared, so a subset advances nothing and the next tick re-detects
          // the same views forever (see offline/poll.js). The probe decides
          // *whether* to sync, never *what*.
          sync: () => prepareSnapshot({ rowStore, skipIfBusy: true }),
          onError: (error) => {
            stats.lastError = error?.message ?? String(error);
            // eslint-disable-next-line no-console -- a detached tick has nobody else to tell
            console.warn('background sync tick failed:', stats.lastError);
          },
        });
        if (synced) {
          stats.tidied += await tidyProvisional({ rowStore, outbox, queuedBeforeSync });
          try {
            await reportDuplicatesAfterSync(rowStore);
          } catch (error) {
            // eslint-disable-next-line no-console
            console.warn('duplicate check after sync failed:', error?.message ?? error);
          }
          emitSyncEvent('synced');
          stats.applied += 1;
          stats.lastChanged = changed;
          // eslint-disable-next-line no-console -- worth seeing while this is new
          console.log(`background sync updated: ${changed.join(', ')}`);
          try {
            onApplied?.(changed);
          } catch (error) {
            // A listener's failure is not the sync's problem, and must not
            // stop the next tick.
            // eslint-disable-next-line no-console
            console.warn('sync listener failed:', error?.message ?? error);
          }
        }
      },
    });

    poller.start();
    stats.started = true;
    exposeOfflineDbTools({ pollState: () => ({ ...stats, running: poller.isRunning }) });

    return () => {
      poller.stop();
      stats.started = false;
    };
  }, [native, onApplied]);
}
