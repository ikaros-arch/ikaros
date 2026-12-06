/**
 * FindMap.jsx
 *
 * Read-only OL map sheet for the Find page. Shows:
 *   – the parent trench outline (with title label)
 *   – the parent context geometries
 *   – the current find as a highlighted yellow point
 *   – sibling finds (same context) as small grey dots
 *
 * Mirrors RelatedContextMap.jsx but tuned for finds.
 */

import React, { useEffect, useRef, useState } from 'react';
import 'ol/ol.css';
import './olTouch.css';

import { Map, View, Overlay } from 'ol';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import LayerGroup from 'ol/layer/Group';
import GeoJSON from 'ol/format/GeoJSON';


import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import LayersIcon from '@mui/icons-material/Layers';

import { useDataLoader } from 'hooks/useDataLoader';
import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { makeRequest } from 'services/query';
import { ScrollSheet } from 'components/layout/Sheets';
import MapPopup from './MapPopup';
import { buildRecordRoute, buildThumbnailQuery } from './mapPopupHelpers';
import DataLayersPanel from './DataLayersPanel';
import {
  SITE_PROJECTION,
  SITE_CENTER_UTM,
  SITE_EXTENT,
  createBasemapLayers,
} from './olSetup';
import {
  contextFeatureStyle,
  trenchOutlineStyle,
  topoPointStyle,
  bagPointStyle,
  siblingFindPointStyle,
  asuStyle,
} from './styles';
import { useMeasureTool } from 'hooks/useMeasureTool';
import { MeasureButton, MeasurePanel } from './MeasureTool';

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

