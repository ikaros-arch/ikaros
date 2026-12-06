/**
 * App start-up for the native shell: is the server reachable, and if not, is
 * there something to resume from? Impure glue around `helpers/bootMode.js`
 * (the rule itself); every collaborator is injectable so the glue is tested
 * without a device.
 */
import { Network } from '@capacitor/network';
import { isNativeApp } from 'helpers/platform';
import { decideBoot } from 'helpers/bootMode';
import { useStore } from '@/stores/store';
import { probeServer } from './connectivity';
import { loadLastSession } from './lastSession';
import { getOfflineRowStore } from './offlineStore';
import { getLastSyncedAt } from './snapshot';

/**
 * The OS saying "no network" is believed outright (no probe to wait on);
 * "connected" is not — a hotspot with no route still says so — so it is
 * checked with a real request.
 */
export async function checkReachable({ networkPlugin = Network, probe = probeServer, apiEndpoint }) {
  try {
    const status = await networkPlugin.getStatus();
    if (!status.connected) return false;
  } catch {
    // The plugin failing says nothing about the network; the probe decides.
  }
  return probe(apiEndpoint);
}

async function hasOfflineSnapshot() {
  try {
    return (await getLastSyncedAt(await getOfflineRowStore())) !== null;
  } catch {
    return false;
  }
}

/** @returns {Promise<{ mode: 'online'|'offline-session'|'offline-unavailable', session: object|null }>} */
export async function resolveBoot({
  native = isNativeApp(),
  storage = globalThis.localStorage,
  apiEndpoint = useStore.getState().env.apiEndpoint,
  reachable = checkReachable,
  hasSnapshot = hasOfflineSnapshot,
} = {}) {
  if (!native) return { mode: 'online', session: null };
  if (await reachable({ apiEndpoint })) return { mode: 'online', session: null };
  const session = loadLastSession(storage);
  const mode = decideBoot({ native, reachable: false, hasSnapshot: await hasSnapshot(), session });
  return { mode, session };
}

/**
 * Resolve once the persisted store has loaded from IndexedDB. An offline
 * resume must wait: hydration restores saved values (including `editMode`)
 * over whatever was set before it finished, which would undo the read-only
 * lock. Gives up after `timeoutMs` rather than hanging if storage misbehaves.
 */
export function whenStoreHydrated(store = useStore, { timeoutMs = 3000 } = {}) {
  const { persist } = store;
  if (!persist || persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    let unsubscribe;
    function done() {
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    }
    unsubscribe = persist.onFinishHydration(done);
    if (persist.hasHydrated()) done(); // finished between the check above and subscribing
  });
}
