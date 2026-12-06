/**
 * Live offline status for UI chrome (the top bar chip) — native-only.
 * Subscribes to `offline/connectivity.js` rather than polling, and reads
 * the on-device cache's "data as of …" timestamp once offline (no need to
 * read it while online, since the UI only shows the chip while offline).
 *
 * `networkBack`: an offline-resumed session (no sign-in, so no token) whose
 * network has returned — the cue to offer signing in again.
 */
import { useEffect, useState } from 'react';
import { isNativeApp } from 'helpers/platform';
import { isOffline, isNetworkBack, subscribeConnectivity } from '@/offline/connectivity';
import { getOfflineRowStore } from '@/offline/offlineStore';
import { getLastSyncedAt } from '@/offline/snapshot';

export function useOfflineStatus() {
  const native = isNativeApp();
  const [offline, setOffline] = useState(() => (native ? isOffline() : false));
  const [networkBack, setNetworkBack] = useState(() => (native ? isNetworkBack() : false));
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  useEffect(() => {
    if (!native) return undefined;
    const sync = () => {
      setOffline(isOffline());
      setNetworkBack(isNetworkBack());
    };
    sync(); // the state may have changed between the first render and this effect
    return subscribeConnectivity(sync);
  }, [native]);

  useEffect(() => {
    if (!native || !offline) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const rowStore = await getOfflineRowStore();
        const at = await getLastSyncedAt(rowStore);
        if (!cancelled) setLastSyncedAt(at);
      } catch {
        // No cached store yet (never prepared) — chip shows with no timestamp.
      }
    })();
    return () => { cancelled = true; };
  }, [native, offline]);

  return { native, offline, networkBack, lastSyncedAt };
}
