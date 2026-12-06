/**
 * RelatedContextMap.jsx
 *
 * Read-only OL map sheet for child records (bags, objects, media items).
 * Visualises the parent trench / context / ASU geometries that the current
 * record belongs to. No edit tools, no geometry table — just the map
 * filling the sheet so users can see where the record sits in the trench.
 *
 * Props
 *   currData – record from the parent page (bag / object / media). Looks at
 *              currData.context (uuid) and currData.trench (uuid) — falls
 *              back to *_uuid variants used by some list views. Optionally
 *              uses currData.asu (uuid) to restrict the ASU layer to a
 *              single ASU instead of showing all ASUs of the context.
 *
 *   If currData has no uuid (e.g. on an overview page), only the basemaps
 *   render.
 */

import React, { useEffect, useRef, useState } from 'react';
import 'ol/ol.css';
import './olTouch.css';

import { Map, View, Overlay } from 'ol';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import LayerGroup from 'ol/layer/Group';
import GeoJSON from 'ol/format/GeoJSON';
import { Circle as CircleStyle } from 'ol/style';

import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import LayersIcon from '@mui/icons-material/Layers';

import { useDataLoader } from 'hooks/useDataLoader';
import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { makeRequest } from 'services/query';
import { ScrollSheet } from 'components/layout/Sheets';
import DataLayersPanel from './DataLayersPanel';
import MapPopup from './MapPopup';
import { buildRecordRoute, buildThumbnailQuery } from './mapPopupHelpers';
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
  parentBagPointStyle,
  parentFindPointStyle,
  asuStyle,
} from './styles';
import { useMeasureTool } from 'hooks/useMeasureTool';
import { MeasureButton, MeasurePanel } from './MeasureTool';

// ── GeoJSON format (data already in EPSG:32635) ───────────────────────────
const geojsonFormat = new GeoJSON({
  dataProjection:    SITE_PROJECTION,
  featureProjection: SITE_PROJECTION,
});

// Pull a parent uuid from the record. Field names vary between
// list_bags (context, trench, asu) and list_objects (context_uuid, …).
const pickUuid = (row, ...keys) => {
  if (!row) return null;
  for (const k of keys) {
    const v = row[k];
    if (v && typeof v === 'string' && v.length >= 8) return v;
  }
  return null;
};