const FindMap = ({ currData }) => {
  const mapRef     = useRef(null);
  const olMapRef   = useRef(null);
  const measure = useMeasureTool(olMapRef);
  const popupRef   = useRef(null);
  const overlayRef = useRef(null);

  const contextSrcRef    = useRef(new VectorSource());
  const trenchSrcRef     = useRef(new VectorSource());
  const asusSrcRef       = useRef(new VectorSource());
  const topoSrcRef       = useRef(new VectorSource());
  const findPointSrcRef  = useRef(new VectorSource());
  const siblingsSrcRef   = useRef(new VectorSource());

  const dbLayersRef = useRef({});
  const [popupContent, setPopupContent] = useState(null);
  const [layersAnchor, setLayersAnchor] = useState(null);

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

    const trenchLayer = new VectorLayer({
      title: 'Trench outline', source: trenchSrcRef.current, style: trenchOutlineStyle,
    });
    const topoLayer = new VectorLayer({
      title: 'Survey points', source: topoSrcRef.current, style: topoPointStyle,
    });
    const asusLayer = new VectorLayer({
      title: 'ASUs', source: asusSrcRef.current, style: asuStyle,
    });
    const contextLayer = new VectorLayer({
      title: 'Context', source: contextSrcRef.current, style: contextFeatureStyle,
    });
    const siblingFindsLayer = new VectorLayer({
      title: 'Sibling finds', source: siblingsSrcRef.current,
      style: siblingFindPointStyle, zIndex: 30,
    });
    const findPointLayer = new VectorLayer({
      title: 'Find', source: findPointSrcRef.current,
      style: bagPointStyle, zIndex: 32,
    });

    dbLayersRef.current = {
      trench:       trenchLayer,
      topo:         topoLayer,
      asus:         asusLayer,
      context:      contextLayer,
      siblingFinds: siblingFindsLayer,
      find:         findPointLayer,
    };

    const basemapGroup = new LayerGroup({
      title: 'Basemaps', fold: 'open', layers: basemapLayers,
    });
    const referenceGroup = new LayerGroup({
      title: 'Reference', fold: 'open',
      layers: [trenchLayer, topoLayer, asusLayer],
    });
    const contextGroup = new LayerGroup({
      title: 'Context', fold: 'open',
      layers: [contextLayer],
    });
    const recordGroup = new LayerGroup({
      title: 'Find', fold: 'open',
      layers: [siblingFindsLayer, findPointLayer],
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
      }, { layerFilter: (l) => l === contextLayer || l === asusLayer
                            || l === findPointLayer || l === siblingFindsLayer });

      if (hit) {
        const f = hit.feature;
        const props = f.getProperties();
        const isFind = hit.layer === findPointLayer || hit.layer === siblingFindsLayer;
        const isAsu  = hit.layer === asusLayer;
        const isCurrent = hit.layer === findPointLayer;
        let recordType;
        let badge;
        let badgeColor = '#7a5a00';
        let navLabel = 'Open record';
        if (isFind) {
          recordType = 'Find';
          badge = isCurrent ? 'This find' : 'Sibling find';
          badgeColor = isCurrent ? '#7a5a00' : '#555';
          navLabel = 'Open find';
        } else if (isAsu) {
          recordType = 'Asu';
          badge = 'ASU';
          badgeColor = '#9c27b0';
          navLabel = "Open ASU's context";
        } else {
          recordType = 'Context';
          navLabel = 'Open context';
        }
        const identifier = props.identifier || props.context_label || props.asu_title || '';
        setPopupContent({
          recordType,
          identifier,
          geometryType: isFind ? 'Point' : (props.geometry_type || '—'),
          description: props.geometry_description || props.description || '',
          parentChain: [props.trench || null].filter(Boolean),
          badge,
          badgeColor,
          navTo: buildRecordRoute(recordType, props),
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

  // ── Load layers when currData changes ───────────────────────────────────
  useEffect(() => {
    contextSrcRef.current.clear();
    trenchSrcRef.current.clear();
    asusSrcRef.current.clear();
    topoSrcRef.current.clear();
    findPointSrcRef.current.clear();
    siblingsSrcRef.current.clear();
    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);

    if (!currData || currData === true) return;

    const findUuid    = pickUuid(currData, 'uuid');
    const trenchUuid  = pickUuid(currData, 'trench', 'trench_uuid');
    let   contextUuid = pickUuid(currData, 'context_uuid', 'context');
    const asuUuid     = pickUuid(currData, 'asu');
    const findLabel   = currData.identifier || '';

    // Topo (orientation)
    loadAllData(
      'list_topo?select=uuid,identifier,topo_point_type,geom,z&status=neq.removed',
      (rows) => {
        topoSrcRef.current.clear();
        topoSrcRef.current.addFeatures(rowsToFeatures(rows));
      }
    );

    // Current find point — currData.geom is the Find's own point.
    if (currData.geom) {
      const f = geojsonFormat.readFeature({
        type: 'Feature',
        geometry: currData.geom,
        properties: { ...currData, label: findLabel },
      });
      findPointSrcRef.current.addFeature(f);
    }

    // Trench outline (always include title)
    if (trenchUuid) {
      loadAllData(
        `list_trenches?uuid=eq.${trenchUuid}&select=uuid,identifier,title,geom`,
        (rows) => {
          trenchSrcRef.current.clear();
          trenchSrcRef.current.addFeatures(rowsToFeatures(rows));
          fitAllLayers();
        }
      );
    }

    // Context + ASU geometries
    const loadContextLayers = (ctxUuid) => {
      loadAllData(
        `geom_contexts?context_uuid=eq.${ctxUuid}`,
        (rows) => {
          const contextRows = rows.filter(r => r.parent_type !== 'ASU');
          let asuRows       = rows.filter(r => r.parent_type === 'ASU');
          if (asuUuid) asuRows = asuRows.filter(r => r.asu_uuid === asuUuid);

          contextSrcRef.current.clear();
          contextSrcRef.current.addFeatures(rowsToFeatures(contextRows));
          asusSrcRef.current.clear();
          asusSrcRef.current.addFeatures(rowsToFeatures(asuRows));
          fitAllLayers();
        }
      );

      // Sibling finds (same context, excluding self)
      const filter = findUuid
        ? `context_uuid=eq.${ctxUuid}&uuid=neq.${findUuid}`
        : `context_uuid=eq.${ctxUuid}`;
      loadAllData(
        `list_finds?${filter}&select=uuid,identifier,geom`,
        (rows) => {
          siblingsSrcRef.current.clear();
          siblingsSrcRef.current.addFeatures(rowsToFeatures(rows));
          fitAllLayers();
        }
      );
    };

    if (contextUuid) {
      loadContextLayers(contextUuid);
    } else if (findUuid) {
      // edit_find doesn't expose context_uuid — resolve via list_finds.
      makeRequest('get', `list_finds?uuid=eq.${findUuid}&select=context_uuid`, {}, {})
        .then((rows) => {
          const resolved = rows?.[0]?.context_uuid;
          if (resolved) loadContextLayers(resolved);
          else fitAllLayers();
        })
        .catch(() => fitAllLayers());
    } else {
      fitAllLayers();
    }
  }, [
    currData?.uuid,
    currData?.context,
    currData?.context_uuid,
    currData?.trench,
    currData?.trench_uuid,
    currData?.asu,
  ]);

  // ── Helpers ──────────────────────────────────────────────────────────────
  function rowsToFeatures(rows) {
    return rows
      .filter(row => row.geom)
      .map(row => {
        const { geom, ...props } = row;
        try {
          return geojsonFormat.readFeature({ type: 'Feature', geometry: geom, properties: props });
        } catch (e) {
          console.warn('FindMap: could not parse geometry for row', row.uuid, e);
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

  function fitAllLayers() {
    fitTo([
      ...contextSrcRef.current.getFeatures(),
      ...asusSrcRef.current.getFeatures(),
      ...trenchSrcRef.current.getFeatures(),
      ...findPointSrcRef.current.getFeatures(),
      ...siblingsSrcRef.current.getFeatures(),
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
            <DataLayersPanel />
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

export default FindMap;
