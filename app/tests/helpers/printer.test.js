/**
 * The session decides when to connect and which settings a print gets. Faked
 * client and print function; nothing here touches Bluetooth or a canvas.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPrinterSession, getPrinterSession, resetPrinterSessionForTests } from '../../src/helpers/printer';
import { EMPTY_PRINTER_SETTINGS } from '../../src/helpers/printerSettings';

const fakeClient = ({ model = 'M2_H', task = 'B1', failConnect = false } = {}) => {
  const client = {
    handlers: null,
    connect: vi.fn(async () => {
      if (failConnect) throw new Error('no printer in range');
    }),
    disconnect: vi.fn(async () => {}),
    getModelMetadata: () => ({ model }),
    getPrintTaskType: () => task,
  };
  return client;
};

const setup = (clientOpts, settings = EMPTY_PRINTER_SETTINGS) => {
  const client = fakeClient(clientOpts);
  const createClient = vi.fn((handlers) => {
    client.handlers = handlers;
    return client;
  });
  const printCanvas = vi.fn(async () => {});
  const session = createPrinterSession({ createClient, printCanvas, getSettings: () => settings });
  return { client, createClient, printCanvas, session };
};

describe('createPrinterSession', () => {
  it('starts disconnected and connects once, reusing the client', async () => {
    const { session, client, createClient } = setup();
    expect(session.snapshot().status).toBe('disconnected');
    await session.connect();
    await session.connect();
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(session.snapshot()).toEqual({ status: 'connected', model: 'M2_H', detectedTask: 'B1' });
  });

  it('returns to disconnected when connecting fails, and rethrows', async () => {
    const { session } = setup({ failConnect: true });
    await expect(session.connect()).rejects.toThrow('no printer in range');
    expect(session.snapshot().status).toBe('disconnected');
  });

  it('connects on demand when printing and passes the resolved settings', async () => {
    const settings = { ...EMPTY_PRINTER_SETTINGS, byModel: { M2_H: { labelWidthMm: 60 } } };
    const { session, printCanvas, client } = setup({}, settings);
    const canvas = { width: 576, height: 360 };
    await session.printCanvas(canvas);
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(printCanvas).toHaveBeenCalledWith(client, canvas, {
      printTask: 'B1',
      labelWidthMm: 60,
      labelHeightMm: 30,
    });
    expect(session.snapshot().status).toBe('connected');
  });

  // The B31 reports no task; the fallback must reach the library or nothing prints.
  it('sends the B1 fallback to a printer that detects no task', async () => {
    const { session, printCanvas } = setup({ model: 'B31', task: null });
    await session.printCanvas({});
    expect(printCanvas.mock.calls[0][2].printTask).toBe('B1');
  });

  it('reports printing while a job runs and connected afterwards, even on failure', async () => {
    const { session, printCanvas } = setup();
    const seen = [];
    session.subscribe((s) => seen.push(s.status));
    printCanvas.mockRejectedValueOnce(new Error('printer jammed'));
    await expect(session.printCanvas({})).rejects.toThrow('printer jammed');
    expect(seen).toEqual(['connecting', 'connected', 'printing', 'connected']);
  });

  it('drops the client when the printer disconnects on its own', async () => {
    const { session, client, createClient } = setup();
    await session.connect();
    client.handlers.onDisconnect();
    expect(session.snapshot()).toEqual({ status: 'disconnected', model: null, detectedTask: null });
    await session.connect();
    expect(createClient).toHaveBeenCalledTimes(2);
  });

  it('disconnects explicitly and unsubscribes listeners', async () => {
    const { session, client } = setup();
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);
    await session.connect();
    unsubscribe();
    await session.disconnect();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(session.snapshot().status).toBe('disconnected');
    // connecting + connected only; the disconnect came after unsubscribing
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('getPrinterSession', () => {
  beforeEach(() => resetPrinterSessionForTests());

  // Seen on the iPad 2026-09-29: the panel's Connect and the form's Print
  // button each got their own session, so Print opened a second BLE chooser.
  it('hands the same session to callers that ask before the bindings have loaded', async () => {
    const bindings = { createNiimbotClient: vi.fn(), logPrinterDiagnostics: vi.fn(), printCanvas: vi.fn() };
    const load = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(bindings), 5)));
    const create = vi.fn((deps) => createPrinterSession(deps));
    const settings = () => EMPTY_PRINTER_SETTINGS;

    const [a, b] = await Promise.all([
      getPrinterSession(settings, create, load),
      getPrinterSession(settings, create, load),
    ]);

    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('keeps returning that session on later calls', async () => {
    const load = vi.fn(async () => ({ createNiimbotClient: vi.fn(), logPrinterDiagnostics: vi.fn(), printCanvas: vi.fn() }));
    const first = await getPrinterSession(() => null, createPrinterSession, load);
    const second = await getPrinterSession(() => null, createPrinterSession, load);
    expect(second).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
