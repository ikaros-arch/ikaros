/**
 * MediaMap.jsx
 *
 * Read-only OL map sheet for photo / photogrammetry pages. Shows:
 *   – the parent trench outline
 *   – the parent context / ASU geometries
 *   – the media's own geometry (point for photos, polygon for
 *     photogrammetry sessions) highlighted on top
 *
 * `parent` selects how to resolve trench/context links from currData,
 * since each photo subtype (field/find/bag/vessel/photogrammetry) has
 * a slightly different set of FK columns on its edit_* row.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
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

import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { makeRequest } from 'services/query';
import { ScrollSheet } from 'components/layout/Sheets';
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
  trenchOutlineStyle,
  mediaPointStyle,
  mediaPolyStyle,
  targetStyle,
} from './styles';
import { useMeasureTool } from 'hooks/useMeasureTool';
import { MeasureButton, MeasurePanel } from './MeasureTool';

const geojsonFormat = new GeoJSON({
  dataProjection:    SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

// Layers actually rendered on the MediaMap, in the order shown in the panel.
// Keys must match the dbLayersRef map below so the visibility store can
// toggle each layer.
const MEDIA_MAP_LAYERS = [
  { key: 'media',   label: 'This media'     },
  { key: 'targets', label: 'Targets'        },
  { key: 'context', label: 'Context'        },
  { key: 'trench',  label: 'Trench outline' },
];

const isUuid = (v) => typeof v === 'string' && v.length >= 8;

const asArray = (v) => {
  if (!v) return [];
  if (Array.isArray(v)) return v.filter(isUuid);
  if (isUuid(v)) return [v];
  return [];
};

/**
 * Resolve {trenchUuids, contextUuids, asuUuids, parentLookups} from
 * currData based on the photo/photogrammetry subtype.
 *
 * For some subtypes we need an extra round-trip to find the trench
 * (e.g. a photo of a bag has only `bag` on its edit row, so we need
 * to look up the bag's trench via list_bags).
 */
const resolveLinks = async (currData, parent) => {
  if (!currData) return { trenchUuids: [], contextUuids: [], asuUuids: [] };

  const trenchUuids  = new Set();
  const contextUuids = new Set();
  const asuUuids     = new Set();

  // Direct columns first (variants across edit_photo_* views)
  asArray(currData.parent_trench).forEach(u => trenchUuids.add(u));
  asArray(currData.trench).forEach(u => trenchUuids.add(u));
  asArray(currData.parent_context).forEach(u => contextUuids.add(u));
  asArray(currData.context).forEach(u => contextUuids.add(u));
  asArray(currData.contexts).forEach(u => contextUuids.add(u));
  asArray(currData.parent_asu).forEach(u => asuUuids.add(u));
  asArray(currData.asu).forEach(u => asuUuids.add(u));

  try {
    if (parent === 'bag' && isUuid(currData.bag)) {
      const rows = await makeRequest(
        'get',
        `list_bags?uuid=eq.${currData.bag}&select=trench,context,asu`,
        {}, {}
      );
      const r = rows?.[0];
      if (r) {
        if (isUuid(r.trench))  trenchUuids.add(r.trench);
        if (isUuid(r.context)) contextUuids.add(r.context);
        if (isUuid(r.asu))     asuUuids.add(r.asu);
      }
    } else if (parent === 'find' && isUuid(currData.artefact)) {
      const rows = await makeRequest(
        'get',
        `list_finds?uuid=eq.${currData.artefact}&select=trench,context,context_uuid,asu`,
        {}, {}
      );
      const r = rows?.[0];
      if (r) {
        if (isUuid(r.trench))       trenchUuids.add(r.trench);
        if (isUuid(r.context))      contextUuids.add(r.context);
        if (isUuid(r.context_uuid)) contextUuids.add(r.context_uuid);
        if (isUuid(r.asu))          asuUuids.add(r.asu);
      }
    } else if (parent === 'vessel' && isUuid(currData.vessel)) {
      const rows = await makeRequest(
        'get',
        `list_vessels?uuid=eq.${currData.vessel}&select=trench`,
        {}, {}
      );
      const r = rows?.[0];
      if (r && isUuid(r.trench)) trenchUuids.add(r.trench);
    }
  } catch (e) {
    console.warn('MediaMap: failed to resolve parent links', e);
  }

  return {
    trenchUuids:  Array.from(trenchUuids),
    contextUuids: Array.from(contextUuids),
    asuUuids:     Array.from(asuUuids),
  };
};

