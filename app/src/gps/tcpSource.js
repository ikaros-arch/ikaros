/**
 * GpsSource: a receiver in TCP-server mode on the local network — Emlid Reach
 * (Emlid Flow → Position streaming → TCP, the receiver's hotspot or the site
 * Wi-Fi), or any device that speaks NMEA lines over a socket. **The direct
 * (no-server) path for Emlid on iPad**, since Emlid's Bluetooth NMEA is
 * unreachable from iOS without MFi.
 *
 * Native app only: browsers have no raw sockets. The transport is the
 * app-local `TcpClient` plugin (ios/App/App/TcpClientPlugin.swift; an Android
 * counterpart comes with the Android build), bound in ./tcpClient.js.
 * Bytes arrive as `data` events and go through the same NMEA pipeline as BLE,
 * so a TCP fix is the same Fix a server fix is.
 *
 * Reconnects while wanted (receiver rebooted, Wi-Fi dropped), like wsSource.
 */
import { base64ToBytes, createChannelReader, createNmeaPipeline, DEFAULT_OUTPUT_CRS } from './nmeaPipeline';
// Static, not lazy: in hosted mode a dynamic import() is a fetch from the dev/prod
// server, and on a receiver's hotspot the iPad has no route to it — connect() would
// hang before reaching the plugin (seen on the RS3 hotspot, 2026-09-29).
import { TcpClient, isTcpClientAvailable } from './tcpClient';

/** Emlid Flow's default port for TCP position streaming. */
export const DEFAULT_TCP_PORT = 9001;

/** Connected but nothing received for this long → say so in the log. */
export const STALL_MS = 10_000;
/** After this many consecutive silent ticks, drop the socket and reconnect. */
export const STALL_RECONNECT_AFTER = 3;

/** Reject if `promise` has not settled within `ms`. Timer functions injectable for tests. */
export function withTimeout(promise, ms, message, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeoutImpl(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { clearTimeoutImpl(timer); resolve(value); },
      (error) => { clearTimeoutImpl(timer); reject(error); }
    );
  });
}

/** Validate what the Settings card collects. Pure. */
export function normaliseTcpTarget({ host, port } = {}) {
  const h = (host ?? '').trim();
  const p = Number.parseInt(port, 10);
  if (!h) return { error: 'Enter the receiver\'s IP address or hostname.' };
  if (!Number.isInteger(p) || p < 1 || p > 65535) return { error: 'Port must be 1–65535.' };
  return { host: h, port: p };
}

/**
 * @param {{
 *   getTarget: () => { host?: string, port?: number|string },
 *   client?: {
 *     connect(opts: {host: string, port: number, timeoutSeconds?: number}): Promise<{id: string}>,
 *     disconnect(opts: {id: string}): Promise<void>,
 *     addListener(event: 'data'|'closed', cb: (e: object) => void): Promise<{remove(): Promise<void>}>|{remove(): void},
 *   },
 *   loadClient?: () => Promise<object>,
 *   outputCrs?: string,
 *   reconnectMs?: number,
 *   setTimeoutImpl?: typeof setTimeout,
 *   clearTimeoutImpl?: typeof clearTimeout,
 *   log?: (line: string) => void,
 * }} deps
 * @returns {import('./gpsStore').GpsSource & { target: () => {host: string, port: number}|null }}
 */
