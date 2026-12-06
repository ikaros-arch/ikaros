/**
 * Rasters as switchable layers on one of the OpenLayers maps (#71).
 *
 * A map names what it shows (`scope`: a trench, a context or a photogrammetry
 * record) and hands over the ref holding its ol.Map. This hook finds the ready
 * rasters for that scope, and keeps one tile layer on the map for each raster
 * that is switched on.
 *
 * What is on to begin with follows the map's date (helpers/rasterLayers.js):
 * the newest orthophoto of the record itself and of its area, as of the day a
 * context was closed, or the latest. Moving the date (`dates.setIndex`, the
 * slider) chooses again for the new date; switches flipped by hand hold until
 * then. A level can be switched on or off as a whole (`toggleLevel`); one that
 * is on follows the date. Everything else is listed but not drawn: a trench
 * can have many rasters and each costs tile requests.
 *
 * useRasterSelection is the part with no map: which rasters there are, which
 * are on, the date. The 3D map (#83) uses it with Cesium layers of its own.
 *
 * Call useMapRasters AFTER the effect that creates the map, so the map exists when the
 * effects here first run. A map that is torn down and built again (the geometry editors,
 * #111) passes a null scope while it has no map and its scope once the new map exists;
 * the raster group is then built afresh on the new map, not left on the old one. The state it returns is what RasterLayersPanel
 * draws; it lives here, not in the panel, because the panel's popover is
 * unmounted whenever it is closed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LayerGroup from 'ol/layer/Group';

import { fetchMapRasters } from 'services/rasterLayers';
import { freshToken, rasterBaseUrl } from 'services/rasterUpload';
import { geometryExtent, tileErrorMessage } from 'helpers/raster';
import {
  defaultLevels, defaultShown, groupMapRasters, mapRasterOrder, mosaicLevels, periodEnd, rasterSteps, stepIndexFor,
} from 'helpers/rasterLayers';
import { createRasterLayer } from 'components/sheets/excavation/map/olSetup';

const defaultDeps = { fetchRasters: fetchMapRasters, getToken: freshToken, baseUrl: rasterBaseUrl };

/** Where the raster group goes among a map's layers: straight above the basemaps, under every data layer. */
export function indexAboveBasemaps(layers) {
  let index = 0;
  layers.forEach((layer, i) => {
    if (layer.get('title') === 'Basemaps' || layer.get('type') === 'base') index = i + 1;
  });
  return index;
}

