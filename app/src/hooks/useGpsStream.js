import { useCallback, useState, useSyncExternalStore } from 'react';
import { useStore } from '@/stores/store';
import { gpsStore } from '@/gps/gpsStore';
import { getSources, defaultSourceId } from '@/gps/sources';

/**
 * useGpsStream
 *
 * React binding for the shared GNSS state (src/gps/gpsStore.js). Every
 * consumer sees the same fixes, status and selected antenna; the transport
 * behind them is a pluggable `GpsSource` — the gnss-server WebSocket in a
 * browser, plus direct Bluetooth in the native app.
 *
 * Never auto-connects: `connect()` is called from a user gesture (the BLE
 * chooser requires one anyway).
 *
 * Returned API (unchanged for existing consumers):
 *   fixes, status, selectedAntennaId, setSelectedAntennaId, currentFix,
 *   connect, disconnect, subscribe, unsubscribe
 * New:
 *   sources     — GpsSource[] this build offers
 *   sourceId    — id of the source connect() will use
 *   setSourceId — pick another; disconnects if one is active
 *   configured  — whether the chosen source can connect at all
 *   error       — last transport error, or null
 *   log, raw    — transport diagnostics and the bytes as received (bounded), for the stream viewer
 *   clearRaw    — empty the raw buffer
 */

// ── React hook ───────────────────────────────────────────────────────────────
export function useGpsStream() {
  useSyncExternalStore(gpsStore.subscribe, gpsStore.getVersion, gpsStore.getVersion);
  // Sources are created once; hold them in state so the array identity is stable.
  const [sources] = useState(getSources);
  // The choice is a property of this device (like printer settings), so it is
  // persisted in the Zustand store rather than kept in module state.
  const storedSourceId = useStore((state) => state.gpsSourceId);
  const setGpsSourceId = useStore((state) => state.setGpsSourceId);

  const { fixes, status, selectedAntennaId, error, log, raw } = gpsStore.getState();
  const currentFix = selectedAntennaId ? (fixes[selectedAntennaId] ?? null) : null;
  // A stored id that this build no longer offers falls back to the default.
  const sourceId = sources.some((s) => s.id === storedSourceId) ? storedSourceId : defaultSourceId(sources);
  const source = sources.find((s) => s.id === sourceId) ?? sources[0];
  const configured = Boolean(source) && source.available !== false && source.configured !== false;

  const connect = useCallback(() => {
    // Errors land in the store via the sink; nothing for the caller to catch.
    gpsStore.connect(source).catch(() => {});
  }, [source]);
  const disconnect = useCallback(() => {
    gpsStore.disconnect().catch(() => {});
  }, []);
  const setSourceId = useCallback((id) => {
    if (id === sourceId) return;
    if (gpsStore.getState().status !== 'disconnected') gpsStore.disconnect().catch(() => {});
    setGpsSourceId(id);
  }, [sourceId, setGpsSourceId]);

  return {
    fixes,
    status,
    error,
    selectedAntennaId,
    setSelectedAntennaId: gpsStore.setSelectedAntennaId,
    currentFix,
    connect,
    disconnect,
    // Server-only commands; no-ops on other sources.
    subscribe: (ids) => gpsStore.activeSource()?.subscribe?.(ids),
    unsubscribe: () => gpsStore.activeSource()?.unsubscribe?.(),
    sources,
    sourceId,
    setSourceId,
    configured,
    log,
    raw,
    clearRaw: gpsStore.clearRaw,
  };
}