export function createTcpSource({
  getTarget,
  client,
  loadClient = () => {
    if (!isTcpClientAvailable()) {
      throw new Error('The TcpClient plugin is not registered in this app build — rebuild the app in Xcode.');
    }
    return TcpClient;
  },
  outputCrs = DEFAULT_OUTPUT_CRS,
  reconnectMs = 3000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  log: externalLog = () => {},
} = {}) {
  let plugin = client ?? null;
  let sink = null;
  let wanted = false;
  let connectionId = null;
  let target = null;
  let listeners = [];
  let reconnectTimer = null;
  let stallTimer = null;
  let stalls = 0;
  let received = { chunks: 0, bytes: 0 };

  const log = (line) => {
    externalLog(line);
    sink?.onLog?.(line);
  };
  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeoutImpl(reconnectTimer);
      reconnectTimer = null;
    }
  };
  const clearStall = () => {
    if (stallTimer) {
      clearTimeoutImpl(stallTimer);
      stallTimer = null;
    }
  };
  // Re-armed on every chunk; fires only if the stream goes quiet while "connected".
  // A socket that stays open but silent is useless (iOS local-network filter
  // engaging mid-stream, a path that went stale, a receiver that stopped
  // sending) — after a few ticks, drop it and start over.
  const armStall = () => {
    clearStall();
    stallTimer = setTimeoutImpl(() => {
      stallTimer = null;
      if (!connectionId) return;
      stalls += 1;
      log(`TCP: no data for ${(STALL_MS * stalls) / 1000} s (socket still open; ${received.chunks} chunks / ${received.bytes} B so far)`);
      if (stalls >= STALL_RECONNECT_AFTER) {
        log('TCP: reconnecting after a silent socket');
        recycle().catch((error) => sink?.onError(error));
        return;
      }
      armStall();
    }, STALL_MS);
  };

  /** Close the current socket (if any) and open a new one, keeping `wanted`. */
  async function recycle() {
    const id = connectionId;
    connectionId = null;
    await removeListeners();
    if (id && plugin) await plugin.disconnect({ id }).catch(() => {});
    if (wanted) await open();
  }
  const scheduleReconnect = () => {
    if (wanted && !reconnectTimer) {
      reconnectTimer = setTimeoutImpl(() => {
        reconnectTimer = null;
        open().catch((error) => sink?.onError(error));
      }, reconnectMs);
    }
  };

  function getPlugin() {
    if (!plugin) plugin = loadClient();
    return plugin;
  }

  async function removeListeners() {
    const current = listeners;
    listeners = [];
    for (const l of current) await Promise.resolve(l).then((h) => h?.remove?.()).catch(() => {});
  }

  async function open() {
    const t = normaliseTcpTarget(getTarget());
    if (t.error) throw new Error(t.error);
    target = t;
    sink?.onStatus('connecting');
    log(`TCP: connecting to ${t.host}:${t.port}`);
    const p = getPlugin();

    const antennaId = `${t.host}:${t.port}`;
    const pipeline = createNmeaPipeline({
      antennaId,
      outputCrs,
      // A real TCP peer: gnss-core's Fix.conn convention is ip + port.
      transport: { remoteIp: t.host, remotePort: t.port },
      onOverflow: (n) => log(`TCP: dropped ${n} bytes without a newline`),
    });
    const sinkProxy = {
      onRaw: (e) => sink?.onRaw?.(e),
      onFix: (f) => sink?.onFix(f),
      onError: (e) => sink?.onError(e),
    };
    const read = createChannelReader({ pipeline, channel: 'tcp', deviceName: t.host, sink: sinkProxy, log, prefix: 'TCP ' });

    // Listeners first, so nothing that arrives right after connect is lost.
    let myId = null;
    received = { chunks: 0, bytes: 0 };
    listeners.push(
      p.addListener('data', (e) => {
        if (e?.id !== myId || !e.base64) return;
        const bytes = base64ToBytes(e.base64);
        received.chunks += 1;
        received.bytes += bytes.length;
        stalls = 0;
        armStall();
        read(bytes);
      }),
      p.addListener('path', (e) => {
        if (e?.id !== myId) return;
        log(`TCP: network path ${e.viable ? 'viable again' : 'NOT viable — Wi-Fi route to the receiver lost?'}`);
      }),
      p.addListener('closed', (e) => {
        if (e?.id !== myId) return;
        clearStall();
        log(`TCP: connection closed${e.reason ? ` (${e.reason})` : ''} after ${received.chunks} chunks / ${received.bytes} B`);
        connectionId = null;
        sink?.onStatus('disconnected');
        scheduleReconnect();
      })
    );

    try {
      // The native call has its own timeout; this one guarantees the UI can
      // never sit at "connecting" if the bridge swallows the result.
      const { id } = await withTimeout(
        p.connect({ host: t.host, port: t.port, timeoutSeconds: 10 }),
        15_000,
        `No reply from the TCP plugin connecting to ${antennaId}.`,
        setTimeoutImpl,
        clearTimeoutImpl
      );
      myId = id;
      connectionId = id;
      stalls = 0;
      log(`TCP: connected (${id})`);
      armStall();
    } catch (error) {
      await removeListeners();
      scheduleReconnect();
      throw error instanceof Error ? error : new Error(String(error));
    }
    sink?.onStatus('connected');
  }

  return {
    id: 'tcp',
    label: 'TCP receiver',
    target: () => target,

    async connect(nextSink) {
      sink = nextSink;
      wanted = true;
      clearReconnect();
      await open();
    },

    async disconnect() {
      wanted = false;
      clearReconnect();
      clearStall();
      const id = connectionId;
      connectionId = null;
      sink = null;
      await removeListeners();
      if (id && plugin) await plugin.disconnect({ id }).catch(() => {});
    },
  };
}
