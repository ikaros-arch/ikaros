/**
 * What the sync queue lets the user do (Phase I.2, WP6): sync now, retry a
 * record the server refused, discard one. Native only.
 */
import { useCallback, useEffect, useState } from 'react';
import { useKeycloak } from '@react-keycloak/web';
import { getOfflineRowStore, getOutbox } from '@/offline/offlineStore';
import { runSyncCycle } from '@/offline/syncCycle';
import { discardPending } from '@/offline/offlineWrites';
import { isOffline, subscribeConnectivity } from '@/offline/connectivity';
import { replayOutboxItem } from 'services/query';
import { Filesystem } from '@capacitor/filesystem';
import { removeUploadFile } from '@/offline/uploadQueue';

export function useSyncActions() {
  const { keycloak } = useKeycloak();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [offline, setOffline] = useState(() => isOffline());
  useEffect(() => subscribeConnectivity((o) => setOffline(o)), []);

  // A real sign-in: the offline stand-in has no token (offline/offlineKeycloak.js).
  const hasSession = useCallback(() => Boolean(keycloak?.token) && !keycloak?.offlineSession, [keycloak]);

  const syncNow = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      await runSyncCycle({
        rowStore: await getOfflineRowStore(),
        outbox: await getOutbox(),
        send: replayOutboxItem,
        hasSession,
      });
    } catch (e) {
      setError(e);
    } finally {
      setRunning(false);
    }
  }, [hasSession]);

  /** Back in the queue — after the user fixed the record — and, if online, sent. */
  const retry = useCallback(async (item) => {
    const outbox = await getOutbox();
    await outbox.requeue(item.id);
    if (!isOffline()) await syncNow();
  }, [syncNow]);

  /** Out of the queue and the mirror. Throws PendingDependentsError if others belong to it. */
  const discard = useCallback(async (item) => {
    await discardPending({
      uuid: item.uuid,
      rowStore: await getOfflineRowStore(),
      outbox: await getOutbox(),
      removeUploadFile: (payload) => removeUploadFile(payload, { fs: Filesystem }),
    });
  }, []);

  /** The kept sign-in expired or was revoked: the login page, then back here with the queue intact. */
  const signIn = useCallback(() => keycloak?.login(), [keycloak]);

  return {
    syncNow, retry, discard, signIn, running, error, offline, canSync: !offline && hasSession(),
  };
}
