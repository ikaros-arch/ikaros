/**
 * GeoEditMode.jsx
 *
 * Full-screen OpenLayers dialog for creating, editing and duplicating
 * context geometries. Mirrors the UX of GeoCaptureMode but for 2D:
 *
 *   - Mode 'add':       start from a blank canvas, draw a new geometry by
 *                       clicking on the map, capturing the current GPS fix,
 *                       or typing / pasting coordinates (#111).
 *   - Mode 'edit':      load the source geometry and move/snap its vertices
 *                       using OL Modify (mode is locked to that geometry's
 *                       type; new vertices can still be appended).
 *   - Mode 'duplicate': same as edit, but saves a new row (and pre-fills the
 *                       metadata form from the source row).
 *
 * Vertices are the single source of truth ({x,y,z} in EPSG:32635). The
 * working OL feature is rebuilt from the vertices array whenever it changes.
 * This keeps the GPS-capture path identical to GeoCaptureMode.
 *
 * Each vertex also carries `src`, how it was added (gnss / drawn / typed /
 * pasted; a moved vertex becomes drawn). Vertices loaded for edit/duplicate
 * take the source geometry's recorded geometry_source. The geometry's own
 * source is derived from them on save (helpers/geometrySource.js, #111).
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { isMobile, isTablet } from 'react-device-detect';
import 'ol/ol.css';

// OpenLayers' Map as OlMap: `Map` stays JavaScript's (the DEM heights are keyed in one).
import { Map as OlMap, View, Feature } from 'ol';
import { Point, LineString, Polygon } from 'ol/geom';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import GeoJSON from 'ol/format/GeoJSON';
import Modify from 'ol/interaction/Modify';
import Snap from 'ol/interaction/Snap';
import { Style, Stroke, Fill, Circle as CircleStyle, Text } from 'ol/style';

import Alert from '@mui/material/Alert';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import IconButton from '@mui/material/IconButton';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import FormControlLabel from '@mui/material/FormControlLabel';
import Popover from '@mui/material/Popover';
import Switch from '@mui/material/Switch';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';

import AddLocationAltIcon from '@mui/icons-material/AddLocationAlt';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import TouchAppIcon from '@mui/icons-material/TouchApp';
import LayersIcon from '@mui/icons-material/Layers';
import UndoIcon from '@mui/icons-material/Undo';
import GpsFixedIcon from '@mui/icons-material/GpsFixed';
import KeyboardIcon from '@mui/icons-material/Keyboard';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';

import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import {
  SITE_PROJECTION,
  SITE_CENTER_UTM,
  SITE_EXTENT,
  createBasemapLayers,
} from './olSetup';
import { contextFeatureStyle } from './styles';
import CoordinateEntry from './CoordinateEntry';
import { appendVertices, verticesExtent } from 'helpers/coordinateEntry';
import { editVertex, missingZIndexes, reconcileModified } from 'helpers/vertexEdit';
import { demHeightAt, demHeightsForMissing, shownDems } from 'helpers/demHeight';
import { makeDemHeightLoader } from './demHeights';
import { freshToken, rasterBaseUrl } from 'services/rasterUpload';
import { transform } from 'ol/proj';
import { zAt } from 'helpers/measure';
import VertexList from './VertexList';
import RasterLayersPanel from './RasterLayersPanel';
import { useMapRasters } from 'hooks/useMapRasters';
import {
  GEOMETRY_SOURCE, deriveGeometrySource, sourceLabel, sourceTermUuid, sourceTextValue,
  tagUnknownVertices,
} from 'helpers/geometrySource';
import {
  FIX_STATUS_COLORS,
  MIN_VERTICES,
  buildWkt,
  pathLengthM,
  inferParentType,
  useParentOptions,
  useGeometrySave,
  GeometryMetadataDialog,
} from './geometryEditShared';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const geojsonFormat = new GeoJSON({
  dataProjection:    SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

/** Build an OL geometry from a vertices array + mode. */
function verticesToGeom(mode, vertices) {
  if (vertices.length === 0) return null;
  const coords2d = vertices.map(v => [v.x, v.y]);
  if (mode === 'point') return new Point(coords2d[0]);
  if (mode === 'line' && coords2d.length >= 2) return new LineString(coords2d);
  if (mode === 'polygon' && coords2d.length >= 3) {
    // Close the ring
    return new Polygon([[...coords2d, coords2d[0]]]);
  }
  // Not yet a valid geometry — render as a polyline preview
  if (coords2d.length >= 2) return new LineString(coords2d);
  return new Point(coords2d[0]);
}

