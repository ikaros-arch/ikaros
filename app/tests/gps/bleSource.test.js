/**
 * The BLE source is notifications → LineSplitter → FixAssembler → Fix. The
 * pipeline runs real NMEA through the real gnss-core here; the GATT layer is a
 * faked BleClient, since the RS4's profile is what the hardware spike will tell us.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createBleSource,
  createNmeaPipeline,
  notifyingCharacteristics,
  pickNmeaCharacteristic,
  shortUuid,
  NUS_SERVICE,
  NUS_TX,
} from '../../src/gps/bleSource';

// From gnss-server test/fixtures/sample.nmea (checksums verified there).
const GGA = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47';
const GST = '$GPGST,123519,1.5,1.2,0.9,0.0,0.8,1.0,1.4*76';

const bytes = (s) => new DataView(new TextEncoder().encode(s).buffer);

describe('pickNmeaCharacteristic', () => {
  const notifying = { properties: { notify: true } };
  const writable = { properties: { write: true } };

  it('prefers the Nordic UART TX characteristic when present', () => {
    const services = [
      { uuid: '1800', characteristics: [{ uuid: '2a00', ...notifying }] },
      { uuid: NUS_SERVICE.toUpperCase(), characteristics: [{ uuid: NUS_TX.toUpperCase(), ...notifying }] },
    ];
    expect(pickNmeaCharacteristic(services)).toEqual({ service: NUS_SERVICE.toUpperCase(), characteristic: NUS_TX.toUpperCase() });
  });

  it('falls back to the first notifying characteristic of any service', () => {
    const services = [
      { uuid: 'aaaa', characteristics: [{ uuid: 'w', ...writable }] },
      { uuid: 'bbbb', characteristics: [{ uuid: 'w2', ...writable }, { uuid: 'n', ...notifying }] },
    ];
    expect(pickNmeaCharacteristic(services)).toEqual({ service: 'bbbb', characteristic: 'n' });
  });

  it('returns null when nothing notifies', () => {
    expect(pickNmeaCharacteristic([{ uuid: 'x', characteristics: [{ uuid: 'w', ...writable }] }])).toBeNull();
    expect(pickNmeaCharacteristic([])).toBeNull();
  });
});

describe('notifyingCharacteristics / shortUuid', () => {
  it('lists every notify or indicate characteristic across services, in order', () => {
    const services = [
      { uuid: 'a', characteristics: [{ uuid: 'a1', properties: { notify: true } }, { uuid: 'a2', properties: { write: true } }] },
      { uuid: 'b', characteristics: [{ uuid: 'b1', properties: { indicate: true } }] },
    ];
    expect(notifyingCharacteristics(services)).toEqual([
      { service: 'a', characteristic: 'a1' },
      { service: 'b', characteristic: 'b1' },
    ]);
    expect(notifyingCharacteristics([])).toEqual([]);
  });

  it('tags a channel by the 16-bit part of a 128-bit UUID', () => {
    expect(shortUuid(NUS_TX)).toBe('0003');
    expect(shortUuid('2A19')).toBe('2a19');
  });
});

describe('createNmeaPipeline', () => {
  it('reassembles lines split across notifications and yields a Fix on GGA', () => {
    const p = createNmeaPipeline({ antennaId: 'RS4', label: 'Reach RS4' });
    const whole = `${GST}\r\n${GGA}\r\n`;
    // Split mid-sentence, as a 20-byte MTU would.
    const a = p.feed(bytes(whole.slice(0, 30)));
    const b = p.feed(bytes(whole.slice(30)));
    expect(a).toEqual([]);
    expect(b).toHaveLength(1);
    const fix = b[0];
    expect(fix.antennaId).toBe('RS4');
    expect(fix.label).toBe('Reach RS4');
    expect(fix.llh.lat).toBeCloseTo(48.1173, 4);
    expect(fix.utm.crs).toBe('EPSG:32635');
    // GST preceded GGA, so accuracy is measured, not estimated.
    expect(fix.accuracy.source).toBe('GST');
    // Non-TCP transport: device id in remoteIp, 0 port (gnss-core Fix.conn contract).
    expect(fix.conn).toMatchObject({ remoteIp: 'RS4', remotePort: 0 });
  });

  it('ignores non-NMEA noise', () => {
    const p = createNmeaPipeline({ antennaId: 'x' });
    expect(p.feed('hello\r\nOK\r\n')).toEqual([]);
  });

  // 0x80–0x9F are where windows-1252 (what TextDecoder('latin1') really is)
  // differs from byte-per-char; the raw viewer and the sniffer need the bytes.
  it('decodes raw chunks byte-per-char, including 0x80–0x9F', () => {
    const p = createNmeaPipeline({ antennaId: 'x' });
    const bytes = Uint8Array.of(0x00, 0x41, 0x80, 0x82, 0x8d, 0x9f, 0xa0, 0xd3, 0xff);
    const codes = (s) => [...s].map((c) => c.charCodeAt(0));
    expect(codes(p.decode(bytes))).toEqual([...bytes]);
    expect(codes(p.decode(bytes.buffer))).toEqual([...bytes]);
    expect(codes(p.decode(new DataView(bytes.buffer, 2, 3)))).toEqual([0x80, 0x82, 0x8d]);
  });
});

/** A BleClient double that exposes services and lets the test push notifications per characteristic. */
const fakeBle = ({ services, device = { deviceId: 'dev-1', name: 'Reach RS4' } } = {}) => {
  const ble = {
    notify: {}, // characteristic uuid → callback
    onDisconnect: null,
    initialize: vi.fn(async () => {}),
    requestDevice: vi.fn(async () => device),
    connect: vi.fn(async (_id, onDisconnect) => { ble.onDisconnect = onDisconnect; }),
    disconnect: vi.fn(async () => {}),
    getServices: vi.fn(async () => services ?? [
      { uuid: NUS_SERVICE, characteristics: [{ uuid: NUS_TX, properties: { notify: true } }] },
    ]),
    startNotifications: vi.fn(async (_id, _s, c, cb) => { ble.notify[c] = cb; }),
    stopNotifications: vi.fn(async () => {}),
  };
  return ble;
};

