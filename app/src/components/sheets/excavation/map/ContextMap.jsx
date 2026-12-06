/**
 * ContextMap.jsx
 *
 * OpenLayers read-only map for the Context record right-panel.
 * Replaces the MapTest / MapComponent sheet.
 *
 * Props
 *   currData    – current context record (must have .uuid) when scoped to a
 *                 single context; ignored when `globalMode` is true.
 *   parent      – string hint, e.g. 'context' (reserved for future generalisation)
 *   globalMode  – when true, the map shows the whole project: all
 *                 geom_contexts rows, all trenches, all topo points and all
 *                 finds. The Add-geometry button is hidden because there is
 *                 no implicit parent context to attach a new geometry to.
 *
 * Layout
 *   Upper ~60 % – OL map with LayerSwitcher, click popup
 *   Lower ~40 % – table listing all geometry rows for this context
 *
 * Layers
 *   Basemaps        – radio group (OSM default, Esri Sat, Esri Topo)
 *   Trench outline  – parent trench MultiPolygon
 *   Siblings        – other contexts in the same trench (greyed)
 *   Topo points     – fixed survey points for the site
 *   This context    – geom_contexts rows for the current context_uuid
 *
 * Data contract
 *   geom_contexts:   { uuid, geom(GeometryZ,32635), geometry_type, parent_type,
 *                      context_uuid, context_label, trench, trench_uuid, area,
 *                      geometry_description, updated_by, … }
 *   list_trenches:   { uuid, geom(MultiPolygonZ,32635), identifier, … }
 *   list_topo:       { uuid, geom(PointZ,32635), identifier, topo_point_type,
 *                      x, y, z, … }
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditMode } from '@/contexts/EditModeContext';
import 'ol/ol.css';
import './olTouch.css';

import { Map, View, Overlay } from 'ol';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import LayerGroup from 'ol/layer/Group';
import GeoJSON from 'ol/format/GeoJSON';

import { useDataLoader } from 'hooks/useDataLoader';
import { useGpsStream } from 'hooks/useGpsStream';
import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { useMapDataVersion, bumpMapDataVersion } from 'hooks/useMapDataVersion';
import { useStore } from '@/stores/store';
import { ScrollSheet } from 'components/layout/Sheets';
import MapPopup from './MapPopup';
import { buildRecordRoute, buildThumbnailQuery } from './mapPopupHelpers';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import Tooltip from '@mui/material/Tooltip';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove';
import LayersIcon from '@mui/icons-material/Layers';
import { format, parseISO } from 'date-fns';
import GeoEditMode from './GeoEditMode';
import { DeleteGeometryDialog, MoveGeometryDialog } from './GeoRowActions';
import GpsInfoBar from './GpsInfoBar';
import CapturedPointsList from './CapturedPointsList';
import DataLayersPanel from './DataLayersPanel';
import RasterLayersPanel from './RasterLayersPanel';
import { MeasureButton, MeasurePanel } from './MeasureTool';
import { useMeasureTool } from 'hooks/useMeasureTool';
import { useMapRasters } from 'hooks/useMapRasters';
import {
  SITE_PROJECTION,
  SITE_CENTER_UTM,
  SITE_EXTENT,
  createBasemapLayers,
} from './olSetup';
import {
  contextFeatureStyle,
  trenchOutlineStyle,
  siblingContextStyle,
  topoPointStyle,
  applySelectionHighlight,
  asuStyle,
} from './styles';
import { Style, Fill, Stroke, Circle as CircleStyle, Text } from 'ol/style';

// Find point style — kept inline because it's only used on this map.
const findPointStyle = (feature) => new Style({
  image: new CircleStyle({
    radius: 4,
    fill: new Fill({ color: '#e91e63' }),
    stroke: new Stroke({ color: '#fff', width: 1 }),
  }),
  text: new Text({
    text: feature.get('identifier') || '',
    font: '9px Arial, sans-serif',
    fill: new Fill({ color: '#000' }),
    stroke: new Stroke({ color: '#fff', width: 2 }),
    offsetX: 8,
    offsetY: 0,
    textAlign: 'left',
  }),
});

// ── GeoJSON format (all data is already in EPSG:32635) ───────────────────────
const geojsonFormat = new GeoJSON({
  dataProjection: SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

// ── Geometry table columns ────────────────────────────────────────────────────
// Rendered as a plain HTML table; avoids a DataGrid dependency in this component.
// Columns with a `render(row)` function get custom cell content; otherwise the
// raw value at row[key] is shown.
const TABLE_COLS = [
  { key: '__actions',            label: '', sortable: false },
  {
    key: 'context_asu',
    label: 'ID',
    // Only filled when the geometry is attached to an ASU — shows the
    // parent context's identifier and the ASU identifier joined by a
    // sextile glyph (e.g. "4⚹1").
    render: (row) => {
      const asu = row?.asu_identifier;
      if (asu == null || asu === '') return row?.identifier ?? '?';
      return `${row?.identifier ?? '?'}⚹${asu}`;
    },
    // Sort by parent context identifier first, then by ASU identifier so
    // "4", "4⚹1", "4⚹2", "5" come out in expected order.
    sortValue: (row) => {
      const id = row?.identifier ?? '';
      const asu = row?.asu_identifier ?? '';
      return [String(id).padStart(8, '0'), String(asu).padStart(8, '0')].join('|');
    },
  },
  { key: 'geometry_type',        label: 'Category' },
  { key: 'parent_type',          label: 'Type' },
  { key: 'geometry_description', label: 'Description' },
  {
    key: 'updated',
    label: 'Updated',
    // Combine updated_at (ISO timestamp) and updated_by (actor name) into
    // one cell: "dd/MMM/yyyy · <name>". Falls back gracefully if either is
    // missing.
    render: (row) => {
      const raw = row?.updated_at;
      const who = row?.updated_by;
      let date = '';
      if (raw) {
        try { date = format(parseISO(raw), 'dd MMM yyyy'); } catch { /* ignore */ }
      }
      return [date, who].filter(Boolean).join(' · ');
    },
    sortValue: (row) => row?.updated_at ?? '',
  },
];

