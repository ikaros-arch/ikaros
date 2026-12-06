/**
 * TrenchMap.jsx
 *
 * Read-only OL map sheet for the Trench page. Shows:
 *   – the current trench outline (highlighted, with title label)
 *   – sibling trenches (lighter outline + label) for spatial context
 *   – all context geometries that fall within the current trench
 *   – bags and finds collected within the current trench
 *
 * Mirrors RelatedContextMap.jsx but tuned for the Trench view.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'ol/ol.css';
import './olTouch.css';

import { Map, View, Overlay } from 'ol';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import LayerGroup from 'ol/layer/Group';
import GeoJSON from 'ol/format/GeoJSON';
import { Style, Fill, Stroke, Circle as CircleStyle } from 'ol/style';

import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import LayersIcon from '@mui/icons-material/Layers';

import { useDataLoader } from 'hooks/useDataLoader';
import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { ScrollSheet } from 'components/layout/Sheets';
import { useStore } from '@/stores/store';
import MapPopup from './MapPopup';
import { buildRecordRoute, buildThumbnailQuery } from './mapPopupHelpers';
import DataLayersPanel from './DataLayersPanel';
import RasterLayersPanel from './RasterLayersPanel';
import { useMapRasters } from 'hooks/useMapRasters';
import {
  SITE_PROJECTION,
  SITE_CENTER_UTM,
  SITE_EXTENT,
  createBasemapLayers,
} from './olSetup';
import {
  contextFeatureStyle,
  topoPointStyle,
  currentTrenchStyle,
  siblingTrenchStyle,
} from './styles';
import { useMeasureTool } from 'hooks/useMeasureTool';
import { MeasureButton, MeasurePanel } from './MeasureTool';

// Layer toggles shown in this map's layers popover. Keys live in the shared
// useMapLayerVisibility store and intentionally don't overlap with the
// Context/Bag map's keys.
const TRENCH_LAYER_DEFS = [
  { key: 'currentTrench',   label: 'This trench'   },
  { key: 'siblingTrenches', label: 'Other trenches'},
  { key: 'trenchContext',   label: 'Contexts'      },
  { key: 'trenchBags',      label: 'Bags'          },
  { key: 'trenchFinds',     label: 'Finds'         },
  { key: 'topo',            label: 'Survey points' },
];

// Small unlabelled markers — a trench can easily contain hundreds of
// bags/finds, so labels would be unreadable at trench-overview zoom.
const bagDotStyle = () => new Style({
  image: new CircleStyle({
    radius: 4,
    fill: new Fill({ color: '#ffd400' }),
    stroke: new Stroke({ color: '#7a5a00', width: 1 }),
  }),
});
const findDotStyle = () => new Style({
  image: new CircleStyle({
    radius: 3.5,
    fill: new Fill({ color: '#e53935' }),
    stroke: new Stroke({ color: '#5d0000', width: 1 }),
  }),
});

const geojsonFormat = new GeoJSON({
  dataProjection:    SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

const pickUuid = (row, ...keys) => {
  if (!row) return null;
  for (const k of keys) {
    const v = row[k];
    if (v && typeof v === 'string' && v.length >= 8) return v;
  }
  return null;
};

const TrenchMap = ({ currData }) => {
  const mapRef     = useRef(null);
  const olMapRef   = useRef(null);
  const measure = useMeasureTool(olMapRef);
  const popupRef   = useRef(null);
  const overlayRef = useRef(null);

  const contextSrcRef        = useRef(new VectorSource());
  const trenchSrcRef         = useRef(new VectorSource());
  const siblingTrenchesSrcRef = useRef(new VectorSource());
  const topoSrcRef           = useRef(new VectorSource());
  const bagsSrcRef           = useRef(new VectorSource());
  const findsSrcRef          = useRef(new VectorSource());

  const dbLayersRef = useRef({});
  const [popupContent, setPopupContent] = useState(null);
  const [layersAnchor, setLayersAnchor] = useState(null);

  const bagCategoryTerms = useStore((state) => state.terms?.bag_category) || null;

  const { loadAllData } = useDataLoader();
  const { visibility: dbLayerVisibility } = useMapLayerVisibility();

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

    const siblingTrenchesLayer = new VectorLayer({
      title: 'Other trenches', source: siblingTrenchesSrcRef.current,
      style: siblingTrenchStyle,
    });
    const trenchLayer = new VectorLayer({
      title: 'Current trench', source: trenchSrcRef.current,
      style: currentTrenchStyle, zIndex: 20,
    });
    const topoLayer = new VectorLayer({
      title: 'Survey points', source: topoSrcRef.current, style: topoPointStyle,
    });
    const contextLayer = new VectorLayer({
      title: 'Context', source: contextSrcRef.current, style: contextFeatureStyle,
    });
    const bagsLayer = new VectorLayer({
      title: 'Bags', source: bagsSrcRef.current, style: bagDotStyle, zIndex: 30,
    });
    const findsLayer = new VectorLayer({
      title: 'Finds', source: findsSrcRef.current, style: findDotStyle, zIndex: 31,
    });

    dbLayersRef.current = {
      siblingTrenches: siblingTrenchesLayer,
      currentTrench:   trenchLayer,
      topo:            topoLayer,
      trenchContext:   contextLayer,
      trenchBags:      bagsLayer,
      trenchFinds:     findsLayer,
    };

    const basemapGroup = new LayerGroup({
      title: 'Basemaps', fold: 'open', layers: basemapLayers,
    });
    const referenceGroup = new LayerGroup({
      title: 'Reference', fold: 'open',
      layers: [siblingTrenchesLayer, trenchLayer, topoLayer],
    });
    const contextGroup = new LayerGroup({
      title: 'Context', fold: 'open',
      layers: [contextLayer],
    });
    const recordGroup = new LayerGroup({
      title: 'Records', fold: 'open',
      layers: [bagsLayer, findsLayer],
    });

    overlayRef.current = new Overlay({
      element: popupRef.current,
      autoPan: { animation: { duration: 250 } },
      positioning: 'bottom-center',
      stopEvent: true,
    });

    olMapRef.current = new Map({
      target: mapRef.current,
      layers: [basemapGroup, referenceGroup, contextGroup, recordGroup],
      overlays: [overlayRef.current],
      view: new View({
        projection: SITE_PROJECTION,
        center: SITE_CENTER_UTM,
        zoom: 16,
        extent: SITE_EXTENT,
      }),
    });

    olMapRef.current.on('singleclick', (evt) => {
      let hit = null;
      olMapRef.current.forEachFeatureAtPixel(evt.pixel, (feature, layer) => {
        if (hit) return;
        hit = { feature, layer };
      }, { layerFilter: (l) => l === contextLayer
                            || l === siblingTrenchesLayer
                            || l === bagsLayer
                            || l === findsLayer });

      if (hit) {
        const f = hit.feature;
        const props = f.getProperties();
        let recordType = 'Context';
        let badge = null;
        let badgeColor = '#7a5a00';
        let identifier = props.context_label || '';
        let geometryType = props.geometry_type || '—';
        let navLabel = 'Open context';
        if (hit.layer === siblingTrenchesLayer) {
          recordType = 'Trench';
          badge = 'Other trench';
          badgeColor = '#666';
          identifier = props.title || props.identifier || '';
          geometryType = 'Trench outline';
          navLabel = 'Open trench';
        } else if (hit.layer === bagsLayer) {
          recordType = 'Bag';
          badge = 'Bag';
          identifier = props.identifier || '';
          geometryType = 'Point';
          navLabel = 'Open bag';
        } else if (hit.layer === findsLayer) {
          recordType = 'Find';
          badge = 'Find';
          identifier = props.identifier || '';
          geometryType = 'Point';
          navLabel = 'Open find';
        }
        setPopupContent({
          recordType,
          identifier,
          geometryType,
          description: props.geometry_description || props.description || '',
          parentChain: [
            recordType === 'Trench' ? null : (props.trench || null),
          ].filter(Boolean),
          badge,
          badgeColor,
          navTo: buildRecordRoute(recordType, props, { bagCategoryTerms }),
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

  // Rasters recorded for this trench, and its area's as a background, as switchable layers (#71).
  // After the effect above: the map must exist when the hook's effects run.
  const rasterTrench = currData && currData !== true ? pickUuid(currData, 'uuid') : null;
  const rasterArea = rasterTrench ? pickUuid(currData, 'area') : null;
  const rasterScope = useMemo(
    () => (rasterTrench ? { trench: rasterTrench, area: rasterArea } : null), [rasterTrench, rasterArea]);
  const rasters = useMapRasters(olMapRef, rasterScope);

  // ── Load layers when currData changes ───────────────────────────────────
  useEffect(() => {
    contextSrcRef.current.clear();
    trenchSrcRef.current.clear();
    siblingTrenchesSrcRef.current.clear();
    topoSrcRef.current.clear();
    bagsSrcRef.current.clear();
    findsSrcRef.current.clear();
    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);

    if (!currData || currData === true) return;

    const trenchUuid = pickUuid(currData, 'uuid');

    // Survey points
    loadAllData(
      'list_topo?select=uuid,identifier,topo_point_type,geom,z&status=neq.removed',
      (rows) => {
        topoSrcRef.current.clear();
        topoSrcRef.current.addFeatures(rowsToFeatures(rows));
      }
    );

    if (!trenchUuid) return;

    // Current trench
    loadAllData(
      `list_trenches?uuid=eq.${trenchUuid}&select=uuid,identifier,title,geom`,
      (rows) => {
        trenchSrcRef.current.clear();
        trenchSrcRef.current.addFeatures(rowsToFeatures(rows));
        fitAllLayers();
      }
    );

    // Sibling trenches (everything else)
    loadAllData(
      `list_trenches?uuid=neq.${trenchUuid}&select=uuid,identifier,title,geom`,
      (rows) => {
        siblingTrenchesSrcRef.current.clear();
        siblingTrenchesSrcRef.current.addFeatures(rowsToFeatures(rows));
      }
    );

    // Context geometries within this trench (drop ASU rows entirely)
    loadAllData(
      `geom_contexts?trench_uuid=eq.${trenchUuid}`,
      (rows) => {
        const contextRows = rows.filter(r => r.parent_type !== 'ASU');
        contextSrcRef.current.clear();
        contextSrcRef.current.addFeatures(rowsToFeatures(contextRows));
        fitAllLayers();
      }
    );

    // Bags within this trench (only those with geometries)
    loadAllData(
      `edit_bag?trench=eq.${trenchUuid}&geom=not.is.null&select=uuid,identifier,geom,bag_category`,
      (rows) => {
        bagsSrcRef.current.clear();
        bagsSrcRef.current.addFeatures(rowsToFeatures(rows));
      }
    );

    // Finds within this trench (only those with geometries)
    loadAllData(
      `list_finds?trench_uuid=eq.${trenchUuid}&geom=not.is.null&select=uuid,identifier,geom`,
      (rows) => {
        findsSrcRef.current.clear();
        findsSrcRef.current.addFeatures(rowsToFeatures(rows));
      }
    );
  }, [currData?.uuid]);

  // ── Helpers ──────────────────────────────────────────────────────────────
  function rowsToFeatures(rows) {
    return rows
      .filter(row => row.geom)
      .map(row => {
        const { geom, ...props } = row;
        try {
          return geojsonFormat.readFeature({ type: 'Feature', geometry: geom, properties: props });
        } catch (e) {
          console.warn('TrenchMap: could not parse geometry for row', row.uuid, e);
          return null;
        }
      })
      .filter(Boolean);
  }

  function fitTo(features) {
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

  // Fit to current trench + its contexts (not all the siblings, which would
  // zoom way out).
  function fitAllLayers() {
    fitTo([
      ...trenchSrcRef.current.getFeatures(),
      ...contextSrcRef.current.getFeatures(),
    ]);
  }

  return (
    <ScrollSheet id="map" scrollable>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>

        <Box className="ol-map-touch-overlay" sx={{ position: 'absolute', top: 8, right: 8, zIndex: 5, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box sx={{ bgcolor: 'background.paper', borderRadius: 1, boxShadow: 1 }}>
            <IconButton
              onClick={(e) => setLayersAnchor(e.currentTarget)}
              title="Show / hide database layers"
            >
              <LayersIcon />
            </IconButton>
          </Box>
          <MeasureButton measure={measure} />
        </Box>
        <Popover
          open={Boolean(layersAnchor)}
          anchorEl={layersAnchor}
          onClose={() => setLayersAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          <Box sx={{ p: 1.5, minWidth: 200 }}>
            <DataLayersPanel layers={TRENCH_LAYER_DEFS} />
            <RasterLayersPanel rasters={rasters} />
          </Box>
        </Popover>

        <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
          <div ref={mapRef} style={{ width: '100%', height: '100%' }} />
          <MeasurePanel measure={measure} />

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
      </div>
    </ScrollSheet>
  );
};

export default TrenchMap;
