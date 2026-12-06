/**
 * The offline write queue, live (Phase I.2, WP6): what is waiting, what
 * failed, and when the mirror last synced. Native only — the browser app
 * writes straight to the server and has no queue.
 *
 * Re-reads on sync events (offline/syncEvents.js: the outbox changed, or a
 * sync finished) instead of polling.
 */
import { useCallback, useEffect, useState } from 'react';
import { isNativeApp } from 'helpers/platform';
import { getOfflineRowStore, getOutbox } from '@/offline/offlineStore';
import { getLastSyncedAt } from '@/offline/snapshot';
import { describeQueue, queueCounts } from '@/offline/queueView';
import { onSyncEvent } from '@/offline/syncEvents';

const EMPTY = { items: [], counts: { total: 0, failed: 0, blocked: 0 }, lastSyncedAt: null };

export function useSyncStatus() {
  const native = isNativeApp();
  const [state, setState] = useState(EMPTY);

  const refresh = useCallback(async () => {
    if (!native) return;
    try {
      const [outbox, rowStore] = await Promise.all([getOutbox(), getOfflineRowStore()]);
      const items = await describeQueue(await outbox.list(), rowStore);
      const lastSyncedAt = await getLastSyncedAt(rowStore);
      setState({ items, counts: queueCounts(items), lastSyncedAt });
    } catch {
      // No database yet: nothing queued, nothing synced.
    }
  }, [native]);

  useEffect(() => {
    refresh();
    return onSyncEvent(() => { refresh(); });
  }, [refresh]);

  return { native, ...state, refresh };
}
