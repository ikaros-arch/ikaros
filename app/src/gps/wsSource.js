/**
 * GpsSource: the gnss-server WebSocket stream — the existing transport, lifted
 * out of useGpsStream unchanged in behaviour (auto ws→wss upgrade on https
 * pages, 3 s reconnect while wanted).
 *
 * Server protocol:
 *   { "type": "snapshot", "fixes": [Fix, ...] }   — full state on connect
 *   { "type": "fix",      "fix":   Fix          } — per-antenna update
 *
 * Collaborators are injectable so it can be tested with a fake socket class.
 */

/**
 * @param {{
 *   url?: string,
 *   WebSocketImpl?: typeof WebSocket,
 *   pageProtocol?: () => string,
 *   reconnectMs?: number,
 *   setTimeoutImpl?: typeof setTimeout,
 *   clearTimeoutImpl?: typeof clearTimeout,
 * }} [deps]
 * @returns {import('./gpsStore').GpsSource & { send(msg: object): void, subscribe(ids: string[]): void, unsubscribe(): void }}
 */
export function createWsSource({
  url = import.meta.env.VITE_GPS_WS_URL,
  WebSocketImpl = typeof WebSocket === 'undefined' ? undefined : WebSocket,
  pageProtocol = () => (typeof window === 'undefined' ? 'http:' : window.location.protocol),
  reconnectMs = 3000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  let socket = null;
  let sink = null;
  let wanted = false;
  let reconnectTimer = null;

  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeoutImpl(reconnectTimer);
      reconnectTimer = null;
    }
  };
  const scheduleReconnect = () => {
    if (wanted) reconnectTimer = setTimeoutImpl(open, reconnectMs);
  };

  function resolveUrl() {
    if (!url) return null;
    // A wss:// page cannot open ws:// — the browser blocks mixed content.
    return pageProtocol() === 'https:' && url.startsWith('ws://') ? `wss://${url.slice(5)}` : url;
  }

  function open() {
    const target = resolveUrl();
    if (!target) {
      sink?.onError(new Error('VITE_GPS_WS_URL is not set.'));
      return;
    }
    if (!WebSocketImpl) {
      sink?.onError(new Error('WebSocket is not available here.'));
      return;
    }
    if (socket && (socket.readyState === WebSocketImpl.OPEN || socket.readyState === WebSocketImpl.CONNECTING)) return;

    sink?.onStatus('connecting');
    sink?.onLog?.(`WS: connecting to ${target}`);
    let ws;
    try {
      ws = new WebSocketImpl(target);
    } catch (error) {
      sink?.onError(error);
      scheduleReconnect();
      return;
    }
    socket = ws;

    ws.onopen = () => sink?.onStatus('connected');
    ws.onmessage = (event) => {
      const data = typeof event.data === 'string' ? event.data : '';
      // Fixes are ~600 chars of JSON; keep the viewer readable.
      sink?.onRaw?.({ channel: 'ws', text: data.length > 400 ? `${data.slice(0, 400)}…` : data });
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return; // not ours
      }
      if (msg.type === 'snapshot') sink?.onSnapshot(msg.fixes);
      else if (msg.type === 'fix') sink?.onFix(msg.fix);
    };
    ws.onclose = () => {
      socket = null;
      sink?.onLog?.('WS: closed');
      sink?.onStatus('disconnected');
      scheduleReconnect();
    };
    ws.onerror = () => {
      sink?.onError(new Error('WebSocket error.'));
      try { ws.close(); } catch { /* already closed */ }
    };
  }

  function send(msg) {
    if (socket && socket.readyState === WebSocketImpl?.OPEN) socket.send(JSON.stringify(msg));
  }

  return {
    id: 'ws',
    label: 'GNSS server',
    /** True when the deployment has a server URL to connect to. */
    configured: Boolean(url),
    connect(nextSink) {
      sink = nextSink;
      wanted = true;
      clearReconnect();
      open();
    },
    disconnect() {
      wanted = false;
      clearReconnect();
      if (socket) {
        socket.onclose = null; // don't schedule a reconnect for our own close
        try { socket.close(); } catch { /* noop */ }
        socket = null;
      }
      sink = null;
    },
    send,
    subscribe: (ids) => send({ type: 'subscribe', ids }),
    unsubscribe: () => send({ type: 'unsubscribe' }),
  };
}
