/**
 * useMapDataVersion.js
 *
 * Tiny singleton store holding a monotonically increasing "data version"
 * counter. Components that load geometry data from the API can include the
 * counter in their effect dependency list so that any component which
 * mutates geometries can call `bumpMapDataVersion()` and have the OL
 * ContextMap, the CesiumMap, and any other subscriber refresh.
 *
 * This is deliberately a separate store from useMapLayerVisibility so a
 * data refresh doesn't churn unrelated subscribers.
 */

import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set();

function subscribe(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot() { return version; }

export function bumpMapDataVersion() {
  version += 1;
  for (const cb of listeners) cb();
}

export function useMapDataVersion() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
