/**
 * React view of the app-wide printer session (helpers/printer.js).
 *
 * Only meaningful inside the native app; in a browser the session is never
 * created and the hook reports `disconnected` with no-op actions, so callers
 * can render unconditionally and gate on `isNativeApp()` themselves.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@/stores/store';
import { isNativeApp } from 'helpers/platform';
import { getPrinterSession } from 'helpers/printer';

const IDLE = { status: 'disconnected', model: null, detectedTask: null };

export function usePrinter() {
  const [state, setState] = useState(IDLE);
  const [error, setError] = useState(null);
  const sessionRef = useRef(null);
  const native = isNativeApp();

  /** Resolve (and lazily create) the shared session; subscribe once. */
  const session = useCallback(async () => {
    if (sessionRef.current) return sessionRef.current;
    // Read settings through the store at print time, not via a stale closure.
    const s = await getPrinterSession(() => useStore.getState().printerSettings);
    sessionRef.current = s;
    return s;
  }, []);

  useEffect(() => {
    if (!native) return undefined;
    let unsubscribe = () => {};
    let cancelled = false;
    session().then((s) => {
      if (cancelled) return;
      setState(s.snapshot());
      unsubscribe = s.subscribe(setState);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [native, session]);

  const run = useCallback(
    async (action) => {
      setError(null);
      try {
        return await action(await session());
      } catch (e) {
        setError(e);
        throw e;
      }
    },
    [session]
  );

  return {
    native,
    ...state,
    error,
    connect: useCallback(() => run((s) => s.connect()), [run]),
    disconnect: useCallback(() => run((s) => s.disconnect()), [run]),
    /** Passed to `printLabel(fields, { printer })` — see helpers/labelPrint.js. */
    printer: native ? { printCanvas: (canvas) => run((s) => s.printCanvas(canvas)) } : null,
  };
}
