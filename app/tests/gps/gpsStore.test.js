/**
 * The store is what every GPS consumer reads; sources only reach it through
 * the sink. Driven here by hand-built fake sources — no sockets, no BLE.
 */
import { describe, it, expect, vi } from 'vitest';
import { createGpsStore, RAW_LIMIT, LOG_LIMIT } from '../../src/gps/gpsStore';

const fix = (antennaId, extra = {}) => ({ antennaId, llh: { lat: 1, lon: 2 }, ...extra });

/** A source that hands its sink back so the test can drive it. */
const fakeSource = (id = 'fake') => {
  const src = {
    id,
    label: id,
    sink: null,
    connect: vi.fn(async (sink) => { src.sink = sink; }),
    disconnect: vi.fn(async () => { src.sink = null; }),
  };
  return src;
};

describe('createGpsStore', () => {
  it('starts empty and disconnected', () => {
    const store = createGpsStore();
    expect(store.getState()).toMatchObject({ fixes: {}, status: 'disconnected', selectedAntennaId: null, sourceId: null });
  });

  it('goes connecting, then follows the source status', async () => {
    const store = createGpsStore();
    const src = fakeSource('ws');
    const seen = [];
    store.subscribe(() => seen.push(store.getState().status));
    await store.connect(src);
    expect(store.getState().sourceId).toBe('ws');
    src.sink.onStatus('connected');
    expect(seen).toEqual(['connecting', 'connected']);
  });

  it('selects the first antenna it hears from and keeps the choice on later fixes', async () => {
    const store = createGpsStore();
    const src = fakeSource();
    await store.connect(src);
    src.sink.onFix(fix('A'));
    src.sink.onFix(fix('B'));
    expect(Object.keys(store.getState().fixes)).toEqual(['A', 'B']);
    expect(store.getState().selectedAntennaId).toBe('A');
    store.setSelectedAntennaId('B');
    src.sink.onFix(fix('A', { utc: 'later' }));
    expect(store.getState().selectedAntennaId).toBe('B');
  });

  it('replaces the map on a snapshot', async () => {
    const store = createGpsStore();
    const src = fakeSource();
    await store.connect(src);
    src.sink.onFix(fix('old'));
    src.sink.onSnapshot([fix('X'), fix('Y')]);
    expect(Object.keys(store.getState().fixes)).toEqual(['X', 'Y']);
  });

  it('records an error and reports status error, clearing it on reconnect', async () => {
    const store = createGpsStore();
    const src = fakeSource();
    await store.connect(src);
    src.sink.onError(new Error('boom'));
    expect(store.getState()).toMatchObject({ status: 'error', error: expect.objectContaining({ message: 'boom' }) });
    src.sink.onStatus('connected');
    expect(store.getState().error).toBeNull();
  });

  it('turns a throwing connect() into an error state rather than an unhandled rejection', async () => {
    const store = createGpsStore();
    const src = { id: 'bad', label: 'bad', connect: async () => { throw new Error('no device'); }, disconnect: vi.fn() };
    await store.connect(src);
    expect(store.getState()).toMatchObject({ status: 'error', error: expect.objectContaining({ message: 'no device' }) });
  });

  // A BLE receiver's antenna must not linger in the picker after moving to
  // the server stream, or vice versa.
  it('disconnects the previous source and drops its fixes when switching', async () => {
    const store = createGpsStore();
    const ble = fakeSource('ble');
    const ws = fakeSource('ws');
    await store.connect(ble);
    ble.sink.onFix(fix('RS4'));
    const staleSink = ble.sink;
    await store.connect(ws);
    expect(ble.disconnect).toHaveBeenCalledTimes(1);
    expect(store.getState().fixes).toEqual({});
    expect(store.getState().sourceId).toBe('ws');
    // Late events from the old source are ignored.
    staleSink.onFix(fix('RS4'));
    staleSink.onStatus('connected');
    expect(store.getState().fixes).toEqual({});
    expect(store.getState().status).toBe('connecting');
  });

  it('disconnect() clears everything even if the source fails to tear down', async () => {
    const store = createGpsStore();
    const src = fakeSource();
    src.disconnect = vi.fn(async () => { throw new Error('already gone'); });
    await store.connect(src);
    src.sink.onFix(fix('A'));
    await store.disconnect();
    expect(store.getState()).toMatchObject({ status: 'disconnected', fixes: {}, selectedAntennaId: null });
    expect(store.activeSource()).toBeNull();
  });

  // The raw viewer must never grow without bound on a 10 Hz receiver.
  it('keeps raw and log buffers bounded and timestamped', async () => {
    const store = createGpsStore();
    const src = fakeSource();
    await store.connect(src);
    for (let i = 0; i < RAW_LIMIT + 50; i++) src.sink.onRaw({ channel: 'ffe1', text: `$GPGGA,${i}\r\n` });
    for (let i = 0; i < LOG_LIMIT + 5; i++) src.sink.onLog(`line ${i}`);
    const { raw, log } = store.getState();
    expect(raw).toHaveLength(RAW_LIMIT);
    expect(raw.at(-1)).toMatchObject({ channel: 'ffe1', text: `$GPGGA,${RAW_LIMIT + 49}\r\n`, at: expect.stringMatching(/^\d\d:\d\d:\d\d\.\d{3}$/) });
    expect(log).toHaveLength(LOG_LIMIT);
    expect(log.at(-1)).toMatch(/^\d\d:\d\d:\d\d line \d+$/);
    src.sink.onRaw({ channel: 'x', text: '' }); // empty chunks are noise
    expect(store.getState().raw).toHaveLength(RAW_LIMIT);
  });

  it('starts a fresh log and raw buffer on each connect, and can clear raw on demand', async () => {
    const store = createGpsStore();
    const a = fakeSource('a');
    await store.connect(a);
    a.sink.onLog('from a');
    a.sink.onRaw({ text: 'aaa' });
    store.clearRaw();
    expect(store.getState().raw).toEqual([]);
    expect(store.getState().log).toHaveLength(1);
    a.sink.onRaw({ text: 'aaa' });
    await store.connect(fakeSource('b'));
    expect(store.getState().log).toEqual([]);
    expect(store.getState().raw).toEqual([]);
  });
});