// Compare two arbitrary values (strings, numbers, null) in a stable way.
function cmpValues(a, b) {
  const aNil = a == null || a === '';
  const bNil = b == null || b === '';
  if (aNil && bNil) return 0;
  if (aNil) return 1;   // empties always sort last
  if (bNil) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

// ── ContextMap component ─────────────────────────────────────────────────────

const ContextMap = ({ currData, globalMode = false }) => {
  const editMode = useEditMode();
  const mapRef       = useRef(null); // DOM target div
  const olMapRef     = useRef(null); // ol.Map instance
  const measure      = useMeasureTool(olMapRef);
  const popupRef     = useRef(null); // popup DOM div
  const overlayRef   = useRef(null); // ol.Overlay instance

  // Vector source refs — stable across renders
  const contextSrcRef  = useRef(new VectorSource());
  const trenchSrcRef   = useRef(new VectorSource());
  const siblingsSrcRef = useRef(new VectorSource());
  const topoSrcRef     = useRef(new VectorSource());
  const findsSrcRef    = useRef(new VectorSource());
  const asusSrcRef     = useRef(new VectorSource());

  // Layer refs — populated once the map is initialised; used to apply
  // visibility changes from the shared useMapLayerVisibility store.
  const dbLayersRef = useRef({});

  // Geometry rows for the table (only this context's rows)
  const [geomRows, setGeomRows] = useState([]);
  // Popup content
  const [popupContent, setPopupContent] = useState(null);
  // Selected geometry uuid — drives both table highlight and map style
  const [selectedUuid, setSelectedUuid] = useState(null);
  const selectedUuidRef = useRef(null); // readable inside OL style fn without re-registration
  // Refs to table row DOM nodes for scrollIntoView
  const rowRefsRef = useRef({});
  // Ref to the table's own scroll container so we can scroll rows into view
  // without the page-level ScrollSheet also scrolling.
  const tableScrollRef = useRef(null);

  // Scroll a row into the visible area of the inner table container only.
  // No-ops if either ref is missing or the row already lies inside the
  // visible vertical range.
  const scrollRowIntoView = (uuid) => {
    const container = tableScrollRef.current;
    const row = uuid ? rowRefsRef.current[uuid] : null;
    if (!container || !row) return;
    const cTop = container.scrollTop;
    const cBot = cTop + container.clientHeight;
    const rTop = row.offsetTop;
    const rBot = rTop + row.offsetHeight;
    // Account for the sticky <thead> when computing the visible top edge.
    const headerH = container.querySelector('thead')?.offsetHeight ?? 0;
    if (rTop < cTop + headerH) {
      container.scrollTo({ top: rTop - headerH, behavior: 'smooth' });
    } else if (rBot > cBot) {
      container.scrollTo({ top: rBot - container.clientHeight, behavior: 'smooth' });
    }
  };

  // ── Geometry editor state ─────────────────────────────────────────────────
  const [editorOpen,   setEditorOpen]   = useState(false);
  const [editorMode,   setEditorMode]   = useState('add');     // 'add' | 'edit' | 'duplicate'
  const [editorSource, setEditorSource] = useState(null);      // geom_contexts row for edit/duplicate
  const [refreshKey,   setRefreshKey]   = useState(0);
  const [deleteRow,    setDeleteRow]    = useState(null);      // row staged for delete confirm
  const [moveRow,      setMoveRow]      = useState(null);      // row staged for move dialog

  // ── Table sort state ──────────────────────────────────────────────────────
  // sortKey === null means "natural order" (server-supplied).
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState('asc'); // 'asc' | 'desc'
  const handleSortClick = (col) => {
    if (col.sortable === false || col.key === '__actions') return;
    if (sortKey === col.key) {
      // asc → desc → off
      if (sortDir === 'asc') setSortDir('desc');
      else { setSortKey(null); setSortDir('asc'); }
    } else {
      setSortKey(col.key);
      setSortDir('asc');
    }
  };
  const sortedRows = React.useMemo(() => {
    if (!sortKey) return geomRows;
    const col = TABLE_COLS.find(c => c.key === sortKey);
    if (!col) return geomRows;
    const valueOf = col.sortValue ?? ((row) => row?.[col.key]);
    const sign = sortDir === 'desc' ? -1 : 1;
    return [...geomRows].sort((a, b) => sign * cmpValues(valueOf(a), valueOf(b)));
  }, [geomRows, sortKey, sortDir]);

  // ── GPS feed (shared singleton; antenna selection shared with CesiumMap) ───
  const { currentFix } = useGpsStream();

  // Captured points (shown below the table, OCR-friendly formatting)
  const [capturedPoints, setCapturedPoints] = useState([]);

  // Shared DB-layer visibility (synced with CesiumMap)
  const { visibility: dbLayerVisibility } = useMapLayerVisibility();

  // Cross-component refresh signal: bumped after a save/move/delete in
  // either map so siblings (e.g. CesiumMap) reload their layers as well.
  const dataVersion = useMapDataVersion();
  const [layersAnchor, setLayersAnchor] = useState(null);

  // In globalMode the geometry table lives in the page-level TableDrawer
  // instead of inside this sheet. Watch the shared selRow so row clicks in
  // the drawer zoom the map onto the matching feature.
  const selRow = useStore(state => state.selRow);

  // Apply visibility to OL layers whenever the shared store changes
  useEffect(() => {
    const layers = dbLayersRef.current;
    if (!layers) return;
    Object.entries(layers).forEach(([key, layer]) => {
      if (layer && layer.setVisible) layer.setVisible(dbLayerVisibility[key] !== false);
    });
  }, [dbLayerVisibility]);

  // ── Externally-driven row selection (globalMode) ────────────────────────
  // When the user clicks a row in the page-level TableDrawer (only mounted
  // in globalMode), `selRow` updates. Find the matching feature across the
  // four sources that can carry geom_contexts / list_finds rows, zoom in
  // and open the popup. Behaviour mirrors the inline-table click handler.
  useEffect(() => {
    if (!globalMode) return;
    if (!olMapRef.current) return;
    const uuid = selRow?.uuid;
    if (!uuid) {
      overlayRef.current?.setPosition(undefined);
      setPopupContent(null);
      selectedUuidRef.current = null;
      setSelectedUuid(null);
      contextSrcRef.current.changed();
      return;
    }
    const findFeature = (id) =>
      contextSrcRef.current.getFeatures().find(f => f.get('uuid') === id)
      ?? asusSrcRef.current.getFeatures().find(f => f.get('uuid') === id)
      ?? findsSrcRef.current.getFeatures().find(f => f.get('uuid') === id)
      ?? topoSrcRef.current.getFeatures().find(f => f.get('uuid') === id);
    const feature = findFeature(uuid);
    if (!feature) return;
    selectedUuidRef.current = uuid;
    setSelectedUuid(uuid);
    contextSrcRef.current.changed();
    const geom = feature.getGeometry();
    if (geom) {
      olMapRef.current.getView().fit(geom.getExtent(), {
        padding: [80, 80, 80, 80],
        maxZoom: 22,
        duration: 300,
      });
    }
    setPopupContent({
      recordType: 'Context',
      identifier: selRow.context_label || '',
      geometryType: selRow.geometry_type || '—',
      description: selRow.geometry_description || '',
      parentChain: [selRow.trench || null].filter(Boolean),
      navTo: buildRecordRoute('Context', selRow),
      navLabel: 'Open context',
      thumbnailQuery: buildThumbnailQuery('Context', selRow),
    });
    if (overlayRef.current && geom) {
      const coord = geom.getFirstCoordinate?.() ?? geom.getCoordinates?.();
      if (coord) overlayRef.current.setPosition(coord);
    }
  }, [selRow, globalMode, geomRows]);

  const openAdd = () => {
    setEditorMode('add');
    setEditorSource(null);
    setEditorOpen(true);
  };
  const openEdit = (row) => {
    setEditorMode('edit');
    setEditorSource(row);
    setEditorOpen(true);
  };
  const openDuplicate = (row) => {
    setEditorMode('duplicate');
    setEditorSource(row);
    setEditorOpen(true);
  };
  const openDelete = (row) => { setDeleteRow(row); };
  const openMove   = (row) => { setMoveRow(row); };
  const handleEditorSaved = () => { setRefreshKey(k => k + 1); bumpMapDataVersion(); };
  const handleRowActionDone = () => { setRefreshKey(k => k + 1); bumpMapDataVersion(); };

  const { loadAllData } = useDataLoader();

  // ── Initialise map once ────────────────────────────────────────────────────
  useEffect(() => {
    if (olMapRef.current || !mapRef.current || !popupRef.current) return;

    const basemapLayers = createBasemapLayers();

    const trenchLayer = new VectorLayer({
      title: 'Trench outline',
      source: trenchSrcRef.current,
      style: trenchOutlineStyle,
      visible: true,
      displayInLayerSwitcher: false,
    });

    const siblingsLayer = new VectorLayer({
      title: 'Sibling contexts',
      source: siblingsSrcRef.current,
      style: siblingContextStyle,
      visible: true,
      displayInLayerSwitcher: false,
    });

    const topoLayer = new VectorLayer({
      title: 'Survey points',
      source: topoSrcRef.current,
      style: topoPointStyle,
      visible: true,
      displayInLayerSwitcher: false,
    });

    const findsLayer = new VectorLayer({
      title: 'Finds',
      source: findsSrcRef.current,
      style: findPointStyle,
      visible: true,
      displayInLayerSwitcher: false,
    });

    const asusLayer = new VectorLayer({
      title: 'ASUs',
      source: asusSrcRef.current,
      style: asuStyle,
      visible: true,
      displayInLayerSwitcher: false,
    });

    const contextLayer = new VectorLayer({
      title: 'This context',
      source: contextSrcRef.current,
      style: contextFeatureStyle,
      visible: true,
      displayInLayerSwitcher: false,
    });

    dbLayersRef.current = {
      trench:   trenchLayer,
      siblings: siblingsLayer,
      topo:     topoLayer,
      finds:    findsLayer,
      asus:     asusLayer,
      context:  contextLayer,
    };

    const basemapGroup = new LayerGroup({
      title: 'Basemaps',
      fold: 'open',
      layers: basemapLayers,
    });

    const referenceGroup = new LayerGroup({
      title: 'Reference',
      fold: 'open',
      layers: [trenchLayer, siblingsLayer, topoLayer, findsLayer, asusLayer],
    });

    const contextGroup = new LayerGroup({
      title: 'Context',
      fold: 'open',
      layers: [contextLayer],
    });

    // Popup overlay
    overlayRef.current = new Overlay({
      element: popupRef.current,
      autoPan: { animation: { duration: 250 } },
      positioning: 'bottom-center',
      stopEvent: true,
    });

    olMapRef.current = new Map({
      target: mapRef.current,
      layers: [basemapGroup, referenceGroup, contextGroup],
      overlays: [overlayRef.current],
      view: new View({
        projection: SITE_PROJECTION,
        center: SITE_CENTER_UTM,
        zoom: 16,
        extent: SITE_EXTENT,
      }),
    });

    // Style function for the context layer — reads selectedUuidRef so it
    // always uses the latest value without needing to re-register the layer.
    function contextLayerStyle(feature) {
      const base = contextFeatureStyle(feature);
      if (feature.get('uuid') === selectedUuidRef.current) {
        return applySelectionHighlight(base);
      }
      return base;
    }
    contextLayer.setStyle(contextLayerStyle);

    // Same treatment for the ASU layer so a row click highlights the matching
    // ASU polygon as well.
    function asuLayerStyle(feature) {
      const base = asuStyle(feature);
      if (feature.get('uuid') === selectedUuidRef.current) {
        return applySelectionHighlight(base);
      }
      return base;
    }
    asusLayer.setStyle(asuLayerStyle);

    // Click handler — hit-test context layer first, then siblings
    olMapRef.current.on('singleclick', (evt) => {
      const pixel = evt.pixel;
      let hit = null;
      olMapRef.current.forEachFeatureAtPixel(pixel, (feature, layer) => {
        if (hit) return; // first match wins
        hit = { feature, layer };
      }, { layerFilter: (l) => l === contextLayer || l === siblingsLayer || l === asusLayer || l === findsLayer || l === topoLayer });

      if (hit) {
        const f = hit.feature;
        const props = f.getProperties();
        const uuid = f.get('uuid') ?? null;
        let recordType = 'Context';
        let badge = null;
        let badgeColor = '#7a5a00';
        let identifier = props.context_label || '';
        let navLabel = 'Open context';
        if (hit.layer === asusLayer) {
          recordType = 'Asu';
          badge = 'ASU';
          badgeColor = '#9c27b0';
          identifier = props.asu_title || props.context_label || '';
          navLabel = "Open ASU's context";
        } else if (hit.layer === findsLayer) {
          recordType = 'Find';
          badge = 'Find';
          identifier = props.identifier || '';
          navLabel = 'Open find';
        } else if (hit.layer === topoLayer) {
          recordType = 'Topo';
          badge = 'Topo point';
          identifier = props.identifier || '';
          navLabel = 'Open topo';
        } else if (hit.layer === siblingsLayer) {
          badge = 'Sibling context';
          badgeColor = '#555';
        }
        setPopupContent({
          recordType,
          identifier,
          geometryType: props.geometry_type || (recordType === 'Find' ? 'Point' : (recordType === 'Topo' ? 'Point' : '—')),
          description: props.geometry_description || props.description || '',
          parentChain: [props.trench || null].filter(Boolean),
          badge,
          badgeColor,
          navTo: buildRecordRoute(recordType, props),
          navLabel,
          thumbnailQuery: buildThumbnailQuery(recordType, props),
        });
        overlayRef.current.setPosition(evt.coordinate);
        // Highlight the matching table row when a context or ASU polygon is
        // clicked. Both layers' sources are notified so their style closures
        // re-evaluate against the new selectedUuidRef.
        if (hit.layer === contextLayer || hit.layer === asusLayer) {
          selectedUuidRef.current = uuid;
          setSelectedUuid(uuid);
          contextSrcRef.current.changed();
          asusSrcRef.current.changed();
          // Scroll matching table row into view (within the table only)
          scrollRowIntoView(uuid);
        }
      } else {
        overlayRef.current.setPosition(undefined);
        setPopupContent(null);
        selectedUuidRef.current = null;
        setSelectedUuid(null);
        contextSrcRef.current.changed();
        asusSrcRef.current.changed();
      }
    });

    return () => {
      olMapRef.current.setTarget(null);
      olMapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // Rasters recorded for this context or its ASUs, and its area's as a background, as
  // switchable layers (#71). The Opened/Closed dates set which are on to begin with.
  // After the effect above: the map must exist when the hook's effects run.
  const rasterContext = !globalMode && currData?.uuid ? currData.uuid : null;
  const rasterPeriod = rasterContext ? (currData.excavation_period ?? null) : null;
  // The whole-project map (/Map) has every raster, each area's newest orthophoto on.
  const rasterScope = useMemo(() => {
    if (globalMode) return { all: true };
    return rasterContext ? { context: rasterContext, period: rasterPeriod } : null;
  }, [globalMode, rasterContext, rasterPeriod]);
  const rasters = useMapRasters(olMapRef, rasterScope);

  // ── Load layers when currData.uuid changes (or, in globalMode, once on mount) ──
  useEffect(() => {
    if (!globalMode && !currData?.uuid) return;

    // Clear popup + selection when context changes
    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);
    selectedUuidRef.current = null;
    setSelectedUuid(null);
    rowRefsRef.current = {};

    // Reset every layer source up front so switching to a context with no
    // geometries (or one in a different trench) doesn't leave stale ASUs,
    // siblings, trench outline or finds on screen.
    contextSrcRef.current.clear();
    asusSrcRef.current.clear();
    siblingsSrcRef.current.clear();
    trenchSrcRef.current.clear();
    findsSrcRef.current.clear();
    setGeomRows([]);

    // ─── Project-wide overview mode ──────────────────────────────────────────
    // Load every geom_contexts row, every trench outline, every topo point
    // and every find at once. No "siblings" layer in this mode — the entire
    // dataset is just the context/ASU layers.
    if (globalMode) {
      loadAllData(
        `geom_contexts`,
        (rows) => {
          const contextRows = rows.filter(r => r.parent_type !== 'ASU');
          const asuRows     = rows.filter(r => r.parent_type === 'ASU');

          contextSrcRef.current.clear();
          contextSrcRef.current.addFeatures(rowsToFeatures(contextRows));
          asusSrcRef.current.clear();
          asusSrcRef.current.addFeatures(rowsToFeatures(asuRows));

          setGeomRows(rows);
          fitToContext([
            ...contextSrcRef.current.getFeatures(),
            ...asusSrcRef.current.getFeatures(),
          ]);
        }
      );

      loadAllData(
        `list_trenches?select=uuid,identifier,title,geom`,
        (trRows) => {
          trenchSrcRef.current.clear();
          trenchSrcRef.current.addFeatures(rowsToFeatures(trRows));
        }
      );

      loadAllData(
        `list_topo?select=uuid,identifier,topo_point_type,geom,z&status=neq.removed`,
        (topoRows) => {
          topoSrcRef.current.clear();
          topoSrcRef.current.addFeatures(rowsToFeatures(topoRows));
        }
      );

      loadAllData(
        `list_finds?select=uuid,identifier,geom,context_uuid&status=neq.removed`,
        (findRows) => {
          findsSrcRef.current.clear();
          findsSrcRef.current.addFeatures(rowsToFeatures(findRows));
        }
      );

      return;
    }

    const uuid = currData.uuid;

    // 1. All geom_contexts rows for this context (both direct and ASU-parented).
    //    Table lists everything; layers split on parent_type.
    loadAllData(
      `geom_contexts?context_uuid=eq.${uuid}`,
      (rows) => {
        const contextRows = rows.filter(r => r.parent_type !== 'ASU');
        const asuRows     = rows.filter(r => r.parent_type === 'ASU');

        contextSrcRef.current.clear();
        contextSrcRef.current.addFeatures(rowsToFeatures(contextRows));
        asusSrcRef.current.clear();
        asusSrcRef.current.addFeatures(rowsToFeatures(asuRows));

        setGeomRows(rows);
        fitToContext([
          ...contextSrcRef.current.getFeatures(),
          ...asusSrcRef.current.getFeatures(),
        ]);

        // geom_contexts.trench_uuid added by migration 035
        const trenchUuid = rows[0]?.trench_uuid ?? null;
        if (!trenchUuid) return;

        // 2. Sibling contexts — same trench uuid, different context uuid,
        //    and exclude ASU-parented geoms (they render on the asus layer).
        loadAllData(
          `geom_contexts?trench_uuid=eq.${trenchUuid}&context_uuid=neq.${uuid}&parent_type=neq.ASU`,
          (sibRows) => {
            siblingsSrcRef.current.clear();
            siblingsSrcRef.current.addFeatures(rowsToFeatures(sibRows));
          }
        );

        // 3. Parent trench outline — UUID join against list_trenches
        loadAllData(
          `list_trenches?uuid=eq.${trenchUuid}&select=uuid,identifier,title,geom`,
          (trRows) => {
            trenchSrcRef.current.clear();
            trenchSrcRef.current.addFeatures(rowsToFeatures(trRows));
          }
        );

        // 4. Topo points for this trench only
        loadAllData(
          `list_topo?trench=eq.${trenchUuid}&select=uuid,identifier,topo_point_type,geom,z&status=neq.removed`,
          (topoRows) => {
            topoSrcRef.current.clear();
            topoSrcRef.current.addFeatures(rowsToFeatures(topoRows));
          }
        );
      }
    );

    // 5. Finds linked to this context (point geometries)
    loadAllData(
      `list_finds?context_uuid=eq.${uuid}&select=uuid,identifier,geom&status=neq.removed`,
      (findRows) => {
        findsSrcRef.current.clear();
        findsSrcRef.current.addFeatures(rowsToFeatures(findRows));
      }
    );
  }, [currData?.uuid, refreshKey, dataVersion, globalMode]);

  // ── Helpers ────────────────────────────────────────────────────────────────

  function rowsToFeatures(rows) {
    return rows
      .filter(row => row.geom)
      .map(row => {
        const { geom, ...props } = row;
        try {
          return geojsonFormat.readFeature({ type: 'Feature', geometry: geom, properties: props });
        } catch (e) {
          console.warn('ContextMap: could not parse geometry for row', row.uuid, e);
          return null;
        }
      })
      .filter(Boolean);
  }

  function fitToContext(features) {
    if (!olMapRef.current || features.length === 0) return;
    const tmpSource = new VectorSource({ features });
    const extent = tmpSource.getExtent();
    if (!isFinite(extent[0])) return;
    olMapRef.current.getView().fit(extent, {
      padding: [60, 60, 60, 60],
      maxZoom: 22,
      duration: 400,
    });
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <ScrollSheet id="map" scrollable>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>

        {/* GPS status bar (shared with CesiumMap; singleton connection) */}
        <GpsInfoBar
          onCapture={(pt) => setCapturedPoints(prev => [...prev, pt])}
          onNewGeometry={editMode ? openAdd : undefined}
        >
          <span className="ol-map-touch-overlay">
            <IconButton
              onClick={(e) => setLayersAnchor(e.currentTarget)}
              title="Show / hide database layers"
            >
              <LayersIcon />
            </IconButton>
            <MeasureButton measure={measure} framed={false} />
          </span>
        </GpsInfoBar>

        {/* Shared DB-layer toggle panel */}
        <Popover
          open={Boolean(layersAnchor)}
          anchorEl={layersAnchor}
          onClose={() => setLayersAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          <Box sx={{ p: 1.5, minWidth: 200 }}>
            <DataLayersPanel />
            <RasterLayersPanel rasters={rasters} />
          </Box>
        </Popover>

        {/* Map — upper portion */}
        <div style={{ flex: '1 1 60%', position: 'relative', minHeight: 0 }}>
          <div ref={mapRef} style={{ width: '100%', height: '100%' }} />
          <MeasurePanel measure={measure} />

          {/* Popup overlay element — OL controls its position */}
          <div ref={popupRef}>
            <MapPopup
              content={popupContent}
              onClose={() => {
                overlayRef.current?.setPosition(undefined);
                setPopupContent(null);
              }}
            />
          </div>
        </div>

        {/* Geometry table — lower portion. Hidden in globalMode: there the
            list is rendered in the page-level TableDrawer instead so it can
            be filtered/searched together with the rest of the dataset. */}
        {!globalMode && (
        <div
          ref={tableScrollRef}
          style={{ flex: '0 0 40%', overflow: 'auto', borderTop: '1px solid #ddd', display: 'flex', flexDirection: 'column' }}
        >

          {/* Toolbar */}
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5,
            borderBottom: '1px solid #eee', bgcolor: '#fafafa', flexShrink: 0,
          }}>
            <Button
              size="small"
              variant="contained"
              startIcon={<AddIcon />}
              onClick={openAdd}
              disabled={globalMode || !currData?.uuid}
              sx={{ display: (globalMode || !editMode) ? 'none' : undefined }}
            >
              Add geometry
            </Button>
          </Box>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f5f5f5', position: 'sticky', top: 0 }}>
                {TABLE_COLS.filter(c => editMode || c.key !== '__actions').map(c => {
                  const isSorted = sortKey === c.key;
                  const canSort  = c.sortable !== false && c.key !== '__actions';
                  const arrow    = isSorted ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
                  return (
                    <th
                      key={c.key}
                      onClick={canSort ? () => handleSortClick(c) : undefined}
                      style={{
                        padding: '6px 8px',
                        textAlign: 'left',
                        fontWeight: 600,
                        borderBottom: '1px solid #ddd',
                        cursor: canSort ? 'pointer' : 'default',
                        userSelect: 'none',
                        whiteSpace: 'nowrap',
                      }}
                      title={canSort ? 'Click to sort' : undefined}
                    >
                      {c.label}{arrow}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {geomRows.length === 0 ? (
                <tr>
                  <td colSpan={TABLE_COLS.length} style={{ padding: '10px 8px', color: '#888', fontStyle: 'italic' }}>
                    No geometries recorded
                  </td>
                </tr>
              ) : (
                sortedRows.map((row, i) => {
                  const isSelected = row.uuid === selectedUuid;
                  return (
                    <tr
                      key={row.uuid ?? i}
                      ref={el => { if (el && row.uuid) rowRefsRef.current[row.uuid] = el; }}
                      onClick={() => {
                        if (!row.uuid) return;
                        const isDeselect = row.uuid === selectedUuid;
                        const next = isDeselect ? null : row.uuid;
                        selectedUuidRef.current = next;
                        setSelectedUuid(next);
                        contextSrcRef.current.changed();
                        asusSrcRef.current.changed();
                        if (!isDeselect) {
                          // Look in both the context layer and the ASU layer
                          // so child-ASU rows are also pannable.
                          const findFeature = (uuid) =>
                            contextSrcRef.current.getFeatures().find(f => f.get('uuid') === uuid)
                            ?? asusSrcRef.current.getFeatures().find(f => f.get('uuid') === uuid);
                          const feature = findFeature(row.uuid);
                          if (feature && olMapRef.current) {
                            const geom = feature.getGeometry();
                            if (geom) {
                              olMapRef.current.getView().fit(geom.getExtent(), {
                                padding: [80, 80, 80, 80],
                                maxZoom: 22,
                                duration: 300,
                              });
                            }
                          }
                        }
                        // Always hide any open popup when interacting via the table.
                        overlayRef.current?.setPosition(undefined);
                        setPopupContent(null);
                      }}
                      style={{
                        background: isSelected ? '#fff3cd' : (i % 2 === 0 ? 'white' : '#fafafa'),
                        cursor: 'pointer',
                        outline: isSelected ? '2px solid #f5a623' : 'none',
                        outlineOffset: '-2px',
                      }}
                    >
                      {TABLE_COLS.filter(c => editMode || c.key !== '__actions').map(c => {
                        if (c.key === '__actions') {
                          return (
                            <td key={c.key} style={{ padding: '2px 4px', borderBottom: '1px solid #eee', whiteSpace: 'nowrap', textAlign: 'left' }}>
                              <Tooltip title="Edit geometry">
                                <span>
                                  <IconButton size="small" onClick={(e) => { e.stopPropagation(); openEdit(row); }}>
                                    <EditIcon fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title="Duplicate geometry">
                                <span>
                                  <IconButton size="small" onClick={(e) => { e.stopPropagation(); openDuplicate(row); }}>
                                    <ContentCopyIcon fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title="Move geometry to another context / ASU">
                                <span>
                                  <IconButton size="small" onClick={(e) => { e.stopPropagation(); openMove(row); }}>
                                    <DriveFileMoveIcon fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title="Delete geometry">
                                <span>
                                  <IconButton size="small" onClick={(e) => { e.stopPropagation(); openDelete(row); }}>
                                    <DeleteIcon fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                            </td>
                          );
                        }
                        return (
                          <td key={c.key} style={{ padding: '5px 8px', borderBottom: '1px solid #eee' }}>
                            {c.render ? c.render(row) : (row[c.key] ?? '')}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Captured points — OCR-friendly cards */}
        <CapturedPointsList
          points={capturedPoints}
          onClear={() => setCapturedPoints([])}
          onDeleteOne={(key) => setCapturedPoints(prev => prev.filter(p => p.key !== key))}
        />

      </div>

      <GeoEditMode
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        onSaved={handleEditorSaved}
        currData={currData}
        currentFix={currentFix}
        mode={editorMode}
        sourceRow={editorSource}
      />

      <DeleteGeometryDialog
        open={Boolean(deleteRow)}
        row={deleteRow}
        onClose={() => setDeleteRow(null)}
        onDone={handleRowActionDone}
      />

      <MoveGeometryDialog
        open={Boolean(moveRow)}
        row={moveRow}
        onClose={() => setMoveRow(null)}
        onDone={handleRowActionDone}
      />
    </ScrollSheet>
  );
};

export default ContextMap;

