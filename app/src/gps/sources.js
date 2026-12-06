/**
 * The GNSS sources this build can offer, and which one to start on.
 *
 * Browser: only the gnss-server WebSocket (no Web Bluetooth in WebKit, no raw
 * sockets anywhere). Native app: WebSocket, direct Bluetooth LE, and direct TCP
 * — the last needs the app-local TcpClient plugin, which exists for iOS; the
 * Android build will bring its counterpart.
 */
import { isNativeApp, nativePlatform } from 'helpers/platform';
import { useStore } from '@/stores/store';
import { createWsSource } from './wsSource';
import { createBleSource } from './bleSource';
import { createTcpSource } from './tcpSource';

const debug = (line) => console.debug('[gps]', line);

/**
 * @param {{ native?: boolean, platform?: string|null, getTcpTarget?: () => object }} [opts]  injectable for tests
 * @returns {import('./gpsStore').GpsSource[]}
 */
export function availableSources({
  native = isNativeApp(),
  platform = nativePlatform(),
  getTcpTarget = () => useStore.getState().gpsTcpTarget,
} = {}) {
  const ws = createWsSource();
  if (!native) return [ws];
  const tcp = createTcpSource({ getTarget: getTcpTarget, log: debug });
  // Only iOS has the native TcpClient plugin so far.
  if (platform !== 'ios') tcp.available = false;
  return [ws, createBleSource({ log: debug }), tcp];
}

/**
 * The pre-selected source: the server when configured, else the first usable
 * local receiver (an unconfigured server stream is a dead default), else
 * whatever is left.
 */
export function defaultSourceId(sources) {
  const usable = sources.filter((s) => s.available !== false);
  return (
    usable.find((s) => s.id === 'ws' && s.configured)
    ?? usable.find((s) => s.id !== 'ws')
    ?? usable[0]
    ?? sources[0]
  )?.id ?? null;
}

let cached = null;
/** App-wide instances (sources hold connection state, so there must be one of each). */
export function getSources() {
  if (!cached) cached = availableSources();
  return cached;
}