/**
 * Convert a GeoJSON geometry (as returned by api.geom_contexts) into a
 * { mode, vertices: [{x,y,z}] } pair we can edit.
 *
 * Supports Point / LineString / Polygon (first ring only). Multipart
 * geometries collapse to their first part.
 */
function geomToVertices(geom) {
  if (!geom) return { mode: 'polygon', vertices: [] };
  let coords = geom.coordinates;
  let mode = 'polygon';
  switch (geom.type) {
    case 'Point':           mode = 'point';   coords = [coords]; break;
    case 'MultiPoint':      mode = 'point';   coords = [coords[0]]; break;
    case 'LineString':      mode = 'line';    break;
    case 'MultiLineString': mode = 'line';    coords = coords[0]; break;
    case 'Polygon':         mode = 'polygon'; coords = coords[0]; break;
    case 'MultiPolygon':    mode = 'polygon'; coords = coords[0][0]; break;
    default: return { mode: 'polygon', vertices: [] };
  }
  // Drop the closing repeat for polygons (we add it back on save)
  if (mode === 'polygon' && coords.length >= 2) {
    const first = coords[0], last = coords[coords.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) coords = coords.slice(0, -1);
  }
  const vertices = coords.map(c => ({
    x: c[0],
    y: c[1],
    z: Number.isFinite(c[2]) ? c[2] : null,
  }));
  return { mode, vertices };
}

// Shown when heights are asked of a DEM but none is switched on (#111).
const NO_DEM = {
  severity: 'info',
  text: 'Switch on a DEM in the raster panel (layers button) to take heights from it.',
};

// Drawing styles for the working feature
const WORKING_STROKE = new Stroke({ color: '#f44336', width: 2.5 });
const WORKING_FILL   = new Fill({ color: 'rgba(244, 67, 54, 0.18)' });

const workingPolyStyle = new Style({ stroke: WORKING_STROKE, fill: WORKING_FILL });
const workingLineStyle = new Style({ stroke: WORKING_STROKE });
const workingPointStyle = new Style({
  image: new CircleStyle({
    radius: 6,
    fill: new Fill({ color: '#f44336' }),
    stroke: new Stroke({ color: '#fff', width: 2 }),
  }),
});

function workingStyle(feature) {
  const g = feature.getGeometry();
  if (!g) return workingPointStyle;
  const t = g.getType();
  if (t === 'Polygon')    return workingPolyStyle;
  if (t === 'LineString') return workingLineStyle;
  return workingPointStyle;
}

