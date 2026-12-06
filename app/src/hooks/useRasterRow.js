/**
 * The raster record as the pipeline last left it, shared between the parts of
 * a page that show it (#70).
 *
 * The page's own copy of a raster record goes stale the moment an upload
 * starts: status, footprint and metadata are written by storage-api and the
 * ingest worker, not by the form. The upload control (RasterUpload) already
 * follows the record; it publishes each row it sees here, and the map reads
 * it, so the map appears when the file becomes Ready without a reload.
 */
import { useEffect, useSyncExternalStore } from 'react';

const rows = new Map();        // uuid -> row
const listeners = new Set();

/** Make `row` the current view of its record for everyone using useRasterRow. */
export function publishRasterRow(row) {
  if (!row) return;
  rows.set(row.uuid, row);
  listeners.forEach((listener) => listener());
}

/** The last published row for `uuid`, or null. */
export function currentRasterRow(uuid) {
  return (uuid && rows.get(uuid)) || null;
}

/** Tests only: forget everything. */
export function resetRasterRows() {
  rows.clear();
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The current row for `uuid` (null until one is known). If nobody has
 * published one yet, `fetchRow(uuid)` is asked once, so the map also works
 * where no upload control is mounted.
 */
export function useRasterRow(uuid, fetchRow) {
  const row = useSyncExternalStore(subscribe, () => currentRasterRow(uuid));
  useEffect(() => {
    if (!uuid || !fetchRow || currentRasterRow(uuid)) return undefined;
    let cancelled = false;
    Promise.resolve(fetchRow(uuid))
      .then((fetched) => { if (!cancelled && fetched && !currentRasterRow(uuid)) publishRasterRow(fetched); })
      .catch(() => { /* the upload control reports read errors; the map just waits */ });
    return () => { cancelled = true; };
  }, [uuid, fetchRow]);
  return row;
}
