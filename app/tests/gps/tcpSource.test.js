/**
 * The TCP source is the direct path for Emlid on iPad. Driven by a fake of
 * the app-local TcpClient plugin (connect/disconnect + data/closed events),
 * with real NMEA through the real gnss-core pipeline.
 */
import { describe, it, expect, vi } from 'vitest';
import { createTcpSource, normaliseTcpTarget, DEFAULT_TCP_PORT, STALL_MS, STALL_RECONNECT_AFTER } from '../../src/gps/tcpSource';

const GGA = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47';
const b64 = (s) => btoa(s);

/** A TcpClient double: records calls, lets the test emit data/closed events. */
const fakeClient = ({ failConnect } = {}) => {
  let nextId = 1;
  const handlers = { data: [], closed: [], path: [] };
  const client = {
    connect: vi.fn(async ({ host, port }) => {
      if (failConnect) throw new Error(`Timed out connecting to ${host}:${port}`);
      return { id: `c${nextId++}` };
    }),
    disconnect: vi.fn(async () => {}),
    addListener: vi.fn((event, cb) => {
      handlers[event].push(cb);
      return { remove: vi.fn(async () => { handlers[event] = handlers[event].filter((h) => h !== cb); }) };
    }),
    emit: (event, payload) => handlers[event].forEach((h) => h(payload)),
    listenerCount: (event) => handlers[event].length,
  };
  return client;
};

const sink = () => ({ onStatus: vi.fn(), onFix: vi.fn(), onSnapshot: vi.fn(), onError: vi.fn(), onLog: vi.fn(), onRaw: vi.fn() });

const make = (clientOpts = {}, target = { host: '192.168.42.1', port: 9001 }) => {
  const client = fakeClient(clientOpts);
  const timers = [];
  const src = createTcpSource({
    getTarget: () => target,
    client,
    setTimeoutImpl: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeoutImpl: (id) => { timers[id - 1] = null; },
  });
  return { client, src, timers };
};

describe('normaliseTcpTarget', () => {
  it('accepts a host and a port in range, trimming and coercing', () => {
    expect(normaliseTcpTarget({ host: ' reach.local ', port: '9001' })).toEqual({ host: 'reach.local', port: 9001 });
    expect(DEFAULT_TCP_PORT).toBe(9001);
  });

  it('rejects a missing host or an out-of-range port with a message for the card', () => {
    expect(normaliseTcpTarget({ host: '', port: 9001 }).error).toMatch(/IP address/);
    expect(normaliseTcpTarget({ host: 'x', port: 0 }).error).toMatch(/1–65535/);
    expect(normaliseTcpTarget({ host: 'x', port: 'abc' }).error).toMatch(/1–65535/);
    expect(normaliseTcpTarget().error).toBeTruthy();
  });
});

