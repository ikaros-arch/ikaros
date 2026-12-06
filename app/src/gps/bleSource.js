/**
 * GpsSource: an NMEA receiver talking Bluetooth LE directly to the app
 * (Emlid Reach RS4, ArduSimple BT+BLE bridge…), via @capacitor-community/
 * bluetooth-le. Native app only — WebKit has no Web Bluetooth.
 *
 * Pipeline: notifications (DataView) → text → LineSplitter → FixAssembler →
 * Fix. The last two come from @ikaros-arch/gnss-core, so a BLE fix is the
 * same object a gnss-server fix is; nothing downstream can tell them apart.
 *
 * Which GATT characteristic carries the NMEA is the open question the
 * hardware spike answers (see the Ikaros iOS App note, Phase E). So rather
 * than guess, the source subscribes to **every** notifying characteristic the
 * device exposes, runs each through its own NMEA pipeline, and tags the raw
 * stream per characteristic. Non-NMEA channels (battery, device info) are
 * rejected by the parser at no cost, and the raw viewer shows which channel
 * the sentences arrive on. `pickNmeaCharacteristic` still names the *preferred*
 * channel (Nordic UART first) for the log and for tightening later.
 */
import { BleClient } from '@capacitor-community/bluetooth-le';
import { createChannelReader, createNmeaPipeline, DEFAULT_OUTPUT_CRS, SNIFF_BYTES } from './nmeaPipeline';

// The pipeline lives in nmeaPipeline.js (shared with the TCP source); re-exported
// so existing imports keep working.
export { createNmeaPipeline, DEFAULT_OUTPUT_CRS, SNIFF_BYTES };

/** Nordic UART Service and its TX (peripheral → central, notify) characteristic. */
export const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

const lower = (s) => (s ?? '').toLowerCase();

/**
 * Choose the {service, characteristic} to subscribe to. Pure.
 * @param {{uuid: string, characteristics: {uuid: string, properties: {notify?: boolean}}[]}[]} services
 * @returns {{service: string, characteristic: string}|null}
 */
export function pickNmeaCharacteristic(services) {
  const nus = services.find((s) => lower(s.uuid) === NUS_SERVICE);
  const nusTx = nus?.characteristics.find((c) => lower(c.uuid) === NUS_TX);
  if (nus && nusTx) return { service: nus.uuid, characteristic: nusTx.uuid };

  for (const s of services ?? []) {
    const c = s.characteristics?.find((ch) => ch.properties?.notify);
    if (c) return { service: s.uuid, characteristic: c.uuid };
  }
  return null;
}

/**
 * Every {service, characteristic} pair that can notify. Pure.
 * @param {{uuid: string, characteristics: {uuid: string, properties: {notify?: boolean, indicate?: boolean}}[]}[]} services
 * @returns {{service: string, characteristic: string}[]}
 */
export function notifyingCharacteristics(services) {
  const out = [];
  for (const s of services ?? []) {
    for (const c of s.characteristics ?? []) {
      if (c.properties?.notify || c.properties?.indicate) out.push({ service: s.uuid, characteristic: c.uuid });
    }
  }
  return out;
}

/** Short, readable tag for a channel in the raw viewer: the 16-bit part of a UUID. */
export const shortUuid = (uuid) => {
  const u = lower(uuid);
  return u.length > 8 ? u.slice(4, 8) : u;
};

/**
 * @param {{
 *   ble?: {
 *     initialize(): Promise<void>,
 *     requestDevice(opts?: object): Promise<{deviceId: string, name?: string}>,
 *     connect(deviceId: string, onDisconnect?: (id: string) => void): Promise<void>,
 *     disconnect(deviceId: string): Promise<void>,
 *     getServices(deviceId: string): Promise<object[]>,
 *     startNotifications(deviceId: string, service: string, characteristic: string, cb: (value: DataView) => void): Promise<void>,
 *     stopNotifications(deviceId: string, service: string, characteristic: string): Promise<void>,
 *   },
 *   loadBle?: () => Promise<object>,
 *   pick?: typeof pickNmeaCharacteristic,
 *   outputCrs?: string,
 *   requestOptions?: object,
 *   log?: (line: string) => void,
 * }} [deps]
 * @returns {import('./gpsStore').GpsSource & { device: () => {deviceId: string, name?: string}|null }}
 */
