/**
 * Source-agnostic GNSS state shared by every consumer in the app.
 *
 * A `GpsSource` (ws, ble, tcp…) is the transport; this store is what the UI
 * reads. Sources only ever talk to it through the `sink` they are given on
 * `connect`, so swapping the transport changes nothing downstream: the same
 * `Fix` objects (from @ikaros-arch/gnss-core) land in the same `fixes` map.
 *
 * Pure apart from the listener set — no React, no I/O — so it can be driven
 * by fake sources in tests. `createGpsStore` builds an isolated instance;
 * `gpsStore` is the app-wide one.
 *
 * @typedef {'disconnected'|'connecting'|'connected'|'error'} GpsStatus
 *
 * @typedef {object} GpsSink
 * @property {(status: GpsStatus) => void} onStatus
 * @property {(fix: object) => void} onFix          one antenna updated
 * @property {(fixes: object[]) => void} onSnapshot full state, replaces the map
 * @property {(error: Error) => void} onError
 * @property {(line: string) => void} onLog         transport diagnostics (services found, subscriptions…)
 * @property {(entry: {channel?: string, text: string}) => void} onRaw  bytes as received, before parsing
 *
 * @typedef {object} GpsSource
 * @property {string} id      stable key, e.g. 'ws' | 'ble' | 'tcp'
 * @property {string} label   for the picker
 * @property {(sink: GpsSink) => Promise<void>|void} connect
 * @property {() => Promise<void>|void} disconnect
 */

/** Raw entries kept for the stream viewer; enough to see a few seconds of NMEA. */
export const RAW_LIMIT = 300;
export const LOG_LIMIT = 100;

export function createGpsStore() {
  const state = {
    fixes: {},
    status: 'disconnected',
    selectedAntennaId: null,
    sourceId: null,
    error: null,
    /** @type {string[]} */
    log: [],
    /** @type {{at: string, channel?: string, text: string}[]} */
    raw: [],
  };
  const listeners = new Set();
  let version = 0;
  /** @type {GpsSource|null} */
  let active = null;
  /** Ignore late events from a source we have since left. */
  let generation = 0;

  const notify = () => {
    version += 1;
    listeners.forEach((fn) => fn());
  };

  const sinkFor = (gen) => ({
    onStatus(status) {
      if (gen !== generation) return;
      state.status = status;
      if (status === 'connected') state.error = null;
      notify();
    },
    onFix(fix) {
      if (gen !== generation || !fix?.antennaId) return;
      state.fixes = { ...state.fixes, [fix.antennaId]: fix };
      if (!state.selectedAntennaId) state.selectedAntennaId = fix.antennaId;
      notify();
    },
    onSnapshot(fixes) {
      if (gen !== generation) return;
      const map = {};
      for (const f of fixes ?? []) if (f?.antennaId) map[f.antennaId] = f;
      state.fixes = map;
      if (!state.selectedAntennaId) state.selectedAntennaId = Object.keys(map)[0] ?? null;
      notify();
    },
    onError(error) {
      if (gen !== generation) return;
      state.error = error;
      state.status = 'error';
      notify();
    },
    onLog(line) {
      if (gen !== generation) return;
      state.log = [...state.log, `${new Date().toISOString().slice(11, 19)} ${line}`].slice(-LOG_LIMIT);
      notify();
    },
    onRaw(entry) {
      if (gen !== generation || !entry?.text) return;
      state.raw = [...state.raw, { at: new Date().toISOString().slice(11, 23), ...entry }].slice(-RAW_LIMIT);
      notify();
    },
  });

  /**
   * Connect through `source`. Switching sources disconnects the previous one
   * and clears its fixes — a BLE receiver's antenna must not linger in the
   * picker after moving to the server stream, or vice versa.
   */
  async function connect(source) {
    if (!source) return;
    if (active && active !== source) await disconnect();
    active = source;
    generation += 1;
    state.sourceId = source.id;
    state.error = null;
    state.log = [];
    state.raw = [];
    state.status = 'connecting';
    notify();
    try {
      await source.connect(sinkFor(generation));
    } catch (error) {
      sinkFor(generation).onError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  async function disconnect() {
    const source = active;
    active = null;
    generation += 1;
    if (source) {
      try {
        await source.disconnect();
      } catch {
        // A source that fails to tear down is still gone as far as the UI goes.
      }
    }
    state.status = 'disconnected';
    state.fixes = {};
    state.selectedAntennaId = null;
    notify();
  }

  function setSelectedAntennaId(id) {
    if (state.selectedAntennaId === id) return;
    state.selectedAntennaId = id;
    notify();
  }

  function clearRaw() {
    state.raw = [];
    notify();
  }

  return {
    connect,
    disconnect,
    setSelectedAntennaId,
    clearRaw,
    /** Escape hatch for source-specific commands (e.g. the ws subscribe message). */
    activeSource: () => active,
    getState: () => state,
    getVersion: () => version,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export const gpsStore = createGpsStore();