const sink = () => ({ onStatus: vi.fn(), onFix: vi.fn(), onSnapshot: vi.fn(), onError: vi.fn(), onLog: vi.fn(), onRaw: vi.fn() });

describe('createBleSource', () => {
  it('connects, subscribes to NUS TX and emits fixes named after the device', async () => {
    const ble = fakeBle();
    const src = createBleSource({ ble });
    const s = sink();
    await src.connect(s);

    expect(ble.initialize).toHaveBeenCalled();
    expect(ble.connect).toHaveBeenCalledWith('dev-1', expect.any(Function));
    expect(ble.startNotifications).toHaveBeenCalledWith('dev-1', NUS_SERVICE, NUS_TX, expect.any(Function));
    expect(s.onStatus).toHaveBeenLastCalledWith('connected');
    expect(src.device()).toEqual({ deviceId: 'dev-1', name: 'Reach RS4' });

    ble.notify[NUS_TX](bytes(`${GGA}\r\n`));
    expect(s.onFix).toHaveBeenCalledTimes(1);
    expect(s.onFix.mock.calls[0][0].antennaId).toBe('Reach RS4');
  });

  // The receivers' GATT profiles are unknown, so every notifying channel is
  // read; the parser discards the non-NMEA ones and the raw viewer shows which
  // channel the sentences came in on.
  it('subscribes to every notifying characteristic and tags raw chunks per channel', async () => {
    const ble = fakeBle({
      services: [
        { uuid: '180f', characteristics: [{ uuid: '2a19', properties: { notify: true } }] },
        { uuid: 'ffe0', characteristics: [{ uuid: 'ffe1', properties: { notify: true } }, { uuid: 'ffe2', properties: { write: true } }] },
      ],
    });
    const s = sink();
    await createBleSource({ ble }).connect(s);
    expect(ble.startNotifications).toHaveBeenCalledTimes(2);

    ble.notify['2a19'](bytes('\x5f')); // battery level, not NMEA
    ble.notify['ffe1'](bytes(`${GGA}\r\n`));

    expect(s.onRaw).toHaveBeenCalledWith({ channel: '2a19', text: '\x5f' });
    expect(s.onRaw).toHaveBeenCalledWith({ channel: 'ffe1', text: `${GGA}\r\n` });
    expect(s.onFix).toHaveBeenCalledTimes(1);
    expect(s.onLog).toHaveBeenCalledWith(expect.stringMatching(/subscribing to all 2 notifying/));
  });

  // Seen on the Reach RS3 2026-09-29: a constant garbled stream. The verdict in
  // the log is what tells the user it is the wrong output, not a bug here.
  it('says what a channel looks like once enough bytes have arrived, with a hint for binary', async () => {
    const ble = fakeBle();
    const s = sink();
    await createBleSource({ ble }).connect(s);
    // RTCM3 frames in 20-byte notifications: verdict only after SNIFF_BYTES.
    const frame = String.fromCharCode(0xd3, 0x00, 0x13, ...Array(19).fill(0x55), 0x01, 0x02, 0x03);
    const stream = frame + frame + frame;
    const latin1Bytes = (str) => new DataView(Uint8Array.from(str, (c) => c.charCodeAt(0)).buffer);
    ble.notify[NUS_TX](latin1Bytes(stream.slice(0, 20)));
    expect(s.onLog).not.toHaveBeenCalledWith(expect.stringMatching(/looks like/));
    ble.notify[NUS_TX](latin1Bytes(stream.slice(20, 40)));
    ble.notify[NUS_TX](latin1Bytes(stream.slice(40, 75)));
    const verdicts = s.onLog.mock.calls.map((c) => c[0]).filter((l) => /looks like/.test(l));
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatch(/BLE 0003: looks like rtcm3 .*Position output/);
    // Raw is latin1: the 0xd3 survives as one char rather than U+FFFD.
    expect(s.onRaw.mock.calls[0][0].text.charCodeAt(0)).toBe(0xd3);
    expect(s.onFix).not.toHaveBeenCalled();
  });

  it('keeps going when one characteristic refuses subscription', async () => {
    const ble = fakeBle({
      services: [{ uuid: 'x', characteristics: [{ uuid: 'bad', properties: { notify: true } }, { uuid: 'good', properties: { notify: true } }] }],
    });
    ble.startNotifications = vi.fn(async (_id, _s, c, cb) => {
      if (c === 'bad') throw new Error('Authentication required');
      ble.notify[c] = cb;
    });
    const s = sink();
    await createBleSource({ ble }).connect(s);
    expect(s.onStatus).toHaveBeenLastCalledWith('connected');
    expect(s.onLog).toHaveBeenCalledWith(expect.stringMatching(/bad: could not subscribe/));
  });

  it('falls back to the device id as antenna id when it has no name', async () => {
    const ble = fakeBle({ device: { deviceId: 'ABCD' } });
    const s = sink();
    await createBleSource({ ble }).connect(s);
    ble.notify[NUS_TX](bytes(`${GGA}\r\n`));
    expect(s.onFix.mock.calls[0][0].antennaId).toBe('ABCD');
  });

  it('refuses a device with nothing to read from, and disconnects it', async () => {
    const ble = fakeBle({ services: [{ uuid: 'x', characteristics: [] }] });
    await expect(createBleSource({ ble }).connect(sink())).rejects.toThrow(/no notifying characteristic/);
    expect(ble.disconnect).toHaveBeenCalledWith('dev-1');
  });

  it('reports disconnected when the peripheral drops', async () => {
    const ble = fakeBle();
    const s = sink();
    await createBleSource({ ble }).connect(s);
    ble.onDisconnect('dev-1');
    expect(s.onStatus).toHaveBeenLastCalledWith('disconnected');
  });

  it('stops notifications and disconnects on disconnect(), then forgets the device', async () => {
    const ble = fakeBle();
    const src = createBleSource({ ble });
    await src.connect(sink());
    await src.disconnect();
    expect(ble.stopNotifications).toHaveBeenCalledWith('dev-1', NUS_SERVICE, NUS_TX);
    expect(ble.disconnect).toHaveBeenCalledWith('dev-1');
    expect(src.device()).toBeNull();
    await src.disconnect(); // idempotent
    expect(ble.disconnect).toHaveBeenCalledTimes(1);
  });
});