const RelatedContextMap = ({ currData }) => {
  const mapRef     = useRef(null);
  const olMapRef   = useRef(null);
  const measure = useMeasureTool(olMapRef);
  const popupRef   = useRef(null);
  const overlayRef = useRef(null);

  // Vector sources — stable across renders
  const contextSrcRef       = useRef(new VectorSource());
  const trenchSrcRef        = useRef(new VectorSource());
  const asusSrcRef          = useRef(new VectorSource());
  const topoSrcRef          = useRef(new VectorSource());
  const bagPointSrcRef      = useRef(new VectorSource());
  const parentBagSrcRef     = useRef(new VectorSource());
  const parentFindSrcRef    = useRef(new VectorSource());

  const dbLayersRef = useRef({});

  const [popupContent, setPopupContent] = useState(null);

  const { loadAllData } = useDataLoader();
  const { visibility: dbLayerVisibility } = useMapLayerVisibility();
  const [layersAnchor, setLayersAnchor] = useState(null);

  // Apply visibility from the shared store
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
      title: 'Trench outline',
      source: trenchSrcRef.current,
      style: trenchOutlineStyle,
    });
    const topoLayer = new VectorLayer({
      title: 'Survey points',
      source: topoSrcRef.current,
      style: topoPointStyle,
    });
    const asusLayer = new VectorLayer({
      title: 'ASUs',
      source: asusSrcRef.current,
      style: asuStyle,
    });
    const contextLayer = new VectorLayer({
      title: 'Context',
      source: contextSrcRef.current,
      style: contextFeatureStyle,
    });
    const parentFindLayer = new VectorLayer({
      title: 'Parent find',
      source: parentFindSrcRef.current,
      style: parentFindPointStyle,
      zIndex: 30,
    });
    const parentBagLayer = new VectorLayer({
      title: 'Parent bag',
      source: parentBagSrcRef.current,
      style: parentBagPointStyle,
      zIndex: 31,
    });
    const bagPointLayer = new VectorLayer({
      title: 'Bag',
      source: bagPointSrcRef.current,
      style: bagPointStyle,
      zIndex: 32,
    });

    dbLayersRef.current = {
      trench:     trenchLayer,
      topo:       topoLayer,
      asus:       asusLayer,
      context:    contextLayer,
      parentFind: parentFindLayer,
      parentBag:  parentBagLayer,
      bagPoint:   bagPointLayer,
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
      title: 'Record', fold: 'open',
      layers: [parentFindLayer, parentBagLayer, bagPointLayer],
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

    // Click handler — show popup for context or ASU features
    olMapRef.current.on('singleclick', (evt) => {
      let hit = null;
      olMapRef.current.forEachFeatureAtPixel(evt.pixel, (feature, layer) => {
        if (hit) return;
        hit = { feature, layer };
      }, { layerFilter: (l) => l === contextLayer || l === asusLayer });

      if (hit) {
        const f = hit.feature;
        const props = f.getProperties();
        const isAsu = hit.layer === asusLayer;
        const recordType = isAsu ? 'Asu' : 'Context';
        const identifier = props.context_label || props.asu_title || '';
        const parentChain = [
          props.trench || null,
          isAsu ? (props.context_label || null) : null,
        ].filter(Boolean);
        setPopupContent({
          recordType,
          identifier,
          geometryType: props.geometry_type || '—',
          description:  props.geometry_description || '',
          parentChain,
          badge: isAsu ? 'ASU' : null,
          badgeColor: '#9c27b0',
          navTo: buildRecordRoute(recordType, props),
          navLabel: isAsu ? "Open ASU's context" : 'Open context',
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
    // Reset sources up front so navigating between records doesn't leave
    // stale geometry on screen.
    contextSrcRef.current.clear();
    trenchSrcRef.current.clear();
    asusSrcRef.current.clear();
    topoSrcRef.current.clear();
    bagPointSrcRef.current.clear();
    parentBagSrcRef.current.clear();
    parentFindSrcRef.current.clear();
    if (overlayRef.current) overlayRef.current.setPosition(undefined);
    setPopupContent(null);

    if (!currData || currData === true) return;

    // Resolve linked uuids from the wide variety of column names used by
    // bag / object / analysis / media views.
    //   bagUuid        - the bag this record belongs to (or IS, if currData
    //                    is itself a bag row).
    //   parentBagUuid  - the bag's parent bag (used for "split bags").
    //   parentFindUuid - the special find / artefact parent if any.
    const isBagRow      = currData.bag_origin !== undefined || currData.bag_category !== undefined;
    let bagUuid         = isBagRow
      ? pickUuid(currData, 'uuid')
      : pickUuid(currData, 'parent', 'bag', 'bag_uuid');
    let parentBagUuid   = pickUuid(currData, 'parent_bag');
    let parentFindUuid  = pickUuid(currData, 'special_find', 'artefact_parent', 'parent_find', 'sf_uuid', 'find');
    let asuUuid         = pickUuid(currData, 'asu', 'asu_uuid');
    let contextUuid     = pickUuid(currData, 'context', 'context_uuid', 'parent_context');
    let trenchUuid      = pickUuid(currData, 'trench', 'trench_uuid', 'parent_trench');

    // Topo points — always (small dataset, useful for orientation)
    loadAllData(
      'list_topo?select=uuid,identifier,topo_point_type,geom,z&status=neq.removed',
      (rows) => {
        topoSrcRef.current.clear();
        topoSrcRef.current.addFeatures(rowsToFeatures(rows));
      }
    );

    // Helper to add a single point feature to a source from a {geom} row.
    const addPoint = (source, row, label) => {
      if (!row?.geom) return;
      const f = geojsonFormat.readFeature({ type: 'Feature', geometry: row.geom, properties: { ...row, label } });
      source.addFeature(f);
    };

    // Resolve the bag (if any) to get bag point + parent_bag + asu/trench
    // when those aren't already on currData.
    const fetchBag = async () => {
      if (!bagUuid) {
        // Some specialised analysis views (edit_object_*) expose only
        // `parent` (= bag uuid). Try resolving via list_object_* would be
        // expensive; bagUuid stays null.
        return null;
      }
      try {
        const rows = await makeRequest(
          'get',
          `edit_bag?uuid=eq.${bagUuid}&select=uuid,geom,parent_bag,asu,trench`,
          {}, {}
        );
        return rows && rows[0] ? rows[0] : null;
      } catch (e) {
        console.warn('RelatedContextMap: could not fetch bag', bagUuid, e);
        return null;
      }
    };

    const fetchParentBag = async () => {
      if (!parentBagUuid) return null;
      try {
        const rows = await makeRequest(
          'get',
          `edit_bag?uuid=eq.${parentBagUuid}&select=uuid,geom,identifier`,
          {}, {}
        );
        return rows && rows[0] ? rows[0] : null;
      } catch (e) {
        console.warn('RelatedContextMap: could not fetch parent bag', parentBagUuid, e);
        return null;
      }
    };

    const fetchParentFind = async () => {
      if (!parentFindUuid) return null;
      try {
        const rows = await makeRequest(
          'get',
          `list_finds?uuid=eq.${parentFindUuid}&select=uuid,geom,identifier`,
          {}, {}
        );
        return rows && rows[0] ? rows[0] : null;
      } catch (e) {
        console.warn('RelatedContextMap: could not fetch parent find', parentFindUuid, e);
        return null;
      }
    };

    const resolveContextFromAsu = async () => {
      if (contextUuid || !asuUuid) return;
      try {
        const rows = await makeRequest(
          'get',
          `list_context_asu?value=eq.${asuUuid}&select=value,context,trench`,
          {}, {}
        );
        if (rows && rows[0]) {
          contextUuid = contextUuid || rows[0].context || null;
          trenchUuid  = trenchUuid  || rows[0].trench  || null;
        }
      } catch (e) {
        console.warn('RelatedContextMap: could not resolve context from asu', asuUuid, e);
      }
    };

    const loadAll = async () => {
      // 1. Resolve the bag row first — it can fill in missing asu/trench
      //    and gives us parent_bag for the parent layer.
      const bagRow = await fetchBag();
      if (bagRow) {
        asuUuid       = asuUuid       || bagRow.asu;
        trenchUuid    = trenchUuid    || bagRow.trench;
        parentBagUuid = parentBagUuid || bagRow.parent_bag;
        const bagIdentifier = currData.identifier || bagRow.identifier || '';
        if (bagRow.geom) addPoint(bagPointSrcRef.current, bagRow, bagIdentifier);
      } else if (currData.geom) {
        // Fallback: currData itself carries a geom (e.g. when it IS a bag row)
        addPoint(bagPointSrcRef.current, currData, currData.identifier || '');
      }

      // 2. asu → context resolution (some edit_bag_* views drop the context column)
      await resolveContextFromAsu();

      // 3. Parent bag + parent find points in parallel
      const [parentBagRow, parentFindRow] = await Promise.all([
        fetchParentBag(),
        fetchParentFind(),
      ]);
      if (parentBagRow?.geom) {
        addPoint(parentBagSrcRef.current, parentBagRow, parentBagRow.identifier || '');
      }
      if (parentFindRow?.geom) {
        addPoint(parentFindSrcRef.current, parentFindRow, parentFindRow.identifier || '');
      }

      // 4. Trench outline (always include title for the always-on label)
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

      // 5. Context + ASU geometries
      if (contextUuid) {
        loadAllData(
          `geom_contexts?context_uuid=eq.${contextUuid}`,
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
      } else if (asuUuid) {
        loadAllData(
          `geom_contexts?asu_uuid=eq.${asuUuid}`,
          (rows) => {
            asusSrcRef.current.clear();
            asusSrcRef.current.addFeatures(rowsToFeatures(rows));
            fitAllLayers();
          }
        );
      } else {
        fitAllLayers();
      }
    };

    loadAll();
  }, [
    currData?.uuid,
    currData?.context,
    currData?.context_uuid,
    currData?.trench,
    currData?.trench_uuid,
    currData?.asu,
    currData?.asu_uuid,
    currData?.parent,
    currData?.parent_bag,
    currData?.special_find,
    currData?.artefact_parent,
  ]);

  // Fit the view to whichever of the loaded layers currently have features.
  function fitAllLayers() {
    fitTo([
      ...contextSrcRef.current.getFeatures(),
      ...asusSrcRef.current.getFeatures(),
      ...trenchSrcRef.current.getFeatures(),
      ...bagPointSrcRef.current.getFeatures(),
      ...parentBagSrcRef.current.getFeatures(),
      ...parentFindSrcRef.current.getFeatures(),
    ]);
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
          console.warn('RelatedContextMap: could not parse geometry for row', row.uuid, e);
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

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <ScrollSheet id="map" scrollable>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>

        {/* Layers and measure toggles — floating top-right corner */}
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

        {/* Map fills the entire sheet */}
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

export default RelatedContextMap;
