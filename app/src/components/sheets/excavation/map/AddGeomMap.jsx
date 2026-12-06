/**
 * AddGeomMap.jsx
 *
 * Small OL-based geometry editor used in the "Add" flows
 * (NewContext / NewTrench / NewFind / NewBag / NewAsu / NewMedia). Replaces
 * the legacy Leaflet `EditMap` from `components/sheets/excavation/Map.jsx`.
 *
 * Responsibilities
 *   - Render an OpenLayers map centred on the site (EPSG:32635).
 *   - Let the user draw a single geometry of the requested type
 *     (Point / Polygon / LineString) and tweak vertices with Modify+Snap.
 *   - Capture GPS-fed vertices via the shared `GpsInfoBar` toolbar.
 *   - Type or paste coordinates (E/N/Z, Emlid copies, GeoJSON) through the
 *     shared `CoordinateEntry` panel (#111).
 *   - Raster backgrounds (#111): the record doesn't exist yet, so the map
 *     shows the rasters of what the form names — its parent context, else
 *     its trench and area, else its area (helpers/rasterLayers
 *     `newRecordRasterScope`).
 *   - Optionally show a background layer fetched from `staticTable`
 *     (matches the old `EditMap` `staticTable` prop).
 *   - Write the result back to `currData.geom` as a GeoJSON Geometry
 *     in EPSG:4326 (same as the Leaflet `EditMap` did).
 *
 * Props
 *   currData       — current row being edited.
 *   setCurrData    — setter.
 *   geomType       — 'Point' | 'Polygon' | 'LineString' (default 'Polygon').
 *   staticTable    — optional PostgREST endpoint for background features.
 *   mapName        — optional unique DOM id (when multiple maps on a page).
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { isMobile, isTablet } from 'react-device-detect';
import 'ol/ol.css';

import { Map, View, Feature } from 'ol';
import { Point, LineString, Polygon } from 'ol/geom';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import GeoJSON from 'ol/format/GeoJSON';
import Modify from 'ol/interaction/Modify';
import Snap from 'ol/interaction/Snap';
import { Style, Stroke, Fill, Circle as CircleStyle } from 'ol/style';
import * as proj from 'ol/proj';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import Typography from '@mui/material/Typography';
import Tooltip from '@mui/material/Tooltip';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import AddLocationAltIcon from '@mui/icons-material/AddLocationAlt';
import LayersIcon from '@mui/icons-material/Layers';

import { makeRequest } from 'services/query';
import {
  SITE_PROJECTION,
  SITE_CENTER_UTM,
  SITE_EXTENT,
  createBasemapLayers,
} from './olSetup';
import GpsInfoBar from './GpsInfoBar';
import CoordinateEntry from './CoordinateEntry';
import RasterLayersPanel from './RasterLayersPanel';
import { useMapRasters } from 'hooks/useMapRasters';
import { newRecordRasterScope } from 'helpers/rasterLayers';
import { useStore } from '@/stores/store';
import { collectZLines, withZ } from 'helpers/measure';
import {
  appendVertices, coordsToVertices, modeForType, verticesExtent, verticesToCoords,
} from 'helpers/coordinateEntry';

// ── GeoJSON formatters ──────────────────────────────────────────────────────
// Internally the map is in EPSG:32635. The DB stores geom in EPSG:4326
// (matches the convention used by the legacy Leaflet EditMap).
const geojson4326 = new GeoJSON({
  dataProjection:    'EPSG:4326',
  featureProjection: SITE_PROJECTION,
});
const geojson32635 = new GeoJSON({
  dataProjection:    SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

// ── Styles ──────────────────────────────────────────────────────────────────
const WORKING_STROKE = new Stroke({ color: '#f44336', width: 2.5 });
const WORKING_FILL   = new Fill({ color: 'rgba(244, 67, 54, 0.18)' });
const workingStyle = new Style({
  stroke: WORKING_STROKE,
  fill:   WORKING_FILL,
  image:  new CircleStyle({
    radius: 7,
    fill:   new Fill({ color: '#f44336' }),
    stroke: new Stroke({ color: '#fff', width: 2 }),
  }),
});
const backgroundStyle = new Style({
  stroke: new Stroke({ color: 'rgba(80,80,80,0.7)', width: 1 }),
  fill:   new Fill({ color: 'rgba(180,180,180,0.25)' }),
  image:  new CircleStyle({
    radius: 4,
    fill: new Fill({ color: 'rgba(120,120,120,0.6)' }),
  }),
});

// ── Helpers ─────────────────────────────────────────────────────────────────
/** Parse `currData.geom` (string or object) into a GeoJSON Geometry / FC. */
function parseGeom(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return null; }
  }
  return raw;
}