describe('createTcpSource', () => {
  it('connects to the stored target, then parses data events into fixes with TCP conn info', async () => {
    const { client, src } = make();
    const s = sink();
    await src.connect(s);

    expect(client.connect).toHaveBeenCalledWith({ host: '192.168.42.1', port: 9001, timeoutSeconds: 10 });
    expect(s.onStatus.mock.calls.map((c) => c[0])).toEqual(['connecting', 'connected']);
    expect(src.target()).toEqual({ host: '192.168.42.1', port: 9001 });

    client.emit('data', { id: 'c1', base64: b64(`${GGA}\r\n`) });
    expect(s.onRaw).toHaveBeenCalledWith({ channel: 'tcp', text: `${GGA}\r\n` });
    expect(s.onFix).toHaveBeenCalledTimes(1);
    const fix = s.onFix.mock.calls[0][0];
    expect(fix.antennaId).toBe('192.168.42.1:9001');
    expect(fix.conn).toMatchObject({ remoteIp: '192.168.42.1', remotePort: 9001 });
  });

  it('reassembles a sentence split across two data events', async () => {
    const { client, src } = make();
    const s = sink();
    await src.connect(s);
    const line = `${GGA}\r\n`;
    client.emit('data', { id: 'c1', base64: b64(line.slice(0, 25)) });
    client.emit('data', { id: 'c1', base64: b64(line.slice(25)) });
    expect(s.onFix).toHaveBeenCalledTimes(1);
  });

  it('ignores events for other connections', async () => {
    const { client, src } = make();
    const s = sink();
    await src.connect(s);
    client.emit('data', { id: 'stale', base64: b64(`${GGA}\r\n`) });
    client.emit('closed', { id: 'stale' });
    expect(s.onFix).not.toHaveBeenCalled();
    expect(s.onStatus).not.toHaveBeenCalledWith('disconnected');
  });

  it('refuses to connect without a valid target, before touching the plugin', async () => {
    const { client, src } = make({}, { host: '', port: 9001 });
    await expect(src.connect(sink())).rejects.toThrow(/IP address/);
    expect(client.connect).not.toHaveBeenCalled();
  });

  // Receiver rebooted or Wi-Fi dropped: come back on our own, as wsSource does.
  it('reports disconnected and schedules a reconnect when the peer closes', async () => {
    const { client, src, timers } = make();
    const s = sink();
    await src.connect(s);
    client.emit('closed', { id: 'c1', reason: 'closed by peer' });
    expect(s.onStatus).toHaveBeenLastCalledWith('disconnected');
    expect(s.onLog).toHaveBeenCalledWith(expect.stringMatching(/closed by peer/));
    const pending = timers.filter(Boolean);
    expect(pending).toHaveLength(1);
    expect(pending[0].ms).toBe(3000);

    pending[0].fn();
    await Promise.resolve();
    expect(client.connect).toHaveBeenCalledTimes(2);
  });

  it('rethrows a failed connect, cleans up its listeners, and still retries while wanted', async () => {
    const { client, src, timers } = make({ failConnect: true });
    await expect(src.connect(sink())).rejects.toThrow(/Timed out/);
    expect(client.listenerCount('data')).toBe(0);
    expect(timers.filter(Boolean)).toHaveLength(1);
  });

  // The guard for exactly the symptom seen on the iPad 2026-09-29: "connecting" forever.
  it('gives up on a plugin call that never settles, so the UI cannot stay at connecting', async () => {
    const client = fakeClient();
    client.connect = vi.fn(() => new Promise(() => {}));
    const timers = [];
    const src = createTcpSource({
      getTarget: () => ({ host: '10.1.1.93', port: 9001 }),
      client,
      setTimeoutImpl: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimeoutImpl: (id) => { timers[id - 1] = null; },
    });
    const attempt = src.connect(sink());
    attempt.catch(() => {}); // asserted below; avoid an unhandled rejection in between
    // open() awaits the plugin before arming the guard; let those microtasks run.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const guard = timers.filter(Boolean).find((t) => t.ms === 15_000);
    expect(guard).toBeTruthy();
    guard.fn();
    await expect(attempt).rejects.toThrow(/No reply from the TCP plugin/);
  });

  it('disconnect() stops reconnecting, removes listeners and closes the socket', async () => {
    const { client, src, timers } = make();
    await src.connect(sink());
    client.emit('closed', { id: 'c1' }); // schedules a reconnect…
    await src.disconnect(); // …which must be cancelled
    expect(timers.filter(Boolean)).toHaveLength(0);
    expect(client.listenerCount('data')).toBe(0);
    expect(client.listenerCount('closed')).toBe(0);

    const { client: c2, src: s2 } = make();
    await s2.connect(sink());
    await s2.disconnect();
    expect(c2.disconnect).toHaveBeenCalledWith({ id: 'c1' });
  });

  // Seen on the RS3 hotspot 2026-09-29: the stream stopped after ~5 s with no
  // close event. A silent stall must announce itself in the log.
  it('logs a stall when connected but silent, with the byte count so far', async () => {
    const { client, src, timers } = make();
    const s = sink();
    await src.connect(s);
    client.emit('data', { id: 'c1', base64: b64(`${GGA}\r\n`) });
    const stall = timers.filter(Boolean).find((t) => t.ms === STALL_MS);
    expect(stall).toBeTruthy();
    stall.fn();
    expect(s.onLog).toHaveBeenCalledWith(expect.stringMatching(/no data for 10 s .*1 chunks \/ \d+ B/));
    // Still connected: status untouched, and the watchdog re-armed.
    expect(s.onStatus).not.toHaveBeenCalledWith('disconnected');
    expect(timers.filter(Boolean).some((t) => t.ms === STALL_MS)).toBe(true);
  });

  it('re-arms the stall watchdog on every chunk and drops it on disconnect', async () => {
    const { client, src, timers } = make();
    await src.connect(sink());
    const before = timers.filter(Boolean).filter((t) => t.ms === STALL_MS).length;
    client.emit('data', { id: 'c1', base64: b64('x') });
    client.emit('data', { id: 'c1', base64: b64('y') });
    // Old watchdogs are cleared (nulled), exactly one pending.
    expect(timers.filter(Boolean).filter((t) => t.ms === STALL_MS)).toHaveLength(1);
    expect(before).toBe(1);
    await src.disconnect();
    expect(timers.filter(Boolean).filter((t) => t.ms === STALL_MS)).toHaveLength(0);
  });

  it('surfaces path-viability changes from the native side in the log', async () => {
    const { client, src } = make();
    const s = sink();
    await src.connect(s);
    client.emit('path', { id: 'c1', viable: false });
    expect(s.onLog).toHaveBeenCalledWith(expect.stringMatching(/NOT viable/));
    client.emit('path', { id: 'other', viable: false }); // not ours
    expect(s.onLog.mock.calls.filter((c) => /NOT viable/.test(c[0]))).toHaveLength(1);
  });

  // Seen on the site Wi-Fi 2026-09-29: 2 chunks, then an open but silent socket
  // (the iOS local-network prompt had engaged mid-stream). Waiting achieves nothing.
  it('drops and reopens the socket after several silent ticks, and data resets the count', async () => {
    const { client, src, timers } = make();
    const s = sink();
    await src.connect(s);
    const tick = () => { const t = timers.filter(Boolean).find((x) => x.ms === STALL_MS); t.fn(); };

    tick();
    client.emit('data', { id: 'c1', base64: b64('x') }); // resets the stall count
    for (let i = 0; i < STALL_RECONNECT_AFTER - 1; i++) tick();
    expect(client.disconnect).not.toHaveBeenCalled();

    tick(); // reaches the threshold
    // recycle() awaits each listener removal before disconnecting; let those settle.
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(s.onLog).toHaveBeenCalledWith(expect.stringMatching(/reconnecting after a silent socket/));
    expect(client.disconnect).toHaveBeenCalledWith({ id: 'c1' });
    expect(client.connect).toHaveBeenCalledTimes(2);
  });
});
