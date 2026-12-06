/**
 * The WebSocket source is the pre-existing transport lifted out of the hook,
 * so these pin the behaviours it had: ws→wss upgrade on https, snapshot/fix
 * routing, reconnect only while wanted.
 */
import { describe, it, expect, vi } from 'vitest';
import { createWsSource } from '../../src/gps/wsSource';

/** Minimal WebSocket stand-in the test drives by hand. */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = FakeSocket.CONNECTING;
    this.sent = [];
    FakeSocket.instances.push(this);
  }
  open() { this.readyState = FakeSocket.OPEN; this.onopen?.(); }
  message(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  send(s) { this.sent.push(s); }
  close() { this.readyState = FakeSocket.CLOSED; this.onclose?.(); }
}

const sink = () => ({ onStatus: vi.fn(), onFix: vi.fn(), onSnapshot: vi.fn(), onError: vi.fn(), onLog: vi.fn(), onRaw: vi.fn() });

const make = (over = {}) => {
  FakeSocket.instances = [];
  const timers = [];
  const src = createWsSource({
    url: 'ws://gnss.local:9200/ws',
    WebSocketImpl: FakeSocket,
    pageProtocol: () => 'http:',
    setTimeoutImpl: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeoutImpl: (id) => { timers[id - 1] = null; },
    ...over,
  });
  return { src, timers, socket: () => FakeSocket.instances.at(-1) };
};

describe('createWsSource', () => {
  it('reports configured only when a URL exists', () => {
    expect(createWsSource({ url: 'ws://x', WebSocketImpl: FakeSocket }).configured).toBe(true);
    expect(createWsSource({ url: undefined, WebSocketImpl: FakeSocket }).configured).toBe(false);
  });

  it('errors instead of connecting when no URL is set', () => {
    const s = sink();
    createWsSource({ url: undefined, WebSocketImpl: FakeSocket }).connect(s);
    expect(s.onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/VITE_GPS_WS_URL/) }));
  });

  it('upgrades ws:// to wss:// on an https page', () => {
    const { src, socket } = make({ pageProtocol: () => 'https:' });
    src.connect(sink());
    expect(socket().url).toBe('wss://gnss.local:9200/ws');
  });

  it('routes snapshot and fix messages, ignoring anything else', () => {
    const { src, socket } = make();
    const s = sink();
    src.connect(s);
    expect(s.onStatus).toHaveBeenCalledWith('connecting');
    socket().open();
    expect(s.onStatus).toHaveBeenCalledWith('connected');
    socket().message({ type: 'snapshot', fixes: [{ antennaId: 'A' }] });
    socket().message({ type: 'fix', fix: { antennaId: 'B' } });
    socket().onmessage({ data: 'not json' });
    expect(s.onSnapshot).toHaveBeenCalledWith([{ antennaId: 'A' }]);
    expect(s.onFix).toHaveBeenCalledWith({ antennaId: 'B' });
  });

  it('reconnects after an unexpected close, but not after our own disconnect', () => {
    const { src, timers, socket } = make();
    src.connect(sink());
    socket().open();
    socket().close(); // dropped by the server
    expect(timers.filter(Boolean)).toHaveLength(1);
    expect(timers[0].ms).toBe(3000);

    timers[0].fn(); // reconnect fires
    socket().open();
    src.disconnect();
    expect(timers.filter(Boolean)).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('sends subscribe/unsubscribe only over an open socket', () => {
    const { src, socket } = make();
    src.connect(sink());
    src.subscribe(['A']); // still CONNECTING → dropped
    socket().open();
    src.subscribe(['A']);
    src.unsubscribe();
    expect(socket().sent.map(JSON.parse)).toEqual([{ type: 'subscribe', ids: ['A'] }, { type: 'unsubscribe' }]);
  });

  it('mirrors every message into the raw viewer, truncating long ones', () => {
    const { src, socket } = make();
    const s = sink();
    src.connect(s);
    socket().open();
    socket().message({ type: 'fix', fix: { antennaId: 'A' } });
    expect(s.onRaw).toHaveBeenCalledWith({ channel: 'ws', text: JSON.stringify({ type: 'fix', fix: { antennaId: 'A' } }) });
    socket().onmessage({ data: 'x'.repeat(1000) });
    expect(s.onRaw.mock.calls.at(-1)[0].text).toHaveLength(401);
    expect(s.onLog).toHaveBeenCalledWith('WS: connecting to ws://gnss.local:9200/ws');
  });
});