/** Extract a single Geometry from whatever shape was stored. */
function firstGeometry(g) {
  if (!g) return null;
  if (g.type === 'GeometryCollection') return g.geometries?.[0] ?? null;
  if (g.type === 'FeatureCollection')  return g.features?.[0]?.geometry ?? null;
  if (g.type === 'Feature')            return g.geometry ?? null;
  return g;
}

/** Wrap an OL geometry as a 4326 GeometryCollection (legacy storage format). */
function geomToStored(olGeom) {
  if (!olGeom) return null;
  const feature = new Feature(olGeom);
  const geojson = JSON.parse(geojson4326.writeFeature(feature));
  return {
    type: 'GeometryCollection',
    geometries: [geojson.geometry],
  };
}

// ── Z-restoration helpers ──────────────────────────────────────────────────
// OL's Modify+Snap interaction snaps in 2D and drops the Z coordinate from
// any vertex it touches (or inserts on a segment). The DB column is
// GeometryZ in EPSG:32635 — points without Z are useless for elevation
// analysis. After every modifyend we walk the working geometry and recover
// Z values from snap targets in the working & background sources
// (helpers/measure.js, shared with the map measuring tool).

/** Walk the geometry and return a new coordinate structure with Z filled in
 *  from snap targets wherever the existing Z is missing/NaN. Returns the same
 *  reference if nothing changed. */
function restoreZOnGeometry(geom, sources) {
  if (!geom) return geom;
  const zLines = collectZLines(sources);
  if (zLines.length === 0) return geom;

  const fix = (xyz) => withZ(xyz, zLines);

  const t = geom.getType();
  let changed = false;
  const map = (c) => {
    const out = fix(c);
    if (out !== c) changed = true;
    return out;
  };

  if (t === 'Point') {
    const next = fix(geom.getCoordinates());
    if (next !== geom.getCoordinates()) geom.setCoordinates(next);
    return geom;
  }
  if (t === 'LineString' || t === 'MultiPoint') {
    const coords = geom.getCoordinates().map(map);
    if (changed) geom.setCoordinates(coords);
    return geom;
  }
  if (t === 'Polygon' || t === 'MultiLineString') {
    const coords = geom.getCoordinates().map(ring => ring.map(map));
    if (changed) geom.setCoordinates(coords);
    return geom;
  }
  if (t === 'MultiPolygon') {
    const coords = geom.getCoordinates().map(poly => poly.map(ring => ring.map(map)));
    if (changed) geom.setCoordinates(coords);
    return geom;
  }
  return geom;
}