export function createBleSource({
  ble,
  // Static import above, not a lazy one: hosted mode cannot fetch code while the
  // iPad is on a receiver's hotspot with no internet.
  loadBle = async () => BleClient,
  pick = pickNmeaCharacteristic,
  outputCrs = DEFAULT_OUTPUT_CRS,
  // No service filter: the receivers' profiles are unknown until the spike, and
  // iOS shows the system chooser anyway. Tighten once the UUIDs are recorded.
  requestOptions = {},
  log: externalLog = () => {},
} = {}) {
  let client = ble ?? null;
  let device = null;
  /** @type {{service: string, characteristic: string}[]} */
  let subscriptions = [];
  let sink = null;
  const log = (line) => {
    externalLog(line);
    sink?.onLog?.(line);
  };

  async function getClient() {
    if (!client) client = await loadBle();
    return client;
  }

  return {
    id: 'ble',
    label: 'Bluetooth receiver',
    device: () => device,

    async connect(nextSink) {
      sink = nextSink;
      const c = await getClient();
      await c.initialize();
      sink.onStatus('connecting');

      // The system chooser needs a user gesture; the store's connect() is
      // only ever called from one.
      const chosen = await c.requestDevice(requestOptions);
      device = chosen;
      const antennaId = chosen.name || chosen.deviceId;
      log(`BLE: chose ${antennaId} (${chosen.deviceId})`);

      await c.connect(chosen.deviceId, () => {
        log('BLE: peripheral disconnected');
        subscriptions = [];
        sink?.onStatus('disconnected');
      });

      const services = await c.getServices(chosen.deviceId);
      for (const s of services) {
        const chars = (s.characteristics ?? [])
          .map((ch) => `${shortUuid(ch.uuid)}${ch.properties?.notify ? '↑' : ''}${ch.properties?.indicate ? '⇧' : ''}`)
          .join(' ');
        log(`BLE: service ${s.uuid} [${chars}]`);
      }
      const channels = notifyingCharacteristics(services);
      if (channels.length === 0) {
        await c.disconnect(chosen.deviceId).catch(() => {});
        throw new Error(`${antennaId} exposes no notifying characteristic to read NMEA from.`);
      }
      const preferred = pick(services);
      log(`BLE: preferred channel ${preferred ? shortUuid(preferred.characteristic) : 'none'}; subscribing to all ${channels.length} notifying`);

      for (const ch of channels) {
        const tag = shortUuid(ch.characteristic);
        const pipeline = createNmeaPipeline({
          antennaId,
          label: chosen.name,
          outputCrs,
          onOverflow: (n) => log(`BLE ${tag}: dropped ${n} bytes without a newline`),
        });
        // sink is captured by reference: the reader must see a later null after disconnect.
        const sinkProxy = {
          onRaw: (e) => sink?.onRaw?.(e),
          onFix: (f) => sink?.onFix(f),
          onError: (e) => sink?.onError(e),
        };
        const read = createChannelReader({ pipeline, channel: tag, deviceName: chosen.name, sink: sinkProxy, log, prefix: 'BLE ' });
        try {
          await c.startNotifications(chosen.deviceId, ch.service, ch.characteristic, read);
          subscriptions.push(ch);
        } catch (error) {
          // Some characteristics refuse subscription (e.g. need pairing); keep the rest.
          log(`BLE ${tag}: could not subscribe (${error?.message ?? error})`);
        }
      }
      if (subscriptions.length === 0) {
        await c.disconnect(chosen.deviceId).catch(() => {});
        throw new Error(`${antennaId}: every notifying characteristic refused subscription.`);
      }
      sink.onStatus('connected');
    },

    async disconnect() {
      const c = client;
      const d = device;
      const subs = subscriptions;
      device = null;
      subscriptions = [];
      sink = null;
      if (!c || !d) return;
      for (const s of subs) await c.stopNotifications(d.deviceId, s.service, s.characteristic).catch(() => {});
      await c.disconnect(d.deviceId).catch(() => {});
    },
  };
}