export function useRasterSelection(scope, deps = defaultDeps) {
  const scopeKey = scope ? JSON.stringify([scope.parentMedia || null, scope.trench || null, scope.context || null, scope.area || null, scope.all === true]) : null;
  const [rows, setRows] = useState([]);
  const [shown, setShown] = useState(() => new Set());
  const [opacity, setOpacity] = useState(1);
  const [error, setError] = useState(null);
  const [step, setStep] = useState(null);   // the slider's stop, once it has been moved
  const [levels, setLevels] = useState(() => defaultLevels(scope));   // the levels that follow the date

  // Which rasters there are for this map. A new scope starts from its own date.
  useEffect(() => {
    setRows([]);
    setStep(null);
    setLevels(defaultLevels(scope));
    setError(null);
    if (!scopeKey) return undefined;
    let cancelled = false;
    Promise.resolve(deps.fetchRasters(scope))
      .then((found) => { if (!cancelled) setRows(found || []); })
      .catch(() => { if (!cancelled) setError('The rasters for this map could not be loaded.'); });
    return () => { cancelled = true; };
    // `scope` is covered by scopeKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, deps]);

  // `scope` is covered by scopeKey.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupMapRasters(rows, scope), [rows, scopeKey]);

  // The date the map shows, as a stop among the days its rasters were recorded.
  const steps = useMemo(() => rasterSteps(rows), [rows]);
  const asOf = periodEnd(scope?.period);
  const index = step !== null && step < steps.length ? step : stepIndexFor(steps, asOf);
  const shownAsOf = index >= 0 ? steps[index].at : null;

  // What is on for that date. Runs again when the date moves, not when a switch is flipped.
  // Nor when a level is switched: toggleLevel changes only that level.
  useEffect(() => {
    setShown(new Set(defaultShown(rows, levels, shownAsOf, mosaicLevels(scope))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, shownAsOf, scopeKey]);

  const toggle = useCallback((uuid, on) => {
    setError(null);
    setShown((earlier) => {
      const next = new Set(earlier);
      if (on) next.add(uuid); else next.delete(uuid);
      return next;
    });
  }, []);

  /** Switch a whole level on (as of the map's date) or off, leaving the other levels as they are. */
  const toggleLevel = useCallback((level, on) => {
    setError(null);
    setLevels((earlier) => (on ? [...new Set([...earlier, level])] : earlier.filter((l) => l !== level)));
    setShown((earlier) => {
      const next = new Set(earlier);
      rows.filter((row) => row.level === level).forEach((row) => next.delete(row.uuid));
      if (on) defaultShown(rows, [level], shownAsOf, mosaicLevels(scope)).forEach((uuid) => next.add(uuid));
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, shownAsOf, scopeKey]);

  const dates = useMemo(() => ({ steps, index, setIndex: setStep }), [steps, index]);

  return {
    rows, groups, shown, toggle, opacity, setOpacity, error, setError, dates, levels, toggleLevel, asOf: shownAsOf,
  };
}

/**
 * The rasters of `scope` on an OpenLayers map: useRasterSelection, plus one
 * tile layer per raster switched on and a way to move the view to one.
 */
export function useMapRasters(olMapRef, scope, deps = defaultDeps) {
  const selection = useRasterSelection(scope, deps);
  const { rows, shown, opacity, setError } = selection;
  const groupRef = useRef(null);
  const groupMapRef = useRef(null);      // the ol.Map the group was added to
  const layersRef = useRef(new Map());   // uuid -> layer

  // One layer on the map per raster switched on.
  useEffect(() => {
    const map = olMapRef.current;
    if (!map) return;
    // The map was replaced: the group and its layers belong to the old one.
    if (groupRef.current && groupMapRef.current !== map) {
      groupRef.current = null;
      layersRef.current = new Map();
    }
    const wanted = mapRasterOrder(rows.filter((row) => shown.has(row.uuid) && geometryExtent(row.geom)));
    if (!groupRef.current) {
      if (!wanted.length) return;
      groupRef.current = new LayerGroup({ title: 'Rasters', layers: [] });
      groupMapRef.current = map;
      map.getLayers().insertAt(indexAboveBasemaps(map.getLayers().getArray()), groupRef.current);
    }
    const layers = layersRef.current;
    const keep = new Set(wanted.map((row) => row.uuid));
    for (const [uuid, layer] of layers) {
      if (!keep.has(uuid)) {
        groupRef.current.getLayers().remove(layer);
        layers.delete(uuid);
      }
    }
    wanted.forEach((row) => {
      if (!layers.has(row.uuid)) {
        const layer = createRasterLayer(row, deps.getToken, {
          baseUrl: deps.baseUrl(),
          extent: geometryExtent(row.geom),
          title: row.title || row.identifier || 'Raster',
          onTileError: (status) => setError((earlier) => earlier || tileErrorMessage(status)),
        });
        layers.set(row.uuid, layer);
        groupRef.current.getLayers().push(layer);
      }
    });
    // Stacked by their place in the group, NOT by zIndex: a zIndex counts across
    // the whole map, so a second raster at 1 would cover every data layer left at 0.
    const stack = groupRef.current.getLayers();
    wanted.forEach((row, position) => {
      const layer = layers.get(row.uuid);
      if (stack.item(position) !== layer) {
        stack.remove(layer);
        stack.insertAt(position, layer);
      }
    });
  }, [rows, shown, deps, olMapRef]);

  useEffect(() => {
    if (groupRef.current) groupRef.current.setOpacity(opacity);
  }, [opacity, shown, rows]);

  // Nothing to take off the map at unmount: the map belongs to the same
  // component and is destroyed with it.

  /** Move the view to a raster (rasters can lie outside what the map is showing). */
  const zoomTo = useCallback((uuid) => {
    const map = olMapRef.current;
    const row = rows.find((r) => r.uuid === uuid);
    const extent = row && geometryExtent(row.geom);
    if (map && extent) map.getView().fit(extent, { padding: [24, 24, 24, 24], duration: 300 });
  }, [rows, olMapRef]);

  return { ...selection, zoomTo };
}
