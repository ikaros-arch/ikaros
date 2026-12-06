/**
 * useMapLayerVisibility.js
 *
 * Singleton store for the visibility of database-driven map layers, shared
 * between the OL ContextMap (2D) and the CesiumMap (3D). Toggling a layer in
 * one map updates the other.
 *
 * Background map / basemap selection is intentionally NOT in here — each map
 * mode has its own set of basemaps that don't translate across the 2D / 3D
 * boundary.
 *
 * Usage:
 *   const { visibility, setLayerVisible } = useMapLayerVisibility();
 *   if (visibility.siblings) { ... }
 *   setLayerVisible('finds', false);
 */

import { useSyncExternalStore } from 'react';

// Canonical list of database layers each map should expose. Order = display
// order in the panel.
export const LAYER_DEFS = [
  { key: 'context',  label: 'This context'    },
  { key: 'siblings', label: 'Sibling contexts'},
  { key: 'trench',   label: 'Trench outline'  },
  { key: 'topo',     label: 'Survey points'   },
  { key: 'finds',    label: 'Finds'           },
  { key: 'asus',     label: 'ASUs'            },
];

const DEFAULT_VISIBILITY = Object.fromEntries(LAYER_DEFS.map(l => [l.key, true]));

const state = { visibility: { ...DEFAULT_VISIBILITY } };
const listeners = new Set();
let version = 0;

function notify() {
  version += 1;
  for (const cb of listeners) cb();
}

function subscribe(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// useSyncExternalStore identity-checks the snapshot value, so we return a
// monotonically incrementing integer — the actual state lives on `state`.
function getSnapshot() { return version; }

export function setLayerVisible(key, visible) {
  if (state.visibility[key] === visible) return;
  state.visibility = { ...state.visibility, [key]: visible };
  notify();
}

export function getLayerVisibility() {
  return state.visibility;
}

export function useMapLayerVisibility() {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { visibility: state.visibility, setLayerVisible };
}