const MediaMap = ({ currData, parent }) => {
  const mapRef     = useRef(null);
  const olMapRef   = useRef(null);
  const measure = useMeasureTool(olMapRef);
  const popupRef   = useRef(null);
  const overlayRef = useRef(null);

  const trenchSrcRef   = useRef(new VectorSource());
  const contextSrcRef  = useRef(new VectorSource());
  const mediaSrcRef    = useRef(new VectorSource());
  const targetsSrcRef  = useRef(new VectorSource());

  const dbLayersRef = useRef({});
  const [popupContent, setPopupContent] = useState(null);
  const [layersAnchor, setLayersAnchor] = useState(null);

  const { visibility: dbLayerVisibility } = useMapLayerVisibility();

  useEffect(() => {
    const layers = dbLayersRef.current;
    if (!layers) return;
    Object.entries(layers).forEach(([key, layer]) => {
      if (layer?.setVisible) layer.setVisible(dbLayerVisibility[key] !== false);
    });
  }, [dbLayerVisibility]);

  // ── Init OL map once ────────────────────────────────────────────────────
  useEffect(() => {
    if (olMapRef.current || !mapRef.current || !popupRef.current) return;

    const basemapLayers = createBasemapLayers();

    const trenchLayer = new VectorLayer({
      title: 'Trench outline', source: trenchSrcRef.current, style: trenchOutlineStyle,
    });
    const contextLayer = new VectorLayer({
      title: 'Context', source: contextSrcRef.current, style: contextFeatureStyle,
    });
    const mediaLayer = new VectorLayer({
      title: 'Media', source: mediaSrcRef.current,
      style: (feature) => {
        const g = feature.getGeometry();
        const t = g && g.getType ? g.getType() : '';
        return t === 'Point' || t === 'MultiPoint'
          ? mediaPointStyle()
          : mediaPolyStyle();
      },
      zIndex: 32,
    });
    const targetsLayer = new VectorLayer({
      title: 'Targets', source: targetsSrcRef.current,
      style: targetStyle, zIndex: 34,
    });

    dbLayersRef.current = {
      trench:  trenchLayer,
      context: contextLayer,
      media:   mediaLayer,
      targets: targetsLayer,
    };

    const basemapGroup = new LayerGroup({
      title: 'Basemaps', fold: 'open', layers: basemapLayers,
    });
    const referenceGroup = new LayerGroup({
      title: 'Reference', fold: 'open',
      layers: [trenchLayer],
    });
    const contextGroup = new LayerGroup({
      title: 'Context', fold: 'open',
      layers: [contextLayer],
    });
    const recordGroup = new LayerGroup({
      title: 'Media', fold: 'open',
      layers: [mediaLayer, targetsLayer],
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
      }, { layerFilter: (l) => l === contextLayer || l === mediaLayer || l === targetsLayer });

      if (hit) {
        const f = hit.feature;
        const props = f.getProperties();
        const isMedia  = hit.layer === mediaLayer;
        const isTarget = hit.layer === targetsLayer;
        let recordType = 'Context';
        let badge = null;
        let badgeColor = '#7a5a00';
        let navLabel = 'Open context';
        let geometryType = props.geometry_type || '—';
        if (isMedia) {
          recordType = null;
          badge = 'This media';
          geometryType = 'Media';
          navLabel = '';
        } else if (isTarget) {
          recordType = null;
          badge = 'Target';
          badgeColor = '#666';
          geometryType = 'Target';
        }
        setPopupContent({
          recordType,
          identifier: props.identifier || props.context_label || '',
          geometryType,
          description: props.geometry_description || props.description || '',
          parentChain: [props.trench || null].filter(Boolean),
          badge,
          badgeColor,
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

  // A photogrammetry record's own rasters, as switchable layers (#71).
  // After the effect above: the map must exist when the hook's effects run.
  const rasterSession = parent === 'photogrammetry' && currData && currData !== true && currData.uuid ? currData.uuid : null;
  const rasterScope = useMemo(() => (rasterSession ? { parentMedia: rasterSession } : null), [rasterSession]);
  const rasters = useMapRasters(olMapRef, rasterScope);

  // ── Load layers when currData changes ──────────────────────────────────
  useEffect(() => {
    let cancelled = false;

    trenchSrcRef.current.clear();
    contextSrcRef.current.clear();
    mediaSrcRef.current.clear();
    targetsSrcRef.current.clear();
    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);

    if (!currData || currData === true) return;

    // The media's own geometry (photo point / photogrammetry footprint)
    if (currData.geom) {
      try {
        const f = geojsonFormat.readFeature({
          type: 'Feature',
          geometry: typeof currData.geom === 'string' ? JSON.parse(currData.geom) : currData.geom,
          properties: { ...currData, label: currData.identifier || '' },
        });
        mediaSrcRef.current.addFeature(f);
      } catch (e) {
        console.warn('MediaMap: could not parse media geometry', e);
      }
    }

    (async () => {
      const { trenchUuids, contextUuids, asuUuids } = await resolveLinks(currData, parent);
      if (cancelled) return;

      // Photogrammetry targets (topo points whose `parents` array
      // includes this session uuid). Shown as black dots in white
      // circles with their identifier as a label.
      if (parent === 'photogrammetry' && isUuid(currData.uuid)) {
        try {
          const rows = await makeRequest(
            'get',
            `list_topo?parents=cs.{${currData.uuid}}&select=uuid,identifier,topo_point_type,geom,z,description,status`,
            {}, {}
          );
          if (!cancelled) {
            targetsSrcRef.current.clear();
            targetsSrcRef.current.addFeatures(rowsToFeatures(rows));
          }
        } catch (e) { console.warn('MediaMap: targets fetch failed', e); }
      }

      // Trench outline(s)
      if (trenchUuids.length > 0) {
        try {
          const list = trenchUuids.join(',');
          const rows = await makeRequest(
            'get',
            `list_trenches?uuid=in.(${list})&select=uuid,identifier,title,geom`,
            {}, {}
          );
          if (cancelled) return;
          trenchSrcRef.current.clear();
          trenchSrcRef.current.addFeatures(rowsToFeatures(rows));
        } catch (e) { console.warn('MediaMap: trench fetch failed', e); }
      }

      // Context geometries. The uuids in contextUuids/asuUuids may refer to
      // either parent contexts or ASUs (e.g. edit_photogrammetry.contexts is
      // a union of context + ASU uuids). We resolve them to their parent
      // contexts and render only the parent context outlines — ASUs are not
      // shown directly on the media map.
      const lookupUuids = Array.from(new Set([...contextUuids, ...asuUuids]));
      if (lookupUuids.length > 0) {
        try {
          const list = lookupUuids.join(',');
          // Step 1: find which parent contexts the lookup uuids belong to.
          const matchRows = await makeRequest(
            'get',
            `geom_contexts?or=(context_uuid.in.(${list}),asu_uuid.in.(${list}))&select=context_uuid`,
            {}, {}
          );
          if (cancelled) return;
          const parentUuids = Array.from(new Set(
            matchRows.map(r => r.context_uuid).filter(isUuid)
          ));
          if (parentUuids.length === 0) return;
          // Step 2: fetch the parent contexts' own geometries (non-ASU rows).
          const parentList = parentUuids.join(',');
          const rows = await makeRequest(
            'get',
            `geom_contexts?context_uuid=in.(${parentList})`,
            {}, {}
          );
          if (cancelled) return;
          const contextRows = rows.filter(r => r.parent_type !== 'ASU');
          contextSrcRef.current.clear();
          contextSrcRef.current.addFeatures(rowsToFeatures(contextRows));
        } catch (e) { console.warn('MediaMap: context fetch failed', e); }
      }

      fitAllLayers();
    })();

    return () => { cancelled = true; };
  }, [
    parent,
    currData?.uuid,
    currData?.geom,
    currData?.trench,
    currData?.parent_trench,
    currData?.context,
    currData?.parent_context,
    currData?.contexts,
    currData?.asu,
    currData?.parent_asu,
    currData?.bag,
    currData?.artefact,
    currData?.vessel,
  ]);

  // ── Helpers ────────────────────────────────────────────────────────────
  function rowsToFeatures(rows) {
    return rows
      .filter(row => row.geom)
      .map(row => {
        const { geom, ...props } = row;
        try {
          return geojsonFormat.readFeature({ type: 'Feature', geometry: geom, properties: props });
        } catch (e) {
          console.warn('MediaMap: could not parse geometry for row', row.uuid, e);
          return null;
        }
      })
      .filter(Boolean);
  }

  function fitAllLayers() {
    if (!olMapRef.current) return;
    const features = [
      ...mediaSrcRef.current.getFeatures(),
      ...targetsSrcRef.current.getFeatures(),
      ...contextSrcRef.current.getFeatures(),
      ...trenchSrcRef.current.getFeatures(),
    ];
    if (features.length === 0) return;
    const tmpSource = new VectorSource({ features });
    const extent = tmpSource.getExtent();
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
            <DataLayersPanel layers={MEDIA_MAP_LAYERS} />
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

export default MediaMap;
