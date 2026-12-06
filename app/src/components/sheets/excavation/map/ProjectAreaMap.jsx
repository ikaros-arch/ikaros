/**
 * ProjectAreaMap.jsx
 *
 * OL map sheet used on the Project and Area pages. Shows:
 *   – the parent record's own geometry as a dashed outline
 *   – all child trenches of the project / area, with title labels
 *
 * Includes a pencil-toggle edit mode that lets the user draw / modify /
 * delete a polygon for the parent record's `geom` column. Editing is
 * fully manual (no GNSS) and 2D-only (no Z values), then saved with a
 * direct PATCH to the supplied edit endpoint.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'ol/ol.css';
import './olTouch.css';

import { Map, View, Overlay } from 'ol';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import LayerGroup from 'ol/layer/Group';
import GeoJSON from 'ol/format/GeoJSON';
import { Style, Fill, Stroke, Text } from 'ol/style';
import { Draw, Modify, Snap } from 'ol/interaction';
import { click } from 'ol/events/condition';

import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import LayersIcon from '@mui/icons-material/Layers';
import EditIcon from '@mui/icons-material/Edit';
import EditOffIcon from '@mui/icons-material/EditOff';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import SaveIcon from '@mui/icons-material/Save';
import UndoIcon from '@mui/icons-material/Undo';

import { useDataLoader } from 'hooks/useDataLoader';
import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { makeRequest } from 'services/query';
import { ScrollSheet } from 'components/layout/Sheets';
import MapPopup from './MapPopup';
import { buildRecordRoute, buildThumbnailQuery } from './mapPopupHelpers';
import DataLayersPanel from './DataLayersPanel';
import RasterLayersPanel from './RasterLayersPanel';
import { useMapRasters } from 'hooks/useMapRasters';
import { useMeasureTool } from 'hooks/useMeasureTool';
import { MeasureButton, MeasurePanel } from './MeasureTool';
import {
  SITE_PROJECTION,
  SITE_CENTER_UTM,
  SITE_EXTENT,
  createBasemapLayers,
} from './olSetup';
import { trenchOutlineStyle } from './styles';

const geojsonFormat = new GeoJSON({
  dataProjection:    SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

// Dashed outline used to draw the parent record's own polygon(s).
const selfOutlineStyle = (feature) => {
  const title = feature && (feature.get('title') || feature.get('identifier'));
  return new Style({
    fill: new Fill({ color: 'rgba(33, 150, 243, 0.05)' }),
    stroke: new Stroke({
      color: '#1565c0', width: 2.5, lineDash: [8, 6],
    }),
    text: title ? new Text({
      text: String(title),
      font: 'bold 13px Arial, sans-serif',
      fill: new Fill({ color: '#0d47a1' }),
      stroke: new Stroke({ color: '#fff', width: 3 }),
      overflow: true,
      placement: 'point',
    }) : undefined,
  });
};

// Style used while the polygon is being drawn / modified.
const editStyle = () => new Style({
  fill:   new Fill({ color: 'rgba(255, 193, 7, 0.18)' }),
  stroke: new Stroke({ color: '#f57c00', width: 3 }),
});

// Related project outlines (parent / child). Use a similar dashed style
// to the self outline but with different colours so they're distinguishable.
const relatedProjectStyle = (strokeColour, textColour) => (feature) => {
  const title = feature && (feature.get('title') || feature.get('identifier'));
  return new Style({
    fill: new Fill({ color: 'rgba(120, 120, 120, 0.04)' }),
    stroke: new Stroke({
      color: strokeColour, width: 2, lineDash: [4, 4],
    }),
    text: title ? new Text({
      text: String(title),
      font: 'italic 12px Arial, sans-serif',
      fill: new Fill({ color: textColour }),
      stroke: new Stroke({ color: '#fff', width: 3 }),
      overflow: true,
      placement: 'point',
    }) : undefined,
  });
};
const parentProjectStyle = relatedProjectStyle('#6a1b9a', '#4a148c'); // purple
const childProjectStyle  = relatedProjectStyle('#2e7d32', '#1b5e20'); // green

// Strip Z coordinates from any GeoJSON geometry. Project/area outlines are
// drawn on a 2D basemap with no elevation source, so we never want to write
// undefined Z values back to the database.
function strip2D(geometry) {
  if (!geometry || !geometry.coordinates) return geometry;
  const drop = (coord) => coord.length > 2 ? [coord[0], coord[1]] : coord;
  const walk = (c) => Array.isArray(c[0]) ? c.map(walk) : drop(c);
  return { ...geometry, coordinates: walk(geometry.coordinates) };
}

function featuresToGeometryCollection(features) {
  if (!features || features.length === 0) return null;
  return {
    type: 'GeometryCollection',
    geometries: features.map(f => strip2D(JSON.parse(geojsonFormat.writeGeometry(f.getGeometry())))),
  };
}

function parseSelfGeom(geom) {
  if (!geom) return null;
  if (typeof geom === 'string') {
    try { return JSON.parse(geom); } catch { return null; }
  }
  return geom;
}

const LAYERS_PROJECT = [
  { key: 'self',          label: 'This polygon'   },
  { key: 'parentProject', label: 'Parent project' },
  { key: 'childProjects', label: 'Child projects' },
  { key: 'trenches',      label: 'Trenches'       },
];
const LAYERS_AREA = [
  { key: 'self',     label: 'This polygon' },
  { key: 'trenches', label: 'Trenches'     },
];

const ProjectAreaMap = ({ currData, setCurrData, editTable, trenchFilter }) => {
  const mapRef     = useRef(null);
  const olMapRef   = useRef(null);
  const popupRef   = useRef(null);
  const overlayRef = useRef(null);

  const selfSrcRef     = useRef(new VectorSource());
  const trenchesSrcRef = useRef(new VectorSource());
  const editSrcRef     = useRef(new VectorSource());
  const parentProjectSrcRef = useRef(new VectorSource());
  const childProjectsSrcRef = useRef(new VectorSource());

  const drawInteractionRef   = useRef(null);
  const modifyInteractionRef = useRef(null);
  const snapInteractionRef   = useRef(null);
  const deleteListenerRef    = useRef(null);

  const dbLayersRef = useRef({});
  const editModeRef = useRef(false);
  const [popupContent, setPopupContent] = useState(null);
  const [layersAnchor, setLayersAnchor] = useState(null);
  const [editMode, setEditMode] = useState(false);
  // Measuring and editing both draw on the map: not at once.
  const measure = useMeasureTool(olMapRef, { disabled: editMode });
  const [drawing, setDrawing]   = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving]     = useState(false);

  const { loadAllData } = useDataLoader();
  const { visibility: dbLayerVisibility } = useMapLayerVisibility();

  useEffect(() => { editModeRef.current = editMode; }, [editMode]);

  // ── Layer visibility from shared store ───────────────────────────────────
  useEffect(() => {
    const layers = dbLayersRef.current;
    if (!layers) return;
    Object.entries(layers).forEach(([key, layer]) => {
      if (layer?.setVisible) layer.setVisible(dbLayerVisibility[key] !== false);
    });
  }, [dbLayerVisibility]);

  // ── Initialise map once ──────────────────────────────────────────────────
  useEffect(() => {
    if (olMapRef.current || !mapRef.current || !popupRef.current) return;

    const basemapLayers = createBasemapLayers();

    const trenchesLayer = new VectorLayer({
      title: 'Trenches', source: trenchesSrcRef.current, style: trenchOutlineStyle,
    });
    const selfLayer = new VectorLayer({
      title: 'This polygon', source: selfSrcRef.current,
      style: selfOutlineStyle, zIndex: 20,
    });
    const editLayer = new VectorLayer({
      title: 'Editing', source: editSrcRef.current,
      style: editStyle, zIndex: 30,
    });
    const parentProjectLayer = new VectorLayer({
      title: 'Parent project', source: parentProjectSrcRef.current,
      style: parentProjectStyle, zIndex: 15,
    });
    const childProjectsLayer = new VectorLayer({
      title: 'Child projects', source: childProjectsSrcRef.current,
      style: childProjectStyle, zIndex: 16,
    });

    dbLayersRef.current = {
      trenches:      trenchesLayer,
      self:          selfLayer,
      parentProject: parentProjectLayer,
      childProjects: childProjectsLayer,
    };

    const basemapGroup = new LayerGroup({
      title: 'Basemaps', fold: 'open', layers: basemapLayers,
    });
    const dataGroup = new LayerGroup({
      title: 'Data', fold: 'open',
      layers: [trenchesLayer, parentProjectLayer, childProjectsLayer, selfLayer, editLayer],
    });

    overlayRef.current = new Overlay({
      element: popupRef.current,
      autoPan: { animation: { duration: 250 } },
      positioning: 'bottom-center',
      stopEvent: true,
    });

    olMapRef.current = new Map({
      target: mapRef.current,
      layers: [basemapGroup, dataGroup],
      overlays: [overlayRef.current],
      view: new View({
        projection: SITE_PROJECTION,
        center: SITE_CENTER_UTM,
        zoom: 14,
        extent: SITE_EXTENT,
      }),
    });

    // Click popup for trenches (only when not editing)
    olMapRef.current.on('singleclick', (evt) => {
      if (editModeRef.current) return;
      let hit = null;
      olMapRef.current.forEachFeatureAtPixel(evt.pixel, (feature, layer) => {
        if (hit) return;
        hit = { feature, layer };
      }, { layerFilter: (l) => (
        l === trenchesLayer || l === selfLayer
        || l === parentProjectLayer || l === childProjectsLayer
      ) });

      if (hit) {
        const f = hit.feature;
        const props = f.getProperties();
        let recordType = null;
        let badge = null;
        let navLabel = 'Open record';
        if (hit.layer === selfLayer) {
          badge = 'This area';
        } else if (hit.layer === trenchesLayer) {
          recordType = 'Trench';
          badge = 'Trench';
          navLabel = 'Open trench';
        } else if (hit.layer === parentProjectLayer) {
          recordType = 'Project';
          badge = 'Parent project';
          navLabel = 'Open project';
        } else if (hit.layer === childProjectsLayer) {
          recordType = 'Project';
          badge = 'Child project';
          navLabel = 'Open project';
        }
        const identifier = props.title || props.identifier || '';
        setPopupContent({
          recordType,
          identifier,
          geometryType: props.geometry_type || 'Polygon',
          description: props.description || '',
          parentChain: [],
          badge,
          navTo: recordType ? buildRecordRoute(recordType, props) : null,
          navLabel,
          thumbnailQuery: buildThumbnailQuery(recordType, props),
        });
        overlayRef.current.setPosition(evt.coordinate);
      } else {
        overlayRef.current.setPosition(undefined);
        setPopupContent(null);
      }
    });

    return () => {
      olMapRef.current.setTarget(null);
      olMapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // An area's own rasters (those of no trench) as switchable layers (#71). Not on a project's map.
  // After the effect above: the map must exist when the hook's effects run.
  const rasterArea = editTable === 'edit_area' && currData?.uuid ? currData.uuid : null;
  const rasterScope = useMemo(() => (rasterArea ? { area: rasterArea } : null), [rasterArea]);
  const rasters = useMapRasters(olMapRef, rasterScope);

  // ── Load layers when currData changes ───────────────────────────────────
  useEffect(() => {
    selfSrcRef.current.clear();
    trenchesSrcRef.current.clear();
    editSrcRef.current.clear();
    parentProjectSrcRef.current.clear();
    childProjectsSrcRef.current.clear();
    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);
    // Leaving edit mode whenever the record changes avoids losing track
    // of which row we're editing.
    teardownEditTools();
    setEditMode(false);
    setDrawing(false);
    setDeleting(false);

    if (!currData || currData === true) return;

    // Self polygon
    const selfGeom = parseSelfGeom(currData.geom);
    if (selfGeom) {
      try {
        if (selfGeom.type === 'GeometryCollection') {
          for (const g of selfGeom.geometries || []) {
            selfSrcRef.current.addFeature(
              geojsonFormat.readFeature({ type: 'Feature', geometry: g, properties: { title: currData.title || currData.identifier } })
            );
          }
        } else {
          selfSrcRef.current.addFeature(
            geojsonFormat.readFeature({ type: 'Feature', geometry: selfGeom, properties: { title: currData.title || currData.identifier } })
          );
        }
      } catch (e) {
        console.warn('ProjectAreaMap: could not parse self geom', e);
      }
    }

    // Child trenches
    if (trenchFilter && currData?.uuid) {
      loadAllData(
        `list_trenches?${trenchFilter}&select=uuid,identifier,title,geom`,
        (rows) => {
          trenchesSrcRef.current.clear();
          trenchesSrcRef.current.addFeatures(rowsToFeatures(rows));
          fitAllLayers();
        }
      );
    }

    // Parent / child projects (only meaningful on the Project page)
    if (editTable === 'edit_project' && currData?.uuid) {
      if (currData.parent) {
        loadAllData(
          `edit_project?uuid=eq.${currData.parent}&select=uuid,title,geom`,
          (rows) => {
            parentProjectSrcRef.current.clear();
            parentProjectSrcRef.current.addFeatures(rowsToFeatures(rows));
            fitAllLayers();
          }
        );
      }
      loadAllData(
        `edit_project?parent=eq.${currData.uuid}&select=uuid,title,geom`,
        (rows) => {
          childProjectsSrcRef.current.clear();
          childProjectsSrcRef.current.addFeatures(rowsToFeatures(rows));
          fitAllLayers();
        }
      );
    }
    fitAllLayers();
  }, [currData?.uuid, currData?.geom]);

  // ── Edit-mode interaction lifecycle ─────────────────────────────────────
  function teardownEditTools() {
    const m = olMapRef.current;
    if (!m) return;
    if (drawInteractionRef.current)   { m.removeInteraction(drawInteractionRef.current);   drawInteractionRef.current = null; }
    if (modifyInteractionRef.current) { m.removeInteraction(modifyInteractionRef.current); modifyInteractionRef.current = null; }
    if (snapInteractionRef.current)   { m.removeInteraction(snapInteractionRef.current);   snapInteractionRef.current = null; }
    if (deleteListenerRef.current)    { m.un('singleclick', deleteListenerRef.current);    deleteListenerRef.current = null; }
  }

  function enterEditMode() {
    if (!olMapRef.current) return;
    // Move the existing self geometries into the edit source so the user
    // can modify them in place.
    editSrcRef.current.clear();
    const features = selfSrcRef.current.getFeatures().map(f => f.clone());
    editSrcRef.current.addFeatures(features);
    selfSrcRef.current.clear();

    const modify = new Modify({ source: editSrcRef.current });
    const snap   = new Snap({ source: editSrcRef.current });
    olMapRef.current.addInteraction(modify);
    olMapRef.current.addInteraction(snap);
    modifyInteractionRef.current = modify;
    snapInteractionRef.current   = snap;

    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);
    setEditMode(true);
  }

  function cancelEdit() {
    teardownEditTools();
    editSrcRef.current.clear();
    // Re-render the original self geom
    const selfGeom = parseSelfGeom(currData?.geom);
    if (selfGeom) {
      try {
        if (selfGeom.type === 'GeometryCollection') {
          for (const g of selfGeom.geometries || []) {
            selfSrcRef.current.addFeature(
              geojsonFormat.readFeature({ type: 'Feature', geometry: g, properties: { title: currData.title || currData.identifier } })
            );
          }
        } else {
          selfSrcRef.current.addFeature(
            geojsonFormat.readFeature({ type: 'Feature', geometry: selfGeom, properties: { title: currData.title || currData.identifier } })
          );
        }
      } catch (e) { /* ignore */ }
    }
    setEditMode(false);
    setDrawing(false);
    setDeleting(false);
  }

  function toggleDraw() {
    if (!olMapRef.current) return;
    if (drawInteractionRef.current) {
      olMapRef.current.removeInteraction(drawInteractionRef.current);
      drawInteractionRef.current = null;
      setDrawing(false);
      return;
    }
    if (deleting) toggleDelete();
    const draw = new Draw({
      source: editSrcRef.current,
      type: 'Polygon',
    });
    olMapRef.current.addInteraction(draw);
    drawInteractionRef.current = draw;
    setDrawing(true);
  }

  function toggleDelete() {
    if (!olMapRef.current) return;
    if (deleteListenerRef.current) {
      olMapRef.current.un('singleclick', deleteListenerRef.current);
      deleteListenerRef.current = null;
      setDeleting(false);
      return;
    }
    if (drawing) toggleDraw();
    const handler = (evt) => {
      olMapRef.current.forEachFeatureAtPixel(evt.pixel, (feature, layer) => {
        if (layer && layer.getSource && layer.getSource() === editSrcRef.current) {
          editSrcRef.current.removeFeature(feature);
        }
      });
    };
    olMapRef.current.on('singleclick', handler);
    deleteListenerRef.current = handler;
    setDeleting(true);
  }

  async function saveEdit() {
    if (!currData?.uuid || !editTable) return;
    setSaving(true);
    const features = editSrcRef.current.getFeatures();
    const geom = features.length > 0 ? featuresToGeometryCollection(features) : null;
    try {
      const updated = await makeRequest(
        'PATCH',
        `${editTable}?uuid=eq.${currData.uuid}`,
        { geom },
        { 'Prefer': 'return=representation', 'Content-Type': 'application/json' },
      );
      const row = Array.isArray(updated) ? updated[0] : updated;
      if (row && setCurrData) {
        // PostgREST returns the row with geom serialised to GeoJSON.
        setCurrData({ ...currData, ...row });
      } else if (setCurrData) {
        setCurrData({ ...currData, geom });
      }
      teardownEditTools();
      editSrcRef.current.clear();
      setEditMode(false);
      setDrawing(false);
      setDeleting(false);
    } catch (e) {
      console.error('ProjectAreaMap: save failed', e);
      // Leave the user in edit mode so they can retry.
    } finally {
      setSaving(false);
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────
  function rowsToFeatures(rows) {
    return rows
      .filter(row => row.geom)
      .map(row => {
        const { geom, ...props } = row;
        try {
          return geojsonFormat.readFeature({ type: 'Feature', geometry: geom, properties: props });
        } catch (e) {
          console.warn('ProjectAreaMap: could not parse geometry for row', row.uuid, e);
          return null;
        }
      })
      .filter(Boolean);
  }

  function fitAllLayers() {
    if (!olMapRef.current) return;
    const features = [
      ...selfSrcRef.current.getFeatures(),
      ...trenchesSrcRef.current.getFeatures(),
      ...editSrcRef.current.getFeatures(),
      ...parentProjectSrcRef.current.getFeatures(),
      ...childProjectsSrcRef.current.getFeatures(),
    ];
    if (features.length === 0) return;
    const tmp = new VectorSource({ features });
    const extent = tmp.getExtent();
    if (!isFinite(extent[0])) return;
    olMapRef.current.getView().fit(extent, {
      padding: [60, 60, 60, 60],
      maxZoom: 22,
      duration: 400,
    });
  }

  return (
    <ScrollSheet id="map" scrollable>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>

        {/* Top-right: layers, measure and edit toggles */}
        <Box className="ol-map-touch-overlay" sx={{ position: 'absolute', top: 8, right: 8, zIndex: 5, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box sx={{ bgcolor: 'background.paper', borderRadius: 1, boxShadow: 1 }}>
            <IconButton onClick={(e) => setLayersAnchor(e.currentTarget)} title="Show / hide layers">
              <LayersIcon />
            </IconButton>
          </Box>
          <MeasureButton measure={measure} />
          {currData?.uuid && (
            <Box sx={{ bgcolor: 'background.paper', borderRadius: 1, boxShadow: 1 }}>
              <IconButton
                onClick={() => editMode ? cancelEdit() : enterEditMode()}
                title={editMode ? 'Cancel editing' : 'Edit polygon'}
                color={editMode ? 'warning' : 'default'}
              >
                {editMode ? <EditOffIcon /> : <EditIcon />}
              </IconButton>
            </Box>
          )}
        </Box>

        <Popover
          open={Boolean(layersAnchor)}
          anchorEl={layersAnchor}
          onClose={() => setLayersAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          <Box sx={{ p: 1.5, minWidth: 200 }}>
            <DataLayersPanel layers={editTable === 'edit_project' ? LAYERS_PROJECT : LAYERS_AREA} />
            <RasterLayersPanel rasters={rasters} />
          </Box>
        </Popover>

        {/* Bottom-centre: edit toolbar */}
        {editMode && (
          <Box
            className="ol-map-touch-overlay"
            sx={{
              position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)',
              zIndex: 5, bgcolor: 'background.paper', borderRadius: 1, boxShadow: 2,
              p: 1,
            }}
          >
            <Stack direction="row" spacing={1} sx={{
              alignItems: "center"
            }}>
              <Button
                variant={drawing ? 'contained' : 'outlined'}
                color={drawing ? 'warning' : 'primary'}
                startIcon={<AddIcon />}
                onClick={toggleDraw}
                size="small"
              >
                {drawing ? 'Stop drawing' : 'Draw polygon'}
              </Button>
              <Button
                variant={deleting ? 'contained' : 'outlined'}
                color={deleting ? 'error' : 'primary'}
                startIcon={<DeleteIcon />}
                onClick={toggleDelete}
                size="small"
              >
                {deleting ? 'Stop deleting' : 'Delete polygon'}
              </Button>
              <Button
                variant="outlined"
                startIcon={<UndoIcon />}
                onClick={cancelEdit}
                size="small"
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                variant="contained"
                color="success"
                startIcon={<SaveIcon />}
                onClick={saveEdit}
                size="small"
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </Stack>
          </Box>
        )}

        <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
          <div ref={mapRef} style={{ width: '100%', height: '100%' }} />
          <MeasurePanel measure={measure} />
          <div ref={popupRef}>
            <MapPopup
              content={popupContent}
              onClose={() => { overlayRef.current?.setPosition(undefined); setPopupContent(null); }}
            />
          </div>
        </div>
      </div>
    </ScrollSheet>
  );
};

export default ProjectAreaMap;
