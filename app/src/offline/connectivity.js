/**
 * Online/offline state for the native app (Phase I.1 Step 5).
 *
 * Why not just `@capacitor/network`'s own status: a receiver hotspot (or a
 * flaky field Wi-Fi) routinely reports "connected" with no actual route to
 * the server — the lesson already learned the hard way for GPS/BLE/TCP
 * (see `gps/tcpSource.js`). So "connected" from the OS only triggers a
 * reachability probe (`GET <api>/`, short timeout); only a real HTTP
 * response flips this module to online. `query.jsx` also reports failures/
 * successes from the requests it actually makes, so a single dead request
 * doesn't have to wait for the next scheduled probe to be believed.
 *
 * Browser-only builds (not the native shell) never go offline from here —
 * `isNativeApp()` gates every state-changing entry point, so on the web app
 * `isOffline()` is always `false` and callers behave exactly as before.
 */
import { Network } from '@capacitor/network';
import { isNativeApp } from 'helpers/platform';
import { useStore } from '@/stores/store';

const PROBE_TIMEOUT_MS = 5000;
const REPROBE_INTERVAL_MS = 30000;

let offline = false;
let pinned = false; // an offline-booted session has no Keycloak token, so it stays offline until reloaded
let reprobeTimer = null;
let reprobeScheduled = false;
let removeNetworkListener = null;
let initialised = false;
let activeConfig = null; // set by initConnectivity; reused by reportRequestFailure/Success
const listeners = new Set();

// Listeners hear every change of the underlying network state, passed the effective state.
function setOffline(next) {
  if (next === offline) return;
  offline = next;
  for (const fn of listeners) fn(isOffline());
}

/** Effective state — `false` (online) until proven otherwise, and always `false` outside the native app. */
export function isOffline() {
  return offline || pinned;
}

/**
 * Hold the app offline until it is reloaded, whatever the network does. Used
 * by an offline cold start: that session never signed in, so a live request
 * would go out without a token.
 */
export function pinOffline() {
  pinned = true;
  offline = true;
  for (const fn of listeners) fn(true);
}

/** A pinned session whose network has returned — the cue to offer "sign in again". */
export function isNetworkBack() {
  return pinned && !offline;
}

/** @param {(offline: boolean) => void} fn @returns {() => void} unsubscribe */
export function subscribeConnectivity(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * `GET <api>/` with a short timeout — any real HTTP response proves reachability.
 * `no-cors`: from `capacitor://localhost` this is cross-origin, and a CORS-mode
 * fetch rejects when the API sends no CORS headers for that origin — reading
 * "server down" off a server that answered. `no-store`: never a cached reply.
 */
export async function probeServer(apiEndpoint, { fetchImpl = fetch, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetchImpl(apiEndpoint, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function defaultConfig() {
  return {
    probe: probeServer,
    getApiEndpoint: () => useStore.getState().env.apiEndpoint,
    scheduleReprobe: (fn, ms) => setTimeout(fn, ms),
    cancelReprobe: (id) => clearTimeout(id),
  };
}

/** Cancel any pending reprobe timer and check reachability right now. */
async function probeNow({ probe, getApiEndpoint, scheduleReprobe, cancelReprobe }) {
  if (reprobeTimer !== null) { cancelReprobe(reprobeTimer); reprobeTimer = null; }
  reprobeScheduled = true;
  const reachable = await probe(getApiEndpoint());
  setOffline(!reachable);
  if (reachable) {
    reprobeScheduled = false;
  } else {
    reprobeTimer = scheduleReprobe(() => probeNow({ probe, getApiEndpoint, scheduleReprobe, cancelReprobe }), REPROBE_INTERVAL_MS);
  }
}

/**
 * Start the periodic reachability probe if one isn't already running — used
 * where going offline should *start* polling, but shouldn't interrupt a poll
 * already in flight. A reconnect signal is stronger evidence and uses
 * `probeNow` directly instead (see `initConnectivity`).
 */
function ensureReprobeScheduled(config) {
  if (reprobeScheduled) return;
  probeNow(config);
}

/**
 * Wire up `@capacitor/network` events + the reachability probe. Native-only
 * (a no-op, returning a no-op teardown, otherwise) and idempotent — safe to
 * call once at app start. `reportRequestFailure`/`reportRequestSuccess`
 * reuse this same probe/scheduler config rather than each hardcoding their
 * own, so a test (or a future alternate transport) only has to inject once.
 * @returns {() => void} teardown
 */
export function initConnectivity({
  networkPlugin = Network,
  probe = probeServer,
  getApiEndpoint = () => useStore.getState().env.apiEndpoint,
  scheduleReprobe = (fn, ms) => setTimeout(fn, ms),
  cancelReprobe = (id) => clearTimeout(id),
  isNative = isNativeApp,
} = {}) {
  if (!isNative()) return () => {};
  if (initialised) return () => {}; // already initialised — set synchronously, not inside the addListener promise
  initialised = true;

  activeConfig = { probe, getApiEndpoint, scheduleReprobe, cancelReprobe };

  networkPlugin.addListener('networkStatusChange', (status) => {
    if (!status.connected) {
      setOffline(true);
      ensureReprobeScheduled(activeConfig); // keep polling so we notice when it comes back
    } else {
      probeNow(activeConfig); // OS says connected — verify right now, pre-empting any pending wait
    }
  }).then((handle) => { removeNetworkListener = () => handle.remove(); });

  probeNow(activeConfig); // initial check at startup

  return () => {
    if (removeNetworkListener) { removeNetworkListener(); removeNetworkListener = null; }
    cancelReprobe(reprobeTimer);
    reprobeTimer = null;
    reprobeScheduled = false;
    activeConfig = null;
    initialised = false;
  };
}

/** Call from `query.jsx` when a live GET unexpectedly fails — flips to offline immediately rather than waiting for the next scheduled probe. */
export function reportRequestFailure(isNative = isNativeApp) {
  if (!isNative()) return;
  setOffline(true);
  ensureReprobeScheduled(activeConfig || defaultConfig());
}

/** Call from `query.jsx` when a live request unexpectedly succeeds while marked offline. */
export function reportRequestSuccess(isNative = isNativeApp) {
  if (!isNative()) return;
  setOffline(false);
}

/**
 * A `subscribeConnectivity` listener that refreshes the Keycloak token the
 * moment the network returns. After an outage the access token has usually
 * expired (offline refreshes fail), and the app's own refresh timer only
 * ticks once a minute — until then the first requests would get a 401.
 * A refresh rejected with HTTP 400 (SSO session expired) makes keycloak-js
 * redirect to login itself, which is the right outcome after a long absence.
 */
export function createReconnectRefresh(keycloak) {
  return (offline) => {
    if (offline || !keycloak.authenticated) return;
    keycloak.updateToken(70).catch((error) => {
      console.error('Failed to refresh token after reconnecting', error);
    });
  };
}

/** Test-only: reset all module state between test cases. */
export function resetConnectivityForTests() {
  offline = false;
  pinned = false;
  reprobeScheduled = false;
  reprobeTimer = null;
  removeNetworkListener = null;
  initialised = false;
  activeConfig = null;
  listeners.clear();
}