// ── Component ───────────────────────────────────────────────────────────────
const AddGeomMap = ({
  currData,
  setCurrData,
  geomType = 'Polygon',
  staticTable,
  mapName,
}) => {
  const mapElId = mapName || 'add-geom-map';
  const containerRef = useRef(null);
  const olMapRef     = useRef(null);
  const workingSrcRef = useRef(null);
  const backgroundSrcRef = useRef(null);
  const drawRef      = useRef(null);
  const modifyRef    = useRef(null);
  const snapRef      = useRef(null);

  const [hasFeature, setHasFeature] = useState(false);

  // Typed / pasted coordinates (#111). The panel enforces E, N and Z —
  // contexts/bags/finds are always 3D.
  const [showManualEntry, setShowManualEntry] = useState(false);
  const entryMode = modeForType(geomType) ?? 'polygon';

  // Compact 2x2 layout on phones (portrait), single row otherwise.
  const phone = isMobile && !isTablet;

  // ── Push the working feature back into currData.geom ───────────────────
  const syncToCurrData = useCallback(() => {
    if (!workingSrcRef.current) return;
    const feats = workingSrcRef.current.getFeatures();
    const stored = feats.length === 0 ? null : geomToStored(feats[0].getGeometry());
    setHasFeature(feats.length > 0);
    setCurrData(prev => ({ ...(prev || {}), geom: stored }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Initialise map once ─────────────────────────────────────────────────
  useEffect(() => {
    if (olMapRef.current || !containerRef.current) return;

    workingSrcRef.current = new VectorSource();
    backgroundSrcRef.current = new VectorSource();

    // Pre-populate from existing geom on the row (re-edit / pre-fill case)
    const existing = firstGeometry(parseGeom(currData?.geom));
    if (existing) {
      try {
        const feat = geojson4326.readFeature({ type: 'Feature', properties: {}, geometry: existing });
        workingSrcRef.current.addFeature(feat);
        setHasFeature(true);
      } catch (e) {
        console.warn('AddGeomMap: failed to load existing geom', e);
      }
    }

    const workingLayer = new VectorLayer({
      source: workingSrcRef.current,
      style: workingStyle,
    });
    const backgroundLayer = new VectorLayer({
      source: backgroundSrcRef.current,
      style: backgroundStyle,
    });

    const map = new Map({
      target: containerRef.current,
      layers: [...createBasemapLayers(), backgroundLayer, workingLayer],
      view: new View({
        projection: SITE_PROJECTION,
        center:     SITE_CENTER_UTM,
        zoom:       18,
        extent:     SITE_EXTENT,
      }),
    });
    olMapRef.current = map;

    // React to source mutations (draw end, modify end, vertex add)
    workingSrcRef.current.on('addfeature', syncToCurrData);
    workingSrcRef.current.on('removefeature', syncToCurrData);
    workingSrcRef.current.on('changefeature', syncToCurrData);

    // Always have Modify+Snap available so direct vertex drag works once a
    // feature exists. The Draw interaction is toggled by `mode`.
    modifyRef.current = new Modify({ source: workingSrcRef.current });
    snapRef.current   = new Snap({   source: workingSrcRef.current });
    map.addInteraction(modifyRef.current);
    map.addInteraction(snapRef.current);

    // After every modify operation, restore Z values for any vertex that
    // Modify+Snap stripped to 2D. Z is recovered from the closest vertex
    // (or interpolated along the closest segment) in the working geometry
    // itself or in the background reference layer.
    modifyRef.current.on('modifyend', () => {
      const feats = workingSrcRef.current?.getFeatures() ?? [];
      if (feats.length === 0) return;
      const geom = feats[0].getGeometry();
      restoreZOnGeometry(geom, [workingSrcRef.current, backgroundSrcRef.current]);
      feats[0].changed();
    });

    // Fit to existing or trench background if present (after first paint)
    setTimeout(() => {
      const src = workingSrcRef.current;
      if (src && src.getFeatures().length > 0) {
        const ext = src.getExtent();
        if (ext && ext.every(Number.isFinite)) {
          map.getView().fit(ext, { padding: [30, 30, 30, 30], maxZoom: 21 });
        }
      }
    }, 0);

    return () => {
      if (olMapRef.current) {
        olMapRef.current.setTarget(null);
        olMapRef.current = null;
      }
      workingSrcRef.current = null;
      backgroundSrcRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Raster backgrounds (#111) ───────────────────────────────────────────
  // After the effect above, so the map exists when the hook's effects run.
  const trenches = useStore(state => state.trenches);
  const [layersAnchor, setLayersAnchor] = useState(null);
  const scopeTrench = currData?.trench ?? null;
  const scopeArea = currData?.area ?? null;
  const scopeContext = currData?.parent_context ?? null;
  const rasterScope = useMemo(
    () => newRecordRasterScope({ trench: scopeTrench, area: scopeArea, parent_context: scopeContext }, trenches),
    [scopeTrench, scopeArea, scopeContext, trenches],
  );
  const rasters = useMapRasters(olMapRef, rasterScope);

  // ── Geometry editing strategy ───────────────────────────────────────────
  // Free-hand mouse drawing is intentionally disabled: contexts, bags and
  // finds are 3D and must come from GPS or typed / pasted coordinates. Modify+Snap stays on at all times so the user
  // can drag captured vertices to fine-tune.

  // ── Optional background layer from a static table ───────────────────────
  useEffect(() => {
    if (!staticTable || !backgroundSrcRef.current) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await makeRequest('get', staticTable, {}, {});
        if (cancelled || !backgroundSrcRef.current) return;
        backgroundSrcRef.current.clear();
        (rows || []).forEach(row => {
          const g = firstGeometry(parseGeom(row.geom));
          if (!g) return;
          try {
            const feat = geojson4326.readFeature({
              type: 'Feature',
              properties: { uuid: row.uuid, identifier: row.identifier },
              geometry: g,
            });
            backgroundSrcRef.current.addFeature(feat);
          } catch { /* ignore bad rows */ }
        });
      } catch (e) {
        console.warn('AddGeomMap: failed to load static background', e);
      }
    })();
    return () => { cancelled = true; };
  }, [staticTable]);

  // ── GPS capture → append vertex / set point ─────────────────────────────
  const handleGpsCapture = useCallback((point) => {
    if (!workingSrcRef.current || !point?.utmX || !point?.utmY) return;
    // Always include Z when the GPS fix has an MSL altitude so the resulting
    // 3D geometry can be stored as GeometryZ (matches the manual UTM entry).
    const xyz = Number.isFinite(point?.altMsl)
      ? [point.utmX, point.utmY, point.altMsl]
      : [point.utmX, point.utmY];
    const xy = xyz;

    let feats = workingSrcRef.current.getFeatures();

    // Point: always replace with the captured location
    if (geomType === 'Point') {
      workingSrcRef.current.clear();
      const f = new Feature(new Point(xy));
      workingSrcRef.current.addFeature(f);
      return;
    }

    // Polygon / LineString: append vertex to existing geometry, or seed one
    if (feats.length === 0) {
      // Need ≥2 vertices for a valid LineString and ≥3 for a Polygon, but
      // OL is happy to keep a 1-vertex LineString around as long as we keep
      // appending. Start with a degenerate two-vertex line and let the user
      // (or another GPS capture) extend it.
      const geom = geomType === 'LineString'
        ? new LineString([xy, xy])
        : new Polygon([[xy, xy, xy, xy]]);
      const f = new Feature(geom);
      workingSrcRef.current.addFeature(f);
      return;
    }

    const feat = feats[0];
    const geom = feat.getGeometry();
    if (geom instanceof LineString) {
      const coords = geom.getCoordinates();
      coords.push(xy);
      geom.setCoordinates(coords);
      feat.changed();
    } else if (geom instanceof Polygon) {
      const rings = geom.getCoordinates();
      const ring = rings[0] || [];
      // Insert the new vertex before the closing-ring repeat
      const closed = ring.length >= 2
        && ring[0][0] === ring[ring.length - 1][0]
        && ring[0][1] === ring[ring.length - 1][1];
      if (closed) {
        ring.splice(ring.length - 1, 0, xy);
      } else {
        ring.push(xy);
      }
      geom.setCoordinates([ring, ...rings.slice(1)]);
      feat.changed();
    }
  }, [geomType]);

  // ── Toolbar actions ─────────────────────────────────────────────────────
  const handleClear = () => {
    workingSrcRef.current?.clear();
  };

  // ── Typed / pasted coordinates (#111) ──────────────────────────────────
  // The working feature is rebuilt from a vertex list; the source events
  // then sync it into currData.geom like any other edit.
  const currentVertices = () => {
    const geom = workingSrcRef.current?.getFeatures()[0]?.getGeometry();
    return geom ? coordsToVertices(geom.getType(), geom.getCoordinates()) : [];
  };

  const showVertices = (vertices) => {
    const src = workingSrcRef.current;
    if (!src) return;
    const coords = verticesToCoords(entryMode, vertices);
    src.clear();
    if (!coords) return;
    const geom = entryMode === 'point' ? new Point(coords)
      : entryMode === 'line' ? new LineString(coords)
      : new Polygon(coords);
    src.addFeature(new Feature(geom));
    const ext = verticesExtent(vertices);
    if (ext) olMapRef.current?.getView()?.fit(ext, { padding: [30, 30, 30, 30], maxZoom: 21, duration: 300 });
  };

  const handleCoordsAdd = (added) => showVertices(appendVertices(entryMode, currentVertices(), added));
  const handleCoordsReplace = ({ vertices }) => showVertices(vertices);

  const handleUndoLastVertex = () => {
    const feats = workingSrcRef.current?.getFeatures() ?? [];
    if (feats.length === 0) return;
    const feat = feats[0];
    const geom = feat.getGeometry();
    if (geom instanceof LineString) {
      const c = geom.getCoordinates();
      if (c.length <= 1) { workingSrcRef.current.clear(); return; }
      geom.setCoordinates(c.slice(0, -1));
      feat.changed();
    } else if (geom instanceof Polygon) {
      const rings = geom.getCoordinates();
      const ring = rings[0] || [];
      // Drop the last non-closing vertex
      const closed = ring.length >= 2
        && ring[0][0] === ring[ring.length - 1][0]
        && ring[0][1] === ring[ring.length - 1][1];
      const stripped = closed ? ring.slice(0, -1) : ring;
      if (stripped.length <= 1) { workingSrcRef.current.clear(); return; }
      const next = stripped.slice(0, -1);
      geom.setCoordinates([next, ...rings.slice(1)]);
      feat.changed();
    } else if (geom instanceof Point) {
      workingSrcRef.current.clear();
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 360 }}>
      <GpsInfoBar onCapture={handleGpsCapture} />
      <Box
        sx={{
          p: 1,
          borderBottom: '1px solid',
          borderColor: 'divider',
          display: 'grid',
          // 2x2 on phone portrait, single row otherwise.
          gridTemplateColumns: phone ? '1fr 1fr' : 'repeat(2, 1fr)',
          gridAutoFlow: phone ? 'row' : 'column',
          gridAutoColumns: phone ? undefined : '1fr',
          gap: 1,
        }}
      >
        <Tooltip title="Remove the last vertex captured">
          <span style={{ display: 'block' }}>
            <Button
              fullWidth
              size="large"
              variant="outlined"
              startIcon={<UndoIcon />}
              disabled={!hasFeature}
              onClick={handleUndoLastVertex}
              sx={{ minHeight: 56, fontSize: '1rem' }}
            >
              Undo vertex
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="Discard the geometry and start over">
          <span style={{ display: 'block' }}>
            <Button
              fullWidth
              size="large"
              color="error"
              variant="outlined"
              startIcon={<DeleteOutlineIcon />}
              disabled={!hasFeature}
              onClick={handleClear}
              sx={{ minHeight: 56, fontSize: '1rem' }}
            >
              Clear
            </Button>
          </span>
        </Tooltip>
      </Box>
      {!showManualEntry && (
        <Box sx={{ p: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Button
            fullWidth={phone}
            variant="outlined"
            size="large"
            startIcon={<AddLocationAltIcon />}
            onClick={() => setShowManualEntry(true)}
            sx={{ minHeight: 48 }}
          >
            Enter or paste coordinates
          </Button>
        </Box>
      )}
      {showManualEntry && (
        <Box sx={{ borderBottom: '1px solid', borderColor: 'divider' }}>
          <CoordinateEntry
            mode={entryMode}
            onAdd={handleCoordsAdd}
            onReplace={handleCoordsReplace}
            compact={phone}
          />
          <Box sx={{ px: 1, pb: 1 }}>
            <Button variant="text" size="small" onClick={() => setShowManualEntry(false)}>
              Close
            </Button>
          </Box>
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 320, width: '100%', position: 'relative' }}>
        <Box
          id={mapElId}
          ref={containerRef}
          sx={{ position: 'absolute', inset: 0 }}
        />
        <Tooltip title="Raster backgrounds">
          <IconButton
            size="small"
            aria-label="Raster backgrounds"
            onClick={(e) => setLayersAnchor(e.currentTarget)}
            sx={{
              position: 'absolute', top: 8, right: 8, zIndex: 1,
              bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' },
            }}
          >
            <LayersIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
      <Popover
        open={Boolean(layersAnchor)}
        anchorEl={layersAnchor}
        onClose={() => setLayersAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 1.5, minWidth: 220 }}>
          <RasterLayersPanel rasters={rasters} />
          {!rasters.groups.length && !rasters.error && (
            <Typography variant="body2" color="text.secondary">
              {rasterScope ? 'No rasters here yet.' : 'Choose a trench or area first to see its rasters.'}
            </Typography>
          )}
        </Box>
      </Popover>
    </Box>
  );
};

export default AddGeomMap;
