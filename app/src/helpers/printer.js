/**
 * One Bluetooth printer session for the whole app.
 *
 * A BLE connection belongs to the device, not to a form, so this lives outside
 * React: a module singleton that components observe through hooks/usePrinter.
 * Everything printer-shaped — connect, diagnostics, DPI scaling, the 1-bit
 * threshold, the protocol — comes from @ikaros-arch/niim-print; this file only
 * decides *when* to connect and *which settings* apply.
 *
 * All collaborators are injectable so the session can be tested without a
 * printer, a canvas, or Capacitor.
 */
import { resolvePrintSettings } from 'helpers/printerSettings';
// Static, not lazy: in hosted mode a dynamic import() fetches from the server, and
// an iPad on a GNSS receiver's hotspot has no route to it — the first print would
// hang. Importing is side-effect free; the BLE stack is only touched on connect.
import * as niimPrint from '@ikaros-arch/niim-print';

/** @typedef {'disconnected'|'connecting'|'connected'|'printing'} PrinterStatus */

/**
 * @param {{
 *   createClient: (handlers: object) => any,
 *   printCanvas: (client: any, canvas: HTMLCanvasElement, options: object) => Promise<void>,
 *   diagnostics?: (client: any, log: (line: string) => void) => Promise<void>,
 *   getSettings: () => object,
 *   log?: (line: string) => void,
 * }} deps
 */
export function createPrinterSession({ createClient, printCanvas, diagnostics, getSettings, log = () => {} }) {
  let client = null;
  /** @type {PrinterStatus} */
  let status = 'disconnected';
  const listeners = new Set();

  const notify = () => listeners.forEach((fn) => fn(snapshot()));
  const setStatus = (next) => {
    status = next;
    notify();
  };

  const model = () => client?.getModelMetadata?.()?.model ?? null;
  const detectedTask = () => client?.getPrintTaskType?.() ?? null;

  function snapshot() {
    return { status, model: model(), detectedTask: detectedTask() };
  }

  async function connect() {
    if (client) return client;
    setStatus('connecting');
    const c = createClient({
      onLog: log,
      onDisconnect: () => {
        client = null;
        setStatus('disconnected');
      },
    });
    try {
      await c.connect();
      if (diagnostics) await diagnostics(c, log);
    } catch (error) {
      setStatus('disconnected');
      throw error;
    }
    client = c;
    setStatus('connected');
    return c;
  }

  async function disconnect() {
    const c = client;
    client = null;
    if (c) await c.disconnect?.();
    setStatus('disconnected');
  }

  /**
   * Connect if needed and print one canvas with this device's settings.
   * The settings are read at print time, so a change in the panel applies to
   * the very next label without reconnecting.
   */
  async function print(canvas) {
    const c = await connect();
    const options = resolvePrintSettings(getSettings(), { model: model(), detectedTask: detectedTask() });
    log(`Printing ${options.labelWidthMm}×${options.labelHeightMm} mm with task ${options.printTask} on ${model() ?? 'printer'}.`);
    setStatus('printing');
    try {
      await printCanvas(c, canvas, options);
    } finally {
      setStatus(client ? 'connected' : 'disconnected');
    }
  }

  return {
    connect,
    disconnect,
    printCanvas: print,
    snapshot,
    /** @param {(s: ReturnType<typeof snapshot>) => void} fn */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

let sharedPromise = null;

/**
 * The app's session, created on first use with the real niim-print bindings.
 * Created lazily so the BLE stack is only touched inside the native app.
 *
 * The *promise* is memoised, not the session: the panel and the form both ask
 * for it in the same render, and memoising the result would let both callers
 * pass the null check before either import resolved — two sessions, and the
 * Print button connecting to a different one than the panel showed.
 *
 * @param {() => object} getSettings reads the store's printerSettings
 * @param {typeof createPrinterSession} [create] injectable for tests
 * @param {() => Promise<object>} [loadBindings] injectable for tests
 */
export function getPrinterSession(getSettings, create = createPrinterSession, loadBindings = loadNiimPrint) {
  if (!sharedPromise) {
    sharedPromise = loadBindings().then(({ createNiimbotClient, logPrinterDiagnostics, printCanvas }) =>
      create({
        createClient: createNiimbotClient,
        printCanvas,
        diagnostics: logPrinterDiagnostics,
        getSettings,
        log: (line) => console.debug('[niimbot]', line),
      })
    );
  }
  return sharedPromise;
}

const loadNiimPrint = async () => niimPrint;

/** Test hook: forget the shared session so the next call creates a fresh one. */
export function resetPrinterSessionForTests() {
  sharedPromise = null;
}
