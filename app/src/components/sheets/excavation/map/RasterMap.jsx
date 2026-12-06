/**
 * RasterMap.jsx
 *
 * The map on a raster record (#70): the record's own file, drawn from its
 * tiles over a basemap and fitted to its footprint. For those who may edit
 * the record it also holds the crop tool (#84): draw an outline, and from then
 * on only what is inside it is served, on every map. The outline is stored on
 * the record; the ingest worker cuts the served file from the untouched
 * upload, so a crop can always be redrawn or removed.
 *
 * What to draw and how is decided in helpers/raster.js from the record; the
 * layer is olSetup.createRasterLayer. This component holds the OpenLayers map,
 * the controls (opacity, for a DEM how to draw it, the crop tool) and the
 * message shown in place of a map while there is nothing to show. What makes
 * an outline usable is in helpers/rasterCrop.js.
 *
 * The record comes from useRasterRow, not from the page's `currData`: status,
 * footprint and metadata are written by the pipeline after the page loaded.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import 'ol/ol.css';
import './olTouch.css';

import { Map, View } from 'ol';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import GeoJSON from 'ol/format/GeoJSON';
import Feature from 'ol/Feature';
import Polygon from 'ol/geom/Polygon';
import { Draw, Modify, Snap } from 'ol/interaction';
import { Fill, Stroke, Style } from 'ol/style';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Slider from '@mui/material/Slider';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';

import { ScrollSheet } from 'components/layout/Sheets';
import { publishRasterRow, useRasterRow } from 'hooks/useRasterRow';
import {
  fetchRasterClip, fetchRasterRow, freshToken, rasterBaseUrl, saveRasterClip,
} from 'services/rasterUpload';
import { watchRaster } from 'helpers/rasterUpload';
import { clipEwkt, clipPolygonsFromGeoJSON, clipProblem } from 'helpers/rasterCrop';
import {
  geometryExtent, rasterMapState, renderModes, tileErrorMessage,
} from 'helpers/raster';
import { SITE_PROJECTION, SITE_CENTER_UTM, createBasemapLayers, createRasterLayer } from './olSetup';

const geojsonFormat = new GeoJSON({ dataProjection: SITE_PROJECTION, featureProjection: SITE_PROJECTION });

// The footprint: where the file has data. Thin, so it does not hide the edge it marks.
const outlineStyle = new Style({ stroke: new Stroke({ color: '#d81b60', width: 1.5, lineDash: [6, 4] }) });

// The crop outline while it is being drawn: solid and filled faintly, to tell it from the footprint.
const cropStyle = new Style({
  stroke: new Stroke({ color: '#00acc1', width: 2.5 }),
  fill: new Fill({ color: 'rgba(0, 172, 193, 0.12)' }),
});

const defaultDeps = {
  fetchRow: fetchRasterRow, getToken: freshToken, baseUrl: rasterBaseUrl,
  fetchClip: fetchRasterClip, saveClip: saveRasterClip,
};
const NO_CLIP = { available: false, clip: null };

const RasterMap = ({ uuid, canEdit = false, deps = defaultDeps }) => {
  const row = useRasterRow(uuid, deps.fetchRow);
  const state = rasterMapState(row);

  const mapRef = useRef(null);
  const rasterExtentRef = useRef(null);
  const olMapRef = useRef(null);
  const rasterLayerRef = useRef(null);
  const outlineSrcRef = useRef(new VectorSource());
  const cropSrcRef = useRef(new VectorSource());
  const followRef = useRef(null);   // the watch started after a crop was saved

  // -- crop (#84) -----------------------------------------------------------
  const [clipInfo, setClipInfo] = useState(NO_CLIP);
  const [cropping, setCropping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cropError, setCropError] = useState(null);
  const status = row?.status_text_value ?? null;
  const stamp = row?.updated_at ?? null;

  // The stored outline, read again whenever the record changes. Only for those
  // who may edit: nobody else is offered the tool.
  useEffect(() => {
    setClipInfo(NO_CLIP);
    if (!uuid || !canEdit || !deps.fetchClip) return undefined;
    let cancelled = false;
    Promise.resolve(deps.fetchClip(uuid))
      .then((found) => { if (!cancelled && found) setClipInfo(found); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [uuid, canEdit, deps, status, stamp]);

  useEffect(() => () => followRef.current?.abort(), []);

  const canCrop = canEdit && clipInfo.available;
  const hasClip = Boolean(clipInfo.clip);

  const stopCropping = useCallback(() => {
    cropSrcRef.current.clear();
    setCropping(false);
    setCropError(null);
  }, []);

  const startCropping = () => {
    cropSrcRef.current.clear();
    clipPolygonsFromGeoJSON(clipInfo.clip)
      .forEach((polygon) => cropSrcRef.current.addFeature(new Feature(new Polygon(polygon))));
    setCropError(null);
    setCropping(true);
  };

  // Store an outline (or none), then follow the record while the worker cuts the file again.
  const storeClip = async (value) => {
    setSaving(true);
    setCropError(null);
    try {
      await deps.saveClip(uuid, value);
      stopCropping();
      followRef.current?.abort();
      followRef.current = new AbortController();
      watchRaster({ fetchRow: () => deps.fetchRow(uuid), onChange: publishRasterRow, signal: followRef.current.signal });
    } catch (error) {
      // PostgREST puts the database's own reason (a refused outline, no permission) in the body.
      setCropError(`The crop could not be saved. ${error?.response?.data?.message || error?.message || ''}`.trim());
    } finally {
      setSaving(false);
    }
  };

  const saveCrop = () => {
    const polygons = cropSrcRef.current.getFeatures().map((feature) => feature.getGeometry().getCoordinates());
    // With a crop in place the map shows only the cropped part, and the new outline
    // may lie beyond it: whether it meets the raster is then for the worker to say.
    const problem = clipProblem(polygons, hasClip ? null : rasterExtentRef.current);
    if (problem) setCropError(problem);
    else storeClip(clipEwkt(polygons));
  };

  const modes = useMemo(() => renderModes(row), [row]);
  const [mode, setMode] = useState(null);
  const [opacity, setOpacity] = useState(1);
  const [tileError, setTileError] = useState(null);
  const activeMode = modes.some((m) => m.key === mode) ? mode : modes[0].key;

  // What the layer depends on, as one value: a new file (or a new footprint
  // for it) rebuilds the layer; an unrelated change to the record does not.
  const extent = useMemo(() => (state.ready ? geometryExtent(row.geom) : null), [state.ready, row?.geom]);
  rasterExtentRef.current = extent;
  const layerKey = state.ready
    ? [uuid, activeMode, JSON.stringify(row.file_metadata ?? null), extent.join(',')].join('|')
    : null;

  // The map itself, once the container is on the page (it is not while a message is shown instead).
  useEffect(() => {
    if (!state.ready || olMapRef.current || !mapRef.current) return undefined;
    olMapRef.current = new Map({
      target: mapRef.current,
      layers: [
        ...createBasemapLayers(),
        new VectorLayer({ title: 'Footprint', source: outlineSrcRef.current, style: outlineStyle, zIndex: 20 }),
        new VectorLayer({ title: 'Crop outline', source: cropSrcRef.current, style: cropStyle, zIndex: 30 }),
      ],
      // No extent limit, unlike the site maps: a raster is shown wherever its file says it is.
      view: new View({ projection: SITE_PROJECTION, center: SITE_CENTER_UTM, zoom: 16 }),
    });
    return () => {
      olMapRef.current.setTarget(null);
      olMapRef.current = null;
      rasterLayerRef.current = null;
    };
  }, [state.ready]);

  // The raster layer and footprint, rebuilt when the file or the way of drawing it changes.
  useEffect(() => {
    const map = olMapRef.current;
    if (!map || !layerKey) return undefined;
    setTileError(null);
    let reported = false;
    const layer = createRasterLayer(row, deps.getToken, {
      baseUrl: deps.baseUrl(),
      mode: activeMode,
      extent,
      // One message for the layer, not one per failed tile.
      onTileError: (status) => {
        if (reported) return;
        reported = true;
        setTileError(tileErrorMessage(status));
      },
    });
    layer.setZIndex(10);
    map.addLayer(layer);
    rasterLayerRef.current = layer;

    outlineSrcRef.current.clear();
    try {
      outlineSrcRef.current.addFeature(geojsonFormat.readFeature({
        type: 'Feature',
        geometry: typeof row.geom === 'string' ? JSON.parse(row.geom) : row.geom,
        properties: {},
      }));
    } catch (error) {
      console.warn('RasterMap: could not read the footprint', error);
    }
    return () => {
      map.removeLayer(layer);
      if (rasterLayerRef.current === layer) rasterLayerRef.current = null;
    };
    // Opacity is set by the effect further down, which also runs for a new layer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerKey]);

  // Fit to the raster when it (or its footprint) changes, not when only the drawing mode does.
  const fitKey = extent ? `${uuid}|${extent.join(',')}` : null;
  useEffect(() => {
    const map = olMapRef.current;
    if (!map || !extent) return;
    map.updateSize();
    map.getView().fit(extent, { padding: [24, 24, 24, 24] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  useEffect(() => {
    if (rasterLayerRef.current) rasterLayerRef.current.setOpacity(opacity);
  }, [opacity, layerKey]);

  // The drawing tools, for as long as an outline is being drawn. A map that
  // gives way to a message (the file is being cut again) ends the drawing.
  useEffect(() => {
    if (!state.ready) {
      if (cropping) stopCropping();
      return undefined;
    }
    const map = olMapRef.current;
    if (!map || !cropping) return undefined;
    const tools = [
      new Draw({ source: cropSrcRef.current, type: 'Polygon' }),
      new Modify({ source: cropSrcRef.current }),
      new Snap({ source: cropSrcRef.current }),
    ];
    tools.forEach((tool) => map.addInteraction(tool));
    return () => tools.forEach((tool) => map.removeInteraction(tool));
  }, [cropping, state.ready, stopCropping]);

  return (
    <ScrollSheet id="map" scrollable>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
        {!state.ready && (
          <Box sx={{ p: 2 }}>
            <Alert severity={state.severity}>{state.message}</Alert>
            {/* A crop that left nothing to show cannot be redrawn without a map: let it be removed. */}
            {canCrop && hasClip && status === 'failed' && (
              <Button sx={{ mt: 1 }} size="small" variant="outlined" color="warning" disabled={saving} onClick={() => storeClip(null)}>
                Remove crop
              </Button>
            )}
            {cropError && <Alert severity="error" sx={{ mt: 1 }}>{cropError}</Alert>}
          </Box>
        )}
        {state.ready && (
          <>
            {tileError && <Alert severity="warning" sx={{ borderRadius: 0 }}>{tileError}</Alert>}
            <Box
              className="ol-map-touch-overlay"
              sx={{
                position: 'absolute', top: tileError ? 56 : 8, right: 8, zIndex: 5, p: 1, width: 220,
                bgcolor: 'background.paper', borderRadius: 1, boxShadow: 1,
              }}
            >
              <Typography variant="caption" id="raster-opacity-label">Opacity</Typography>
              <Slider
                size="small" min={0} max={1} step={0.05} value={opacity}
                onChange={(_, value) => setOpacity(value)}
                aria-labelledby="raster-opacity-label"
              />
              {modes.length > 1 && (
                <ToggleButtonGroup
                  size="small" exclusive fullWidth value={activeMode} aria-label="How to draw the raster"
                  onChange={(_, value) => { if (value) setMode(value); }}
                >
                  {modes.map((m) => (
                    <ToggleButton key={m.key} value={m.key} sx={{ textTransform: 'none', lineHeight: 1.2 }}>{m.label}</ToggleButton>
                  ))}
                </ToggleButtonGroup>
              )}
              {canCrop && !cropping && (
                <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                  <Button size="small" variant="outlined" disabled={saving} onClick={startCropping}>
                    {hasClip ? 'Change crop' : 'Crop'}
                  </Button>
                  {hasClip && (
                    <Button size="small" color="warning" disabled={saving} onClick={() => storeClip(null)}>Remove crop</Button>
                  )}
                </Stack>
              )}
              {cropping && (
                <Box sx={{ mt: 1 }}>
                  <Typography variant="caption" sx={{ display: 'block', lineHeight: 1.3, mb: 0.5 }}>
                    Click around the part to keep; double-click to finish. Drag a point to move it.
                    Only what is inside the outline will show on the maps. The uploaded file is not changed.
                    {hasClip && ' The outline may reach beyond what is shown now: the file is cut from the upload again.'}
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                    <Button size="small" variant="contained" disabled={saving} onClick={saveCrop}>Save crop</Button>
                    <Button size="small" disabled={saving} onClick={() => { cropSrcRef.current.clear(); setCropError(null); }}>Clear</Button>
                    <Button size="small" disabled={saving} onClick={stopCropping}>Cancel</Button>
                  </Stack>
                </Box>
              )}
              {cropError && <Alert severity="error" sx={{ mt: 1, py: 0 }}>{cropError}</Alert>}
            </Box>
            <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
              <div ref={mapRef} data-testid="raster-map" style={{ width: '100%', height: '100%' }} />
            </div>
          </>
        )}
      </div>
    </ScrollSheet>
  );
};

RasterMap.propTypes = {
  uuid: PropTypes.string,
  canEdit: PropTypes.bool,
  deps: PropTypes.shape({
    fetchRow: PropTypes.func, getToken: PropTypes.func, baseUrl: PropTypes.func,
    fetchClip: PropTypes.func, saveClip: PropTypes.func,
  }),
};

export default RasterMap;