/** Style numbered vertex handles; orange where the elevation is missing. */
function vertexStyle(feature) {
  const i = feature.get('vertexIndex');
  return new Style({
    image: new CircleStyle({
      radius: 7,
      fill: new Fill({ color: feature.get('missingZ') ? '#ff9800' : '#f44336' }),
      stroke: new Stroke({ color: '#fff', width: 2 }),
    }),
    text: new Text({
      text: String((i ?? 0) + 1),
      font: 'bold 11px sans-serif',
      fill: new Fill({ color: '#fff' }),
      stroke: new Stroke({ color: '#000', width: 2 }),
      offsetY: -14,
    }),
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function GeoEditMode({
  open,
  onClose,
  onSaved,
  currData,
  currentFix,
  mode = 'add',          // 'add' | 'edit' | 'duplicate'
  sourceRow = null,      // geom_contexts row when editing/duplicating
}) {
  const terms = useStore(state => state.terms);

  // ── DOM / OL refs ─────────────────────────────────────────────────────
  const mapContainerRef = useRef(null);
  const olMapRef        = useRef(null);
  const referenceSrcRef = useRef(null);   // existing context geometries (grey)
  const workingSrcRef   = useRef(null);   // the edit/draw feature (red)
  const vertexSrcRef    = useRef(null);   // numbered vertex handles
  const modifyRef       = useRef(null);
  const snapRef         = useRef(null);
  const clickKeyRef     = useRef(null);   // OL event listener key

  // Latest-ref for click handler (so we don't re-register it on every change)
  const captureModeRef = useRef('map');
  const demTapsRef     = useRef(false);   // "Heights from DEM" switch, for the tap handler
  const demLookupRef   = useRef(null);    // the current DEM lookup, for the tap handler
  const geomModeRef    = useRef('polygon');

  // ── State ─────────────────────────────────────────────────────────────
  const [geomMode, setGeomMode]   = useState('polygon');
  const [vertices, setVertices]   = useState([]);
  const [captureMode, setCapture] = useState('map'); // 'map' | 'gps' | 'coords'
  const [showMeta, setShowMeta]   = useState(false);
  const [showList, setShowList]   = useState(false);  // vertex list panel
  const [mapReady, setMapReady]   = useState(false);  // olMapRef holds this opening's map
  const [layersAnchor, setLayersAnchor] = useState(null);
  const [demTaps, setDemTaps]     = useState(false);  // tapped vertices take their height from the DEM
  const [demBusy, setDemBusy]     = useState(false);
  const [demMessage, setDemMessage] = useState(null); // { severity, text }
  const [pendingWkt, setPending]  = useState('');
  const [meta, setMeta]           = useState({ geometry_type: '', parent_type: '', parent: '', description: '' });

  const parentOptions = useParentOptions(open, currData);

  // Refs in sync each render
  captureModeRef.current = captureMode;
  geomModeRef.current    = geomMode;

  // ── GPS fix freshness ─────────────────────────────────────────────────
  const fixInfo  = currentFix?.fix;
  const fixAgeMs = currentFix?.receivedAt
    ? Date.now() - new Date(currentFix.receivedAt).getTime()
    : null;
  const isStale  = fixAgeMs !== null && fixAgeMs > 10000;
  const fixColor = FIX_STATUS_COLORS[fixInfo?.status] || '#9e9e9e';
  const canGpsAdd = Boolean(currentFix?.utm) && !isStale && (geomMode === 'point' ? vertices.length === 0 : true);
  const canMapAdd = (geomMode === 'point' ? vertices.length === 0 : true);

  const isEdit = mode === 'edit';
  const minV   = MIN_VERTICES[geomMode];
  const missingZ = missingZIndexes(vertices).length;
  // Every vertex needs an elevation: the column is GeometryZ, and a 0 would
  // be an invented height. Missing ones are filled in the vertex list.
  const enoughVertices = vertices.length >= minV;
  const canFinish = enoughVertices && missingZ === 0;

  // ── Save plumbing ─────────────────────────────────────────────────────
  // How the coordinates entered IKAROS (#111). null → not sent: on an edit
  // the recorded source is kept rather than overwritten with a guess.
  const sourceText = deriveGeometrySource(vertices);

  const { saving, saveError, setSaveError, handleSave } = useGeometrySave({
    meta,
    geom: pendingWkt,
    geometrySource: sourceTermUuid(terms, sourceText),
    isEdit,
    uuid: isEdit ? sourceRow?.uuid : undefined,
    onSaved: (newUuid) => { onSaved?.(newUuid); },
    onClose: () => { setShowMeta(false); onClose(); },
  });

  // ── Open/close lifecycle ──────────────────────────────────────────────
  useEffect(() => {
    if (!open) {
      // Tear down map + reset state when dialog closes
      if (olMapRef.current) {
        olMapRef.current.setTarget(null);
        olMapRef.current = null;
      }
      referenceSrcRef.current = null;
      workingSrcRef.current   = null;
      vertexSrcRef.current    = null;
      modifyRef.current       = null;
      snapRef.current         = null;
      clickKeyRef.current     = null;
      setMapReady(false);
      setLayersAnchor(null);
      setDemMessage(null);
      setVertices([]);
      setShowMeta(false);
      setShowList(false);
      setPending('');
      setSaveError(null);
      setCapture('map');
      setMeta({ geometry_type: '', parent_type: '', parent: '', description: '' });
      return;
    }

    // Initialise map after the Dialog has painted its DOM
    const handle = setTimeout(() => {
      if (!mapContainerRef.current || olMapRef.current) return;
      initMap();
      setMapReady(true);
    }, 100);
    return () => clearTimeout(handle);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // ── Raster backgrounds (#111) ─────────────────────────────────────────
  // The context's rasters and its area's, as on the context map. The map is
  // rebuilt each time the editor opens, so the scope is only given once this
  // opening's map exists (useMapRasters then builds its group on it).
  const rasterContext = mapReady && currData?.uuid ? currData.uuid : null;
  const rasterPeriod = rasterContext ? (currData.excavation_period ?? null) : null;
  const rasterScope = useMemo(
    () => (rasterContext ? { context: rasterContext, period: rasterPeriod } : null),
    [rasterContext, rasterPeriod],
  );
  const rasters = useMapRasters(olMapRef, rasterScope);

  // ── Heights from a DEM (#111) ─────────────────────────────────────────
  // From the DEMs switched on in the raster panel, topmost first, so a height
  // always comes from the surface (and date) the user is looking at.
  const dems = useMemo(() => shownDems(rasters.rows, rasters.shown), [rasters.rows, rasters.shown]);
  const loadDemHeights = useMemo(
    () => makeDemHeightLoader({ getToken: freshToken, baseUrl: rasterBaseUrl() }), []);
  const lookupDemZ = useCallback((xy) => demHeightAt(xy, dems, {
    toLonLat: (c) => transform(c, SITE_PROJECTION, 'EPSG:4326'),
    loadHeights: loadDemHeights,
  }), [dems, loadDemHeights]);

  // Heights keyed by vertex object: a vertex replaced meanwhile (moved,
  // deleted) is left alone. A drawn vertex given a height stays drawn.
  const applyDemHeights = useCallback((heights) => {
    if (!heights.size) return;
    setVertices(prev => prev.map(v => (heights.has(v) ? editVertex(v, 'z', heights.get(v)) : v)));
  }, []);

  // The "switch on a DEM" hint has done its job once one is on.
  useEffect(() => {
    if (dems.length) setDemMessage(m => (m === NO_DEM ? null : m));
  }, [dems.length]);

  demTapsRef.current = demTaps;
  demLookupRef.current = { lookup: lookupDemZ, count: dems.length, apply: applyDemHeights };

  const handleDemTapsChange = (on) => {
    setDemTaps(on);
    setDemMessage(on && !dems.length ? NO_DEM : null);
  };

  const handleFillFromDem = useCallback(async () => {
    if (!dems.length) { setDemMessage(NO_DEM); return; }
    setDemBusy(true);
    setDemMessage(null);
    try {
      const { heights, missed, from } = await demHeightsForMissing(vertices, lookupDemZ);
      applyDemHeights(heights);
      const names = from.map(d => d.title || d.identifier || 'DEM').join(', ');
      const got = `${heights.size} height${heights.size === 1 ? '' : 's'}${names ? ` from ${names}` : ''}`;
      setDemMessage(missed
        ? { severity: 'warning', text: `${got}. ${missed} vert${missed === 1 ? 'ex is' : 'ices are'} outside the DEMs switched on, or on a gap in them, and still need${missed === 1 ? 's' : ''} one.` }
        : { severity: 'success', text: `${got}.` });
    } catch {
      setDemMessage({ severity: 'error', text: 'The DEM could not be read. Try again.' });
    } finally {
      setDemBusy(false);
    }
  }, [dems, vertices, lookupDemZ, applyDemHeights]);

  // ── Prefill from sourceRow on open (edit / duplicate) ─────────────────
  // geom_contexts returns labels, not UUIDs, for geometry_type/parent_type,
  // so we re-fetch the underlying edit_geometry row to get raw UUIDs.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    if (sourceRow && (mode === 'edit' || mode === 'duplicate')) {
      const { mode: m, vertices: vs } = geomToVertices(sourceRow.geom);
      setGeomMode(m);
      setVertices(vs);
      setMeta(prev => ({
        ...prev,
        description: sourceRow.geometry_description ?? '',
      }));
      makeRequest('get',
        `edit_geometry?uuid=eq.${sourceRow.uuid}&select=geometry_type,parent_type,parent,description,geometry_source`,
        {}, {})
        .then(rows => {
          if (cancelled || !rows?.[0]) return;
          const r = rows[0];
          setMeta(prev => ({
            ...prev,
            geometry_type: r.geometry_type ?? prev.geometry_type,
            parent_type:   r.parent_type   ?? prev.parent_type,
            parent:        r.parent        ?? prev.parent,
            description:   r.description   ?? prev.description,
          }));
          // Vertices still without a source are the loaded ones.
          const recorded = sourceTextValue(terms, r.geometry_source);
          setVertices(prev => tagUnknownVertices(prev, recorded));
        })
        .catch(() => { /* non-fatal */ });
    } else if (currData?.uuid) {
      // 'add' — default parent to current context
      setMeta(m => ({ ...m, parent: currData.uuid }));
    }
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, sourceRow?.uuid]);

  // ── Auto-infer parent_type from context type for 'add' ────────────────
  useEffect(() => {
    if (!open || mode !== 'add' || !currData?.context_type) return;
    const inferred = inferParentType(currData.context_type, terms);
    if (inferred) setMeta(m => ({ ...m, parent_type: inferred }));
  }, [open, mode, terms, currData?.context_type]);

  // ── Re-render the working feature whenever vertices/geomMode change ────
  useEffect(() => {
    if (!workingSrcRef.current || !vertexSrcRef.current) return;
    workingSrcRef.current.clear();
    vertexSrcRef.current.clear();
    const g = verticesToGeom(geomMode, vertices);
    if (g) {
      const f = new Feature(g);
      workingSrcRef.current.addFeature(f);
    }
    // Numbered handle dots
    vertices.forEach((v, i) => {
      const handle = new Feature(new Point([v.x, v.y]));
      handle.set('vertexIndex', i);
      handle.set('missingZ', !Number.isFinite(v.z));
      vertexSrcRef.current.addFeature(handle);
    });
  }, [vertices, geomMode]);

  // ── Map initialisation ────────────────────────────────────────────────
  function initMap() {
    const basemapLayers = createBasemapLayers();
    referenceSrcRef.current = new VectorSource();
    workingSrcRef.current   = new VectorSource();
    vertexSrcRef.current    = new VectorSource();

    const referenceLayer = new VectorLayer({
      source: referenceSrcRef.current,
      style: (feature) => {
        const base = contextFeatureStyle(feature);
        // grey out
        const styles = Array.isArray(base) ? base : [base];
        return styles.map(s => {
          const stroke = s.getStroke?.();
          const fill   = s.getFill?.();
          if (stroke) stroke.setColor('rgba(120,120,120,0.7)');
          if (fill)   fill.setColor('rgba(180,180,180,0.25)');
          return s;
        });
      },
    });

    const workingLayer = new VectorLayer({
      source: workingSrcRef.current,
      style:  workingStyle,
    });

    const vertexLayer = new VectorLayer({
      source: vertexSrcRef.current,
      style:  vertexStyle,
    });

    olMapRef.current = new OlMap({
      target: mapContainerRef.current,
      layers: [...basemapLayers, referenceLayer, workingLayer, vertexLayer],
      view: new View({
        projection: SITE_PROJECTION,
        center: SITE_CENTER_UTM,
        zoom: 19,
        extent: SITE_EXTENT,
      }),
    });

    // Only one basemap visible at a time — show the first
    basemapLayers.forEach((l, i) => l.setVisible(i === 0));

    // ── Modify interaction (always on the working source) ─────────────
    modifyRef.current = new Modify({ source: workingSrcRef.current });
    olMapRef.current.addInteraction(modifyRef.current);
    modifyRef.current.on('modifyend', () => {
      // Re-derive vertices from the modified geometry
      const f = workingSrcRef.current.getFeatures()[0];
      if (!f) return;
      const g = f.getGeometry();
      let coords = [];
      if (g.getType() === 'Point')      coords = [g.getCoordinates()];
      else if (g.getType() === 'LineString') coords = g.getCoordinates();
      else if (g.getType() === 'Polygon') {
        coords = g.getCoordinates()[0];
        // Drop the closing repeat
        if (coords.length >= 2 &&
            coords[0][0] === coords[coords.length - 1][0] &&
            coords[0][1] === coords[coords.length - 1][1]) {
          coords = coords.slice(0, -1);
        }
      }
      // Unmoved vertices are kept; moved/inserted ones become drawn and get
      // their Z from a reference feature they snapped onto, their own old Z,
      // or (inserted) their neighbours — else null, to be filled in the
      // vertex list. Never a made-up 0 (helpers/vertexEdit.js).
      const refZ = (c) => zAt(c, [referenceSrcRef.current]);
      const mode = geomModeRef.current;
      setVertices(prev => reconcileModified(prev, coords, { mode, refZ }));
    });

    // ── Snap interaction (snap to working + reference) ────────────────
    // OL's Snap accepts a single `source` or pre-built `features` — not an
    // array of sources. Register one Snap per source we want to snap to.
    snapRef.current = [
      new Snap({ source: workingSrcRef.current }),
      new Snap({ source: referenceSrcRef.current }),
    ];
    snapRef.current.forEach(s => olMapRef.current.addInteraction(s));

    // ── Click handler — adds a vertex in 'map' capture mode ──────────
    clickKeyRef.current = olMapRef.current.on('singleclick', (evt) => {
      if (captureModeRef.current !== 'map') return;
      // Don't capture clicks that hit an existing vertex (let Modify deal)
      const hitVertex = olMapRef.current.forEachFeatureAtPixel(evt.pixel,
        (_f, layer) => layer === vertexLayer, { hitTolerance: 6 });
      if (hitVertex) return;
      const [x, y] = evt.coordinate;
      const m = geomModeRef.current;
      const vertex = { x, y, z: null, src: GEOMETRY_SOURCE.DRAWN };
      setVertices(prev => {
        if (m === 'point' && prev.length >= 1) return prev; // single point only
        return [...prev, vertex];
      });
      // "Heights from DEM": look the new vertex's height up (#111).
      const dem = demLookupRef.current;
      if (!demTapsRef.current || !dem) return;
      if (!dem.count) { setDemMessage(NO_DEM); return; }
      dem.lookup([x, y])
        .then((found) => {
          if (found) dem.apply(new Map([[vertex, found.z]]));
          else setDemMessage({ severity: 'warning', text: 'No DEM height there: the point is outside the DEMs switched on, or on a gap in them. Give it one in the vertex list.' });
        })
        .catch(() => setDemMessage({ severity: 'error', text: 'The DEM could not be read. Try again.' }));
    });

    // ── Load reference geometries + fit/zoom ──────────────────────────
    if (currData?.uuid) {
      loadReference();
    }
  }

  async function loadReference() {
    try {
      const rows = await makeRequest('get',
        `geom_contexts?context_uuid=eq.${currData.uuid}&select=uuid,geom,geometry_type`,
        {}, {});
      const features = rows
        .filter(r => r.geom && (!isEdit || r.uuid !== sourceRow?.uuid))
        .map(r => {
          try {
            return geojsonFormat.readFeature({
              type: 'Feature', geometry: r.geom, properties: r,
            });
          } catch (e) { return null; }
        })
        .filter(Boolean);
      if (referenceSrcRef.current) {
        referenceSrcRef.current.clear();
        referenceSrcRef.current.addFeatures(features);
      }
      // Fit view: prefer working geometry, otherwise reference, otherwise stay
      const workingFeats = workingSrcRef.current?.getFeatures() ?? [];
      const fitSource = workingFeats.length > 0
        ? new VectorSource({ features: workingFeats })
        : new VectorSource({ features });
      const ext = fitSource.getExtent();
      if (isFinite(ext[0]) && olMapRef.current) {
        olMapRef.current.getView().fit(ext, {
          padding: [80, 80, 80, 80], maxZoom: 22, duration: 400,
        });
      }
    } catch (e) {
      // Non-fatal; the user can still draw
    }
  }

  // ── Fit to working feature once it's populated (edit/duplicate) ────────
  useEffect(() => {
    if (!open || vertices.length === 0 || !olMapRef.current) return;
    const f = workingSrcRef.current?.getFeatures()[0];
    if (!f) return;
    const ext = f.getGeometry().getExtent();
    if (isFinite(ext[0])) {
      olMapRef.current.getView().fit(ext, {
        padding: [120, 120, 120, 120], maxZoom: 22, duration: 300,
      });
    }
  // run only once after the first vertex set is loaded
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, vertices.length > 0]);

  // ── Handlers ──────────────────────────────────────────────────────────
  const handleGpsCapture = useCallback(() => {
    if (!canGpsAdd || !currentFix) return;
    const { utm, llh } = currentFix;
    setVertices(prev => [
      ...prev,
      { x: utm.x, y: utm.y, z: Number.isFinite(llh.altMsl) ? llh.altMsl : null, src: GEOMETRY_SOURCE.GNSS },
    ]);
  }, [canGpsAdd, currentFix]);

  // ── Typed / pasted coordinates (#111) ────────────────────────────────
  const fitTo = useCallback((vs) => {
    const ext = verticesExtent(vs);
    if (!ext || !olMapRef.current) return;
    olMapRef.current.getView().fit(ext, {
      padding: [120, 120, 120, 120], maxZoom: 22, duration: 300,
    });
  }, []);

  const handleCoordsAdd = useCallback((added) => {
    const next = appendVertices(geomMode, vertices, added);
    setVertices(next);
    fitTo(next);
  }, [geomMode, vertices, fitTo]);

  const handleCoordsReplace = useCallback(({ mode: m, vertices: vs }) => {
    setGeomMode(m);
    setVertices(vs);
    fitTo(vs);
  }, [fitTo]);

  const handleUndo = useCallback(() => {
    setVertices(prev => prev.slice(0, -1));
  }, []);

  const handleModeChange = useCallback((_, newMode) => {
    if (!newMode) return;
    setGeomMode(newMode);
    if (mode === 'add') setVertices([]);  // Only reset when adding
  }, [mode]);

  const handleCaptureModeChange = useCallback((_, newCm) => {
    if (!newCm) return;
    setCapture(newCm);
  }, []);

  const handleFinish = useCallback(() => {
    // Missing heights: open the list where they are filled in.
    if (enoughVertices && missingZ > 0) { setShowList(true); return; }
    if (!canFinish) return;
    setPending(buildWkt(geomMode, vertices));
    setShowMeta(true);
  }, [canFinish, enoughVertices, missingZ, geomMode, vertices]);

  // Show a vertex being edited in the list on the map.
  const focusVertex = useCallback((i) => {
    const v = vertices[i];
    if (!v || !olMapRef.current) return;
    olMapRef.current.getView().animate({ center: [v.x, v.y], duration: 250 });
  }, [vertices]);

  const recentreOnGps = useCallback(() => {
    if (!currentFix?.utm || !olMapRef.current) return;
    olMapRef.current.getView().animate({
      center: [currentFix.utm.x, currentFix.utm.y],
      duration: 400,
    });
  }, [currentFix?.utm]);

  // ── UI helpers ────────────────────────────────────────────────────────
  const titleLabel = {
    add:       'Add geometry',
    edit:      'Edit geometry',
    duplicate: 'Duplicate geometry',
  }[mode];

  const vertexSummary = (() => {
    if (vertices.length === 0) return '0 vertices';
    if (geomMode === 'point') return '1 point';
    const len = pathLengthM(vertices);
    return `${vertices.length} vertices · ${len.toFixed(1)} m`;
  })();

  const progressLabel = !enoughVertices
    ? `${vertices.length} / ${minV} pts`
    : missingZ > 0
      ? `${vertices.length} pts · ${missingZ} no Z`
      : `${vertices.length} pt${vertices.length !== 1 ? 's' : ''} ✓`;

  // Modes lock for 'edit' (can't change geometry type of an existing row)
  const modesLocked = (mode === 'edit');

  return (
    <>
      <Dialog
        fullScreen
        open={open}
        onClose={onClose}
        sx={{ zIndex: theme => theme.zIndex.modal + 10 }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', bgcolor: '#000' }}>

          {/* ── Top bar ─────────────────────────────────────────────── */}
          <AppBar position="static" color="default" elevation={0} sx={{ flexShrink: 0 }}>
            <Toolbar variant="dense" sx={{ gap: 1, minHeight: 52 }}>
              <IconButton edge="start" onClick={onClose} size="small" title="Cancel">
                <CloseIcon />
              </IconButton>
              <Typography variant="subtitle2" noWrap sx={{ flexGrow: 1, minWidth: 0 }}>
                {titleLabel}{currData?.context_label || currData?.identifier
                  ? ` — ${currData.context_label ?? currData.identifier}` : ''}
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={geomMode}
                onChange={handleModeChange}
                disabled={modesLocked}
                sx={{ '& .MuiToggleButton-root': { px: 1.5, py: 0.5 } }}
              >
                <ToggleButton value="point"   aria-label="Point">Point</ToggleButton>
                <ToggleButton value="line"    aria-label="Line">Line</ToggleButton>
                <ToggleButton value="polygon" aria-label="Polygon">Polygon</ToggleButton>
              </ToggleButtonGroup>
              <Tooltip title="Raster backgrounds">
                <IconButton size="small" onClick={(e) => setLayersAnchor(e.currentTarget)} aria-label="Raster backgrounds">
                  <LayersIcon />
                </IconButton>
              </Tooltip>
            </Toolbar>
          </AppBar>

          <Popover
            open={Boolean(layersAnchor)}
            anchorEl={layersAnchor}
            onClose={() => setLayersAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            // Above the full-screen editor dialog
            sx={{ zIndex: theme => theme.zIndex.modal + 20 }}
          >
            <Box sx={{ p: 1.5, minWidth: 220 }}>
              <RasterLayersPanel rasters={rasters} />
              {!rasters.groups.length && !rasters.error && (
                <Typography variant="body2" color="text.secondary">No rasters for this context.</Typography>
              )}
            </Box>
          </Popover>

          {/* ── Map ─────────────────────────────────────────────────── */}
          <Box ref={mapContainerRef} sx={{ flexGrow: 1, minHeight: 0, bgcolor: '#222' }} />

          {/* ── GPS status strip ────────────────────────────────────── */}
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5,
            bgcolor: 'background.paper', flexWrap: 'nowrap', flexShrink: 0,
            borderTop: '1px solid', borderColor: 'divider',
          }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
              {currentFix ? (
                <>
                  <Chip
                    size="small"
                    label={fixInfo?.status ?? '?'}
                    sx={{ bgcolor: isStale ? '#9e9e9e' : fixColor, color: '#fff', fontSize: '0.7rem' }}
                  />
                  {currentFix.utm && (
                    <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                      {currentFix.utm.x.toFixed(1)} E / {currentFix.utm.y.toFixed(1)} N
                    </Typography>
                  )}
                </>
              ) : (
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                  No GPS fix
                </Typography>
              )}
            </Box>
            <IconButton
              size="small"
              onClick={recentreOnGps}
              disabled={!currentFix?.utm}
              title="Re-centre on GPS"
            >
              <MyLocationIcon fontSize="small" />
            </IconButton>
            <Chip
              size="small"
              label={progressLabel}
              color={canFinish ? 'success' : missingZ > 0 ? 'warning' : 'default'}
              onClick={() => setShowList(v => !v)}
              sx={{ fontSize: '0.7rem' }}
            />
            <Tooltip title={showList ? 'Hide vertex list' : 'Show and edit the vertices'}>
              <IconButton
                size="small"
                onClick={() => setShowList(v => !v)}
                color={showList ? 'primary' : 'default'}
                aria-label="Vertex list"
              >
                <FormatListNumberedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>

          {/* ── Vertex list (edit E/N/Z, order, add missing heights) ─── */}
          {showList && (
            <Box sx={{
              bgcolor: 'background.paper', flexShrink: 0, maxHeight: '40vh', overflowY: 'auto',
              borderTop: '1px solid', borderColor: 'divider',
            }}>
              <VertexList
                vertices={vertices}
                onChange={setVertices}
                onFocusVertex={focusVertex}
                onFillFromDem={handleFillFromDem}
                fillingFromDem={demBusy}
              />
            </Box>
          )}

          {/* ── Typed / pasted coordinates ──────────────────────────── */}
          {captureMode === 'coords' && (
            <Box sx={{ bgcolor: 'background.paper', flexShrink: 0, maxHeight: '45vh', overflowY: 'auto' }}>
              <CoordinateEntry
                mode={geomMode}
                canChangeMode={!modesLocked}
                onAdd={handleCoordsAdd}
                onReplace={handleCoordsReplace}
                compact={isMobile && !isTablet}
              />
            </Box>
          )}

          {/* ── Capture mode + action bar ──────────────────────────── */}
          <Box sx={{
            display: 'flex', gap: 1, px: 1.5, py: 1.5, alignItems: 'center',
            bgcolor: 'background.paper', flexShrink: 0,
          }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={captureMode}
              onChange={handleCaptureModeChange}
            >
              <Tooltip title="Tap map to add vertex">
                <ToggleButton value="map" aria-label="Map tap"><TouchAppIcon fontSize="small" /></ToggleButton>
              </Tooltip>
              <Tooltip title="Capture vertex from GPS">
                <ToggleButton value="gps" aria-label="GPS capture"><GpsFixedIcon fontSize="small" /></ToggleButton>
              </Tooltip>
              <Tooltip title="Type or paste coordinates">
                <ToggleButton value="coords" aria-label="Coordinates"><KeyboardIcon fontSize="small" /></ToggleButton>
              </Tooltip>
            </ToggleButtonGroup>

            <Button
              variant="outlined"
              color="inherit"
              startIcon={<UndoIcon />}
              onClick={handleUndo}
              disabled={vertices.length === 0}
              sx={{ flex: 1, py: 1.25 }}
            >
              Undo
            </Button>

            {captureMode === 'gps' && (
              <Button
                variant="contained"
                color={isStale ? 'inherit' : 'primary'}
                startIcon={<AddLocationAltIcon />}
                onClick={handleGpsCapture}
                disabled={!canGpsAdd}
                sx={{ flex: 2, py: 1.25, fontWeight: 'bold' }}
              >
                {geomMode === 'point' ? 'Capture GPS point' : 'Add GPS vertex'}
              </Button>
            )}
            {captureMode === 'map' && (
              <Box sx={{
                flex: 2, display: 'flex', flexDirection: 'column', alignItems: 'center',
                color: 'text.secondary', fontSize: '0.85rem', lineHeight: 1.2,
              }}>
                {canMapAdd ? 'Tap map to add vertices' : 'Point already placed'}
                <Tooltip describeChild title="Give each tapped vertex its height from the DEM switched on in the raster panel">
                  <FormControlLabel
                    control={<Switch size="small" checked={demTaps} onChange={(e) => handleDemTapsChange(e.target.checked)} />}
                    label="Heights from DEM"
                    slotProps={{ typography: { fontSize: '0.8rem' } }}
                    sx={{ m: 0 }}
                  />
                </Tooltip>
              </Box>
            )}
            {captureMode === 'coords' && <Box sx={{ flex: 2 }} />}

            <Button
              variant="contained"
              color="success"
              startIcon={<CheckIcon />}
              onClick={handleFinish}
              disabled={!enoughVertices}
              sx={{ flex: 1, py: 1.25 }}
            >
              Finish
            </Button>
          </Box>

          {demMessage && (
            <Alert severity={demMessage.severity} onClose={() => setDemMessage(null)} sx={{ flexShrink: 0 }}>
              {demMessage.text}
            </Alert>
          )}

          {saveError && !showMeta && (
            <Alert severity="error" onClose={() => setSaveError(null)}>{saveError}</Alert>
          )}
        </Box>
      </Dialog>

      <GeometryMetadataDialog
        open={showMeta}
        onBack={() => setShowMeta(false)}
        onSave={handleSave}
        saving={saving}
        saveError={saveError}
        setSaveError={setSaveError}
        meta={meta}
        setMeta={setMeta}
        parentOptions={parentOptions}
        title={titleLabel}
        saveLabel={isEdit ? 'Update' : 'Save'}
        summaryChips={[
          { label: geomMode },
          { label: vertexSummary },
          ...(sourceText ? [{ label: sourceLabel(terms, sourceText), variant: 'outlined' }] : []),
        ]}
      />
    </>
  );
}
