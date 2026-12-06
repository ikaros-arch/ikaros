import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditMode } from '@/contexts/EditModeContext';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Popover from '@mui/material/Popover';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import IconButton from '@mui/material/IconButton';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import LayersIcon from '@mui/icons-material/Layers';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutlined';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';

import { ScrollSheet } from 'components/layout/Sheets';
import { makeRequest } from 'services/query';
import { useGpsStream } from 'hooks/useGpsStream';
import { useMapLayerVisibility } from 'hooks/useMapLayerVisibility';
import { useMapDataVersion, bumpMapDataVersion } from 'hooks/useMapDataVersion';
import { useStore } from '@/stores/store';
import GeoCaptureMode from './GeoCaptureMode';
import GpsInfoBar from './GpsInfoBar';
import CapturedPointsList from './CapturedPointsList';
import DataLayersPanel from './DataLayersPanel';
import { transform } from 'ol/proj';
import { SITE_PROJECTION } from './olSetup';
import { freshToken, rasterBaseUrl } from 'services/rasterUpload';
import { mapRasterOrder, rasterLabel } from 'helpers/rasterLayers';
import { tileErrorMessage } from 'helpers/raster';
import { extentView, footprintLonLat, pickGroundDems, terrainFill } from 'helpers/rasterTerrain';
import { useRasterSelection } from 'hooks/useMapRasters';
import RasterLayersPanel from './RasterLayersPanel';
import { createClipping, createOrthoLayer, createSiteTerrain, syncImageryLayers } from './cesiumRasters';

/** Answers that mean every terrain tile will be refused, not just one (a 404 is a tile with no data). */
const REFUSED = new Set([400, 401, 403, 422, 502, 503, 504]);   // not 500: one tile TiTiler cannot make

/** EPSG:32635 -> [lon, lat] (olSetup registers the projection). */
const toLonLat = (p) => transform(p, SITE_PROJECTION, 'EPSG:4326');

// ---------------------------------------------------------------------------
// Cesium is loaded lazily – only when the component mounts – to avoid bundling
// it into the main chunk. Static assets (Workers/Assets/Widgets/ThirdParty)
// and CESIUM_BASE_URL are handled by vite-plugin-cesium.
// ---------------------------------------------------------------------------

// Colour palette mirroring ContextMap / styles.js so both views look consistent.
// Each entry has a CSS fill colour (with alpha baked in for fills) and a
// solid stroke colour. The `alpha` field controls the polygon fill opacity in
// Cesium; outlines and point fills use the stroke colour at full opacity.
const PALETTE = {
  opening:     { fill: '#90ee90', stroke: '#2d7a2d', alpha: 0.5 },
  closing:     { fill: '#ffb6c1', stroke: '#9b3a4a', alpha: 0.5 },
  elevation:   { fill: '#ffff00', stroke: '#888800', alpha: 0.4 },
  default:     { fill: '#007bff', stroke: '#0055bb', alpha: 0.3 },
  trench:      { fill: '#c8c8c8', stroke: '#555555', alpha: 0.15 },
  sibling:     { fill: '#969696', stroke: '#888888', alpha: 0.20 },
  asu:         { fill: '#9c27b0', stroke: '#6a1b9a', alpha: 0.20 },
  find:        { fill: '#e91e63', stroke: '#ad1457', alpha: 1.0 },
  topoFixed:   { fill: '#ff8c00', stroke: '#c06000', alpha: 1.0 },
  topoPgram:   { fill: '#ff0080', stroke: '#aa0044', alpha: 1.0 },
  topoDefault: { fill: '#b4b4b4', stroke: '#555555', alpha: 1.0 },
};

/** Pick a palette entry from a geom_contexts.geometry_type string. */
function pickPalette(geomType) {
  if (!geomType) return PALETTE.default;
  const t = geomType.toLowerCase();
  if (t.includes('opening'))   return PALETTE.opening;
  if (t.includes('closing'))   return PALETTE.closing;
  if (t.includes('elevation')) return PALETTE.elevation;
  return PALETTE.default;
}

/** Pick a topo-point palette entry from a topo_point_type label. */
function pickTopoPalette(typeLabel) {
  const t = (typeLabel || '').toLowerCase();
  if (t.includes('fixed'))      return PALETTE.topoFixed;
  if (t.includes('photogramm')) return PALETTE.topoPgram;
  return PALETTE.topoDefault;
}

const FIX_STATUS_COLORS_HEX = {
  RTK_FIXED:  '#4caf50',
  RTK_FLOAT:  '#ff9800',
  DGPS:       '#2196f3',
  GPS:        '#ff5722', // autonomous GNSS ~2–5 m (quality 1)
  ESTIMATED:  '#9c27b0', // dead-reckoning (quality 6)
};
const FIX_STATUS_LABELS = {
  RTK_FIXED:  'RTK Fix',
  RTK_FLOAT:  'RTK Float',
  DGPS:       'DGPS',
  GPS:        'Autonomous',
  ESTIMATED:  'Est.',
};

// Background map options
const BG_MAPS = [
  { id: 'osm',  label: 'OpenStreetMap' },
  { id: 'esri', label: 'Satellite' },
  { id: 'none', label: 'None' },
];

/**
 * Apply a vertical (geoid) offset to a Cesium3DTileset using a known site
 * coordinate (Keros, ~36.98°N 25.49°E) to define the local up-axis.
 * This avoids reading tileset.boundingSphere which is unreliable before tiles load.
 */
function applyIonOffset(Cesium, tileset, heightM) {
  // Any point near the site works; we just need the local vertical direction.
  const siteLon = 25.49, siteLat = 36.98;
  const surface = Cesium.Cartesian3.fromDegrees(siteLon, siteLat, 0);
  const shifted = Cesium.Cartesian3.fromDegrees(siteLon, siteLat, heightM);
  const delta   = Cesium.Cartesian3.subtract(shifted, surface, new Cesium.Cartesian3());
  tileset.modelMatrix = Cesium.Matrix4.fromTranslation(delta);
}

/**
 * Build a modelMatrix for a GLB exported in EPSG:32635 (UTM zone 35N).
 * Vertex coords in the file are absolute UTM (easting, northing, elevation);
 * this transform subtracts the site origin and applies the ENU→ECEF rotation
 * so Cesium places the model at the correct world position.
 *
 * Reference point derived from PostGIS:
 *   ST_Transform(ST_SetSRID(ST_MakePoint(377016,4083858),32635),4326)
 *   → lon 25.61976°, lat 36.89269°
 */
function utm32635ModelMatrix(Cesium) {
  const utmE = 377016, utmN = 4083858, utmH = 36;
  const siteLon = 25.619760459045096, siteLat = 36.8926936366294;
  const ecefOrigin  = Cesium.Cartesian3.fromDegrees(siteLon, siteLat, utmH);
  const enuToEcef   = Cesium.Transforms.eastNorthUpToFixedFrame(ecefOrigin);
  const utmToLocal  = Cesium.Matrix4.fromTranslation(
    new Cesium.Cartesian3(-utmE, -utmN, -utmH)
  );
  return Cesium.Matrix4.multiply(enuToEcef, utmToLocal, new Cesium.Matrix4());
}

const buildImageryProvider = (Cesium, mapId) => {
  if (mapId === 'osm') return new Cesium.UrlTemplateImageryProvider({
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    credit: '\u00a9 OpenStreetMap contributors',
    maximumLevel: 19,
  });
  if (mapId === 'esri') return new Cesium.UrlTemplateImageryProvider({
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    credit: 'Tiles \u00a9 Esri \u2014 Source: Esri, Maxar, GeoEye, Earthstar Geographics',
    maximumLevel: 19,
  });
  return null; // 'none' — no imagery layer
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Flatten a GeoJSON coordinate ring [[lon,lat,alt],...] → [lon,lat,alt,...] */
function flatRing(ring) {
  return ring.flat();
}

/**
 * Convert a hex colour string + alpha to a Cesium.Color.
 * Called only after Cesium is loaded.
 */
function hexToColor(Cesium, hex, alpha = 1.0) {
  const c = Cesium.Color.fromCssColorString(hex);
  c.alpha = alpha;
  return c;
}

/** A trench outline: a faint fill and a dashed edge, on the 'trench' layer. */
function addTrenchEntities(Cesium, viewer, tr) {
  if (!tr.geom_4326) return;
  const { type, coordinates } = tr.geom_4326;
  const rings = type === 'MultiPolygon' ? coordinates[0] : coordinates;
  if (!rings?.length) return;
  const outer = Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(rings[0]));
  const fillEnt = viewer.entities.add({
    id: `trench_${tr.uuid}`,
    polygon: {
      hierarchy: new Cesium.PolygonHierarchy(outer),
      material: new Cesium.ColorMaterialProperty(
        hexToColor(Cesium, PALETTE.trench.fill, PALETTE.trench.alpha)
      ),
      outline: false,
      perPositionHeight: true,
      closeTop: false,
      closeBottom: false,
    },
  });
  fillEnt.__layer = 'trench';
  const ringClosed = [...rings[0]];
  if (ringClosed.length && ringClosed[0] !== ringClosed[ringClosed.length - 1]) {
    ringClosed.push(ringClosed[0]);
  }
  const dashEnt = viewer.entities.add({
    id: `trench_${tr.uuid}_dash`,
    polyline: {
      positions: Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(ringClosed)),
      width: 1.5,
      material: new Cesium.PolylineDashMaterialProperty({
        color: hexToColor(Cesium, PALETTE.trench.stroke, 1.0),
        dashLength: 12,
      }),
      clampToGround: false,
    },
  });
  dashEnt.__layer = 'trench';
}

/**
 * Add Cesium entities for a single geom_contexts row.
 * Returns an array of the entity IDs added so they can be removed later.
 * The `layerKey` is stamped on each entity as a custom property so the layer
 * visibility hook can toggle show/hide per database layer.
 */
function addContextEntities(Cesium, viewer, row, highlight = false, layerKey = 'context', paletteOverride = null) {
  const { geom_4326, geometry_type, geometry_description, context_label, uuid } = row;
  if (!geom_4326) return [];

  const palette = paletteOverride || pickPalette(geometry_type);
  const isElevation = (geometry_type || '').toLowerCase().includes('elevation');
  const fillAlpha = highlight ? Math.min(1, palette.alpha + 0.35) : palette.alpha;
  const fillColor = hexToColor(Cesium, palette.fill, fillAlpha);
  const strokeColor = hexToColor(Cesium, palette.stroke, 1.0);
  const outlineColor = highlight ? hexToColor(Cesium, '#f5a623') : strokeColor;
  const outlineWidth = highlight ? 3 : 1.5;

  const description = `<b>${geometry_type || ''}</b><br/>${geometry_description || ''}<br/><i>${context_label || ''}</i>`;
  const addedIds = [];

  const { type, coordinates } = geom_4326;

  const addPoint = (coord, suffix) => {
    const id = `${uuid}${suffix}`;
    const z = coord.length > 2 ? coord[2] : null;
    const ent = viewer.entities.add({
      id,
      position: Cesium.Cartesian3.fromDegrees(coord[0], coord[1], z || 0),
      description,
      point: {
        pixelSize: isElevation ? 9 : 7,
        color: hexToColor(Cesium, palette.fill, 1.0),
        outlineColor: strokeColor,
        outlineWidth: 1.5,
        heightReference: Cesium.HeightReference.NONE,
      },
      ...(isElevation && z != null ? {
        label: {
          text: `${Number(z).toFixed(2)}m`,
          font: 'bold 11px sans-serif',
          fillColor: Cesium.Color.BLACK,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(0, -14),
          showBackground: false,
          heightReference: Cesium.HeightReference.NONE,
        },
      } : {}),
    });
    ent.__layer = layerKey;
    addedIds.push(id);
  };

  const addLine = (coords, suffix) => {
    const id = `${uuid}${suffix}`;
    const ent = viewer.entities.add({
      id,
      description,
      polyline: {
        positions: Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(coords)),
        width: highlight ? 4 : 2,
        material: new Cesium.ColorMaterialProperty(strokeColor),
        clampToGround: false,
      },
    });
    ent.__layer = layerKey;
    addedIds.push(id);
  };

  const addPolygon = (rings, suffix) => {
    const id = `${uuid}${suffix}`;
    const outerPositions = Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(rings[0]));
    const holes = rings.slice(1).map(h =>
      new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(h)))
    );
    const ent = viewer.entities.add({
      id,
      description,
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(outerPositions, holes),
        material: new Cesium.ColorMaterialProperty(fillColor),
        outline: true,
        outlineColor,
        outlineWidth,
        perPositionHeight: true,
        closeTop: false,
        closeBottom: false,
      },
    });
    ent.__layer = layerKey;
    addedIds.push(id);
  };

  if (type === 'Point') {
    addPoint(coordinates, '_p0');
  } else if (type === 'MultiPoint') {
    coordinates.forEach((c, i) => addPoint(c, `_p${i}`));
  } else if (type === 'LineString') {
    addLine(coordinates, '_l0');
  } else if (type === 'MultiLineString') {
    coordinates.forEach((l, i) => addLine(l, `_l${i}`));
  } else if (type === 'Polygon') {
    addPolygon(coordinates, '_pg0');
  } else if (type === 'MultiPolygon') {
    coordinates.forEach((poly, i) => addPolygon(poly, `_pg${i}`));
  }

  return addedIds;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function CesiumMap({ currData, globalMode = false, area = false, trench = false }) {
  const editMode = useEditMode();
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const gpsEntitiesRef   = useRef({});   // Record<antennaId, Cesium entity>
  const tilesetRef       = useRef(null); // Ion Cesium3DTileset asset 2275207
  const ionOffsetRef     = useRef(-37);  // kept in sync with ionOffset state
  const cesiumRef        = useRef(null); // holds the Cesium module after lazy load
  const flownToContextRef = useRef(null); // last context uuid the camera was auto-flown to
  const baseLayerRef     = useRef(null); // the background map's imagery layer (orthophotos sit above it)

  const [capturedPoints, setCapturedPoints] = useState([]);
  const [layersAnchor, setLayersAnchor] = useState(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [bgMap, setBgMap] = useState('osm');
  const [ionVisible, setIonVisible]           = useState(true);
  const [ionOffset,  setIonOffset]            = useState(-37);
  // Site rasters (#83): a DEM as the ground and orthophotos over it.
  const [viewerReady, setViewerReady]         = useState(false);
  const [tilesetReady, setTilesetReady]       = useState(false);
  const [siteTerrainOn, setSiteTerrainOn]     = useState(true);
  const rasterLayersRef  = useRef(new Map()); // uuid -> Cesium imagery layer of a raster switched on
  const {
    fixes,
    status: wsStatus,
    selectedAntennaId,
    setSelectedAntennaId,
    currentFix,
    connect: gpsConnect,
    disconnect: gpsDisconnect,
  } = useGpsStream();

  // Shared DB-layer visibility (synced with ContextMap)
  const { visibility: dbLayerVisibility } = useMapLayerVisibility();

  // Cross-component data-refresh signal: bumped whenever a geometry is
  // saved/moved/deleted (here or in ContextMap's GeoEditMode), so this map
  // re-runs its load effect to pick up the new data.
  const dataVersion = useMapDataVersion();

  // Externally-driven row selection (globalMode) — fly the Cesium camera
  // to the selected geom_contexts row when the user clicks a row in the
  // page-level ViewTable.
  const selRow = useStore(state => state.selRow);

  // ── Initialise Cesium viewer (once) ──────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || viewerRef.current) return;

    let cancelled = false;

    import('cesium').then(async (Cesium) => {
      if (cancelled || !containerRef.current) return;
      import('cesium/Build/Cesium/Widgets/widgets.css');

      cesiumRef.current = Cesium;

      // No Ion token needed for local / OSM imagery
      Cesium.Ion.defaultAccessToken = import.meta.env.VITE_CESIUM_ION_TOKEN || '';

      const viewer = new Cesium.Viewer(containerRef.current, {
        baseLayerPicker: false,
        geocoder: false,
        homeButton: true,
        sceneModePicker: true,
        navigationHelpButton: false,
        animation: false,
        timeline: false,
        fullscreenButton: true,
        vrButton: false,
        requestRenderMode: true,
        maximumRenderTimeChange: Infinity,
      });

      viewerRef.current = viewer;
      setViewerReady(true);

      // Remove default Bing layer (needs token) and add OSM
      viewer.imageryLayers.removeAll();
      baseLayerRef.current = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          credit: '\u00a9 OpenStreetMap contributors',
          maximumLevel: 19,
        })
      );

      // Add Cesium Ion photogrammetry tileset if a token is configured
      const ionToken = import.meta.env.VITE_CESIUM_ION_TOKEN;
      if (ionToken) {
        const masked = ionToken.length > 8
          ? `${ionToken.slice(0, 4)}...${ionToken.slice(-4)} (${ionToken.length} chars)`
          : '(token too short)';
        console.info(`CesiumMap: Ion token present: ${masked}`);
        console.info('CesiumMap: Ion.defaultAccessToken set to:', Cesium.Ion.defaultAccessToken ? 'set' : 'empty');
        try {
          console.info('CesiumMap: requesting Cesium3DTileset.fromIonAssetId(2275207)…');
          const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(2275207);
          if (!cancelled) {
            viewer.scene.primitives.add(tileset);
            tilesetRef.current = tileset;
            applyIonOffset(Cesium, tileset, ionOffsetRef.current);
            setTilesetReady(true);
            console.info('CesiumMap: Ion tileset 2275207 loaded and added to scene.');
          } else {
            console.info('CesiumMap: Ion tileset loaded but component was cancelled — skipping add.');
          }
        } catch (e) {
          console.error('CesiumMap: Ion tileset 2275207 failed to load.');
          console.error('  message :', e.message);
          console.error('  name    :', e.name);
          console.error('  status  :', e.statusCode ?? e.status ?? 'n/a');
          console.error('  full err:', e);
        }
      } else {
        console.info('CesiumMap: VITE_CESIUM_ION_TOKEN not set — Ion tilesets skipped.');
      }
    });

    return () => {
      cancelled = true;
      const v = viewerRef.current;
      if (v && !v.isDestroyed()) {
        v.destroy();
        viewerRef.current = null;
      }
    };
  }, []);

  // ── Load context geometry whenever currData changes or after a capture save ──
  // In globalMode the map shows every geom_contexts row, every trench outline,
  // every topo point and every find in the project — no context filtering.
  useEffect(() => {
    if (!globalMode && !currData?.uuid) return;

    // Poll until the viewer and Cesium module are ready (they init asynchronously)
    const waitAndLoad = setInterval(() => {
      const viewer = viewerRef.current;
      const Cesium = cesiumRef.current;
      if (!viewer || viewer.isDestroyed() || !Cesium) return;

      clearInterval(waitAndLoad);

      // Remove all non-GPS entities
      viewer.entities.values
        .filter(e => !String(e.id).startsWith('gps_'))
        .forEach(e => viewer.entities.remove(e));

      const load = async () => {
        // Track lon/lat extents of all loaded geometries so we can fly to
        // them without depending on entity bounding-sphere availability
        // (which is unreliable for entity-API polygons before they tile).
        const extent = { minLon:  Infinity, minLat:  Infinity,
                         maxLon: -Infinity, maxLat: -Infinity,
                         sumZ: 0, nZ: 0, n: 0 };
        const trackCoord = (lon, lat, z) => {
          if (!isFinite(lon) || !isFinite(lat)) return;
          if (lon < extent.minLon) extent.minLon = lon;
          if (lat < extent.minLat) extent.minLat = lat;
          if (lon > extent.maxLon) extent.maxLon = lon;
          if (lat > extent.maxLat) extent.maxLat = lat;
          extent.n += 1;
          if (typeof z === 'number' && isFinite(z)) {
            extent.sumZ += z;
            extent.nZ += 1;
          }
        };
        const trackGeom = (g) => {
          if (!g) return;
          const walk = (c) => {
            if (!Array.isArray(c)) return;
            if (typeof c[0] === 'number') trackCoord(c[0], c[1], c[2]);
            else c.forEach(walk);
          };
          if (g.type === 'GeometryCollection') (g.geometries || []).forEach(trackGeom);
          else walk(g.coordinates);
        };

        // Fly to the loaded geometry, the first time this record is seen (see below).
        const flyToLoaded = (key) => {
          // Fly to the loaded context geometry — but only the first time we
          // see this context. Re-renders (refreshKey bumps, layer-visibility
          // changes, etc.) should not yank the camera back to default, since
          // the user may have panned/zoomed deliberately. Cesium's built-in
          // home button still gives a manual reset to the global view.
          if (extent.n > 0 && flownToContextRef.current !== key) {
            flownToContextRef.current = key;
            // Build a bounding sphere around the loaded geometry's centre and
            // fly the camera to orbit it. flyToBoundingSphere honours the
            // HeadingPitchRange offset so the camera looks AT the target,
            // unlike flyTo({destination: Rectangle}) which places the camera
            // at the rectangle and aims it off into the distance.
            const centreLon = (extent.minLon + extent.maxLon) / 2;
            const centreLat = (extent.minLat + extent.maxLat) / 2;
            const centreZ   = extent.nZ > 0 ? extent.sumZ / extent.nZ : 0;
            const lonSpan = Math.max(extent.maxLon - extent.minLon, 0);
            const latSpan = Math.max(extent.maxLat - extent.minLat, 0);
            // ~111 km per degree latitude; longitude scaled by cos(lat).
            const halfLatM = (latSpan / 2) * 111000;
            const halfLonM = (lonSpan / 2) * 111000 * Math.cos(centreLat * Math.PI / 180);
            // Minimum 25 m radius keeps very small extents from zooming in too far.
            const radius = Math.max(Math.hypot(halfLonM, halfLatM), 25);
            const centre = Cesium.Cartesian3.fromDegrees(centreLon, centreLat, centreZ);
            const sphere = new Cesium.BoundingSphere(centre, radius);
            viewer.camera.flyToBoundingSphere(sphere, {
              duration: 1.5,
              offset: new Cesium.HeadingPitchRange(
                0,
                Cesium.Math.toRadians(-55),
                radius * 1.8,
              ),
            });
          }

        };

        // An area's 3D map: its trenches (the rasters are drawn separately).
        if (area) {
          const trenches = await makeRequest('get',
            `list_trenches?area=eq.${currData.uuid}&select=uuid,identifier,geom_4326`, {}, {});
          (trenches || []).forEach(tr => {
            addTrenchEntities(Cesium, viewer, tr);
            trackGeom(tr.geom_4326);
          });
          flyToLoaded(`area:${currData.uuid}`);
          viewer.scene.requestRender();
          return;
        }

        // A trench's 3D map: its outline and every context and ASU in it.
        if (trench) {
          const outline = await makeRequest('get',
            `list_trenches?uuid=eq.${currData.uuid}&select=uuid,identifier,geom_4326`, {}, {});
          (outline || []).forEach(tr => {
            addTrenchEntities(Cesium, viewer, tr);
            trackGeom(tr.geom_4326);
          });
          const inTrench = await makeRequest('get',
            `geom_contexts?trench_uuid=eq.${currData.uuid}&select=uuid,geom_4326,geometry_type,geometry_description,context_label,trench_uuid,parent_type`,
            {}, {});
          (inTrench || []).forEach(row => {
            const isAsu = row.parent_type === 'ASU';
            addContextEntities(Cesium, viewer, row, false, isAsu ? 'asus' : 'context', isAsu ? PALETTE.asu : null);
            trackGeom(row.geom_4326);
          });
          flyToLoaded(`trench:${currData.uuid}`);
          viewer.scene.requestRender();
          return;
        }

        const rows = await makeRequest('get',
          globalMode
            ? `geom_contexts?select=uuid,geom_4326,geometry_type,geometry_description,context_label,trench_uuid,parent_type`
            : `geom_contexts?context_uuid=eq.${currData.uuid}&select=uuid,geom_4326,geometry_type,geometry_description,context_label,trench_uuid,parent_type`,
          {}, {});

        if (!rows.length) return;

        rows
          .filter(r => r.parent_type !== 'ASU')
          .forEach(row => {
            addContextEntities(Cesium, viewer, row, false, 'context');
            trackGeom(row.geom_4326);
          });

        // In globalMode, also render ASU-parented rows on the asus layer so
        // they don't get dropped (they're filtered out of the 'context' loop
        // above). In single-context mode they're loaded separately below.
        if (globalMode) {
          rows
            .filter(r => r.parent_type === 'ASU')
            .forEach(row => {
              addContextEntities(Cesium, viewer, row, false, 'asus', PALETTE.asu);
              trackGeom(row.geom_4326);
            });
        }

        const trenchUuid = globalMode ? null : rows[0].trench_uuid;

        // ─── Global-mode aggregate loads: all trenches, all topo, all finds ───
        if (globalMode) {
          const trenches = await makeRequest('get',
            `list_trenches?select=uuid,identifier,geom_4326`, {}, {});
          trenches.forEach(tr => addTrenchEntities(Cesium, viewer, tr));

          const topoRows = await makeRequest('get',
            `list_topo?select=uuid,identifier,topo_point_type,geom_4326&status=neq.removed`, {}, {});
          topoRows.forEach(t => {
            if (!t.geom_4326 || t.geom_4326.type !== 'Point') return;
            const [lon, lat, z = 0] = t.geom_4326.coordinates;
            const palette = pickTopoPalette(t.topo_point_type);
            const labelText = z != null
              ? `${t.identifier || ''}\n${Number(z).toFixed(2)}m`
              : (t.identifier || '');
            const ent = viewer.entities.add({
              id: `topo_${t.uuid}`,
              position: Cesium.Cartesian3.fromDegrees(lon, lat, z),
              description: `<b>${t.identifier || ''}</b><br/>${t.topo_point_type || ''}`,
              point: {
                pixelSize: 7,
                color: hexToColor(Cesium, palette.fill, 1.0),
                outlineColor: hexToColor(Cesium, palette.stroke, 1.0),
                outlineWidth: 1.5,
                heightReference: Cesium.HeightReference.NONE,
              },
              label: {
                text: labelText,
                font: '10px sans-serif',
                fillColor: Cesium.Color.BLACK,
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2.5,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                pixelOffset: new Cesium.Cartesian2(10, 0),
                heightReference: Cesium.HeightReference.NONE,
              },
            });
            ent.__layer = 'topo';
          });

          const findRows = await makeRequest('get',
            `list_finds?select=uuid,identifier,geom_4326,context_uuid&status=neq.removed`, {}, {});
          findRows.forEach(f => {
            if (!f.geom_4326 || f.geom_4326.type !== 'Point') return;
            const [lon, lat, z = 0] = f.geom_4326.coordinates;
            trackCoord(lon, lat, f.geom_4326.coordinates[2]);
            const ent = viewer.entities.add({
              id: `find_${f.uuid}`,
              position: Cesium.Cartesian3.fromDegrees(lon, lat, z),
              description: `<b>Find ${f.identifier || ''}</b>`,
              point: {
                pixelSize: 6,
                color: hexToColor(Cesium, PALETTE.find.fill, 1.0),
                outlineColor: hexToColor(Cesium, PALETTE.find.stroke, 1.0),
                outlineWidth: 1,
                heightReference: Cesium.HeightReference.NONE,
              },
              label: {
                text: f.identifier || '',
                font: '9px sans-serif',
                fillColor: Cesium.Color.BLACK,
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                pixelOffset: new Cesium.Cartesian2(8, 0),
                heightReference: Cesium.HeightReference.NONE,
              },
            });
            ent.__layer = 'finds';
          });

          viewer.scene.requestRender();
          return;
        }

        if (trenchUuid) {
          // Sibling contexts (lighter styling — grey fill). Exclude ASU-parented
          // geometries; those render on the dedicated ASU layer below.
          const siblings = await makeRequest('get',
            `geom_contexts?trench_uuid=eq.${trenchUuid}&context_uuid=neq.${currData.uuid}&parent_type=neq.ASU&select=uuid,geom_4326,geometry_type,geometry_description,context_label`,
            {}, {});

          siblings.forEach(row => {
            addContextEntities(Cesium, viewer, row, false, 'siblings', PALETTE.sibling);
          });

          // Trench outline — translucent grey fill plus dashed boundary polyline
          // to mirror styles.js trenchOutlineStyle (lineDash [6,4]).
          const trenches = await makeRequest('get',
            `list_trenches?uuid=eq.${trenchUuid}&select=uuid,identifier,geom_4326`,
            {}, {});

          trenches.forEach(tr => {
            if (!tr.geom_4326) return;
            const { type, coordinates } = tr.geom_4326;
            const rings = type === 'MultiPolygon' ? coordinates[0] : coordinates;
            if (!rings?.length) return;
            const outer = Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(rings[0]));
            const fillEnt = viewer.entities.add({
              id: `trench_${tr.uuid}`,
              polygon: {
                hierarchy: new Cesium.PolygonHierarchy(outer),
                material: new Cesium.ColorMaterialProperty(
                  hexToColor(Cesium, PALETTE.trench.fill, PALETTE.trench.alpha)
                ),
                outline: false,
                perPositionHeight: true,
                closeTop: false,
                closeBottom: false,
              },
            });
            fillEnt.__layer = 'trench';

            // Dashed boundary
            const ringClosed = [...rings[0]];
            if (ringClosed.length && ringClosed[0] !== ringClosed[ringClosed.length - 1]) {
              ringClosed.push(ringClosed[0]);
            }
            const dashEnt = viewer.entities.add({
              id: `trench_${tr.uuid}_dash`,
              polyline: {
                positions: Cesium.Cartesian3.fromDegreesArrayHeights(flatRing(ringClosed)),
                width: 1.5,
                material: new Cesium.PolylineDashMaterialProperty({
                  color: hexToColor(Cesium, PALETTE.trench.stroke, 1.0),
                  dashLength: 12,
                }),
                clampToGround: false,
              },
            });
            dashEnt.__layer = 'trench';
          });

          // Topo (survey) points — colour by topo_point_type label, with the
          // identifier (+ Z if present) shown as a label.
          const topoRows = await makeRequest('get',
            `list_topo?trench=eq.${trenchUuid}&select=uuid,identifier,topo_point_type,geom_4326&status=neq.removed`,
            {}, {});
          topoRows.forEach(t => {
            if (!t.geom_4326 || t.geom_4326.type !== 'Point') return;
            const [lon, lat, z = 0] = t.geom_4326.coordinates;
            const palette = pickTopoPalette(t.topo_point_type);
            const labelText = z != null
              ? `${t.identifier || ''}\n${Number(z).toFixed(2)}m`
              : (t.identifier || '');
            const ent = viewer.entities.add({
              id: `topo_${t.uuid}`,
              position: Cesium.Cartesian3.fromDegrees(lon, lat, z),
              description: `<b>${t.identifier || ''}</b><br/>${t.topo_point_type || ''}`,
              point: {
                pixelSize: 7,
                color: hexToColor(Cesium, palette.fill, 1.0),
                outlineColor: hexToColor(Cesium, palette.stroke, 1.0),
                outlineWidth: 1.5,
                heightReference: Cesium.HeightReference.NONE,
              },
              label: {
                text: labelText,
                font: '10px sans-serif',
                fillColor: Cesium.Color.BLACK,
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2.5,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
                pixelOffset: new Cesium.Cartesian2(10, 0),
                heightReference: Cesium.HeightReference.NONE,
              },
            });
            ent.__layer = 'topo';
          });
        }

        // Finds — only those linked to this context
        const findRows = await makeRequest('get',
          `list_finds?context_uuid=eq.${currData.uuid}&select=uuid,identifier,geom_4326&status=neq.removed`,
          {}, {});
        findRows.forEach(f => {
          if (!f.geom_4326 || f.geom_4326.type !== 'Point') return;
          const [lon, lat, z = 0] = f.geom_4326.coordinates;
          // Pass coords[2] (not the defaulted z) so a missing height
          // doesn't get averaged in as sea level.
          trackCoord(lon, lat, f.geom_4326.coordinates[2]);
          const ent = viewer.entities.add({
            id: `find_${f.uuid}`,
            position: Cesium.Cartesian3.fromDegrees(lon, lat, z),
            description: `<b>Find ${f.identifier || ''}</b>`,
            point: {
              pixelSize: 6,
              color: hexToColor(Cesium, PALETTE.find.fill, 1.0),
              outlineColor: hexToColor(Cesium, PALETTE.find.stroke, 1.0),
              outlineWidth: 1,
              heightReference: Cesium.HeightReference.NONE,
            },
            label: {
              text: f.identifier || '',
              font: '9px sans-serif',
              fillColor: Cesium.Color.BLACK,
              outlineColor: Cesium.Color.WHITE,
              outlineWidth: 2,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
              pixelOffset: new Cesium.Cartesian2(8, 0),
              heightReference: Cesium.HeightReference.NONE,
            },
          });
          ent.__layer = 'finds';
        });

        // ASUs — sourced from geom_contexts where parent_type='ASU'.
        // Filter by the current context: geom_contexts.context_uuid
        // resolves to the ASU's parent context via COALESCE on the
        // asu.parent_* columns, so this returns only ASUs that belong
        // to the currently-displayed context.
        const asuRows = await makeRequest('get',
          `geom_contexts?context_uuid=eq.${currData.uuid}&parent_type=eq.ASU&select=uuid,asu_uuid,asu_identifier,asu_title,geom_4326,geometry_type,geometry_description,context_label`,
          {}, {});
        asuRows.forEach(row => {
          addContextEntities(Cesium, viewer, row, false, 'asus', PALETTE.asu);
          trackGeom(row.geom_4326);
        });

        flyToLoaded(currData.uuid);

        viewer.scene.requestRender();
      };

      load().catch(console.error);
    }, 200);

    return () => clearInterval(waitAndLoad);
  }, [currData?.uuid, refreshKey, dataVersion, globalMode, area, trench]);

  // ── Apply DB-layer visibility (shared with ContextMap) ──────────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    viewer.entities.values.forEach(ent => {
      const key = ent.__layer;
      if (!key) return; // untagged entities (e.g. GPS markers) are unaffected
      const v = dbLayerVisibility[key];
      ent.show = v !== false;
    });
    viewer.scene?.requestRender?.();
  }, [dbLayerVisibility, refreshKey, currData?.uuid, globalMode]);

  // ── Fly camera to externally-selected row (globalMode) ─────────────────
  useEffect(() => {
    if (!globalMode) return;
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const uuid = selRow?.uuid;
    if (!uuid) return;
    // addContextEntities tags every entity with `__row_uuid = row.uuid`.
    // Other helpers may use the row uuid as the entity id prefix; fall back
    // to that if no tagged entities exist.
    const matches = viewer.entities.values.filter(
      e => e.__row_uuid === uuid || (typeof e.id === 'string' && e.id.startsWith(uuid))
    );
    if (matches.length === 0) return;
    viewer.flyTo(matches, { duration: 1.0 }).catch(() => {});
  }, [selRow, globalMode]);

  // ── Update live GPS entities for all antennas ───────────────────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewer || viewer.isDestroyed() || !Cesium) return;

    // Remove stale entities for antennas no longer present
    Object.keys(gpsEntitiesRef.current).forEach(id => {
      if (!fixes[id]) {
        viewer.entities.removeById(`gps_${id}`);
        delete gpsEntitiesRef.current[id];
      }
    });

    Object.entries(fixes).forEach(([antennaId, fix]) => {
      const { llh, fix: fixInfo, label } = fix;
      const isSelected = antennaId === selectedAntennaId;
      const ageMs = fix.conn?.lastByteAt
        ? Date.now() - new Date(fix.conn.lastByteAt).getTime()
        : 0;
      const isStale = ageMs > 10000;
      const statusKey = fixInfo?.status;
      const colorHex = isStale ? '#9e9e9e' : (FIX_STATUS_COLORS_HEX[statusKey] || '#9e9e9e');
      const color = hexToColor(Cesium, colorHex);
      const position = Cesium.Cartesian3.fromDegrees(llh.lon, llh.lat, llh.altMsl);
      const pixelSize = isSelected ? 14 : 7;

      const existing = gpsEntitiesRef.current[antennaId];
      if (existing) {
        existing.position = new Cesium.ConstantPositionProperty(position);
        existing.point.color = new Cesium.ConstantProperty(color);
        existing.point.pixelSize = new Cesium.ConstantProperty(pixelSize);
        existing.label.show = new Cesium.ConstantProperty(isSelected);
      } else {
        const entity = viewer.entities.add({
          id: `gps_${antennaId}`,
          position,
          point: {
            pixelSize,
            color,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
            heightReference: Cesium.HeightReference.NONE,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: label || antennaId,
            font: '11px sans-serif',
            pixelOffset: new Cesium.Cartesian2(0, -22),
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            show: isSelected,
          },
        });
        gpsEntitiesRef.current[antennaId] = entity;
      }
    });

    viewer.scene.requestRender();
  }, [fixes, selectedAntennaId]);

  // ── Switch background imagery ─────────────────────────────────────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewer || viewer.isDestroyed() || !Cesium) return;
    // Only the background is replaced: site orthophotos above it stay.
    if (baseLayerRef.current) viewer.imageryLayers.remove(baseLayerRef.current);
    baseLayerRef.current = null;
    const provider = buildImageryProvider(Cesium, bgMap);
    if (provider) baseLayerRef.current = viewer.imageryLayers.addImageryProvider(provider, 0);
    viewer.scene.requestRender();
  }, [bgMap]);

  // ── Site rasters (#83) ───────────────────────────────────────────────────
  // The same rasters, switches, groups and date slider as the 2D map of the
  // same record (useRasterSelection): a context's rasters and its area's, as
  // of the day it was closed; an area's own. The ground comes from one DEM,
  // chosen for the slider's date (pickGroundDem); the rasters switched on are
  // draped over it, DEMs as colour relief, as on the 2D map.
  const siteScope = useMemo(() => {
    if (globalMode) return { all: true };
    if (!currData?.uuid) return null;
    if (area) return { area: currData.uuid };
    if (trench) return { trench: currData.uuid, area: currData.area ?? null };
    return { context: currData.uuid, period: currData.excavation_period ?? null };
  }, [globalMode, area, trench, currData?.uuid, currData?.area, currData?.excavation_period]);
  const rasters = useRasterSelection(siteScope);
  const { rows: siteRows, shown: rastersShown, opacity: rasterOpacity, asOf, setError: setRasterError } = rasters;

  // One DEM per area: the /Map page has ground in every area that has one.
  const groundDems = useMemo(() => pickGroundDems(siteRows, asOf), [siteRows, asOf]);
  const groundKey = groundDems.map((row) => row.uuid).join(',');
  const demFootprints = useMemo(
    () => groundDems.map((row) => ({ row, footprint: footprintLonLat(row.geom, toLonLat) })).filter((d) => d.footprint),
    // groundKey stands for the list: a new array with the same DEMs must not rebuild the ground.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groundKey],
  );
  const groundDem = demFootprints[0]?.row ?? null;
  const reportTileError = (status) => setRasterError((earlier) => earlier || tileErrorMessage(status));
  // A terrain tile the server refuses means every one will be: rather than a
  // flat hole where the Google surface was cut away, put the Google surface
  // back. Switching the ground on again tries once more.
  const reportTerrainError = (status) => {
    if (!REFUSED.has(status)) return;
    setSiteTerrainOn(false);
    setRasterError((earlier) => earlier || `${tileErrorMessage(status)} The ground from the DEM is switched off.`);
  };

  // The DEM as the ground. Where it lies, the Google tileset is cut away so
  // it cannot cover the recorded geometries. Outside it the ground is flat at
  // the DEM's lowest height, which lies under the Google mesh there.
  // The globe is NOT cut away outside the DEM (inverse clipping): Cesium
  // 1.146 then stops rendering when the camera moves ("meshes[i] is
  // undefined" in TerrainFillMesh), because tiles wholly outside an inverse
  // polygon are skipped without a surface that their neighbours' fill reads.
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium || !demFootprints.length || !siteTerrainOn) {
      return undefined;
    }
    viewer.terrainProvider = createSiteTerrain(
      Cesium,
      demFootprints.map(({ row, footprint }) => ({ row, extent: footprint.extent })),
      { baseUrl: rasterBaseUrl(), getToken: freshToken, onError: reportTerrainError },
    );
    const tileset = tilesetRef.current;
    const polygons = demFootprints.flatMap(({ footprint }) => footprint.polygons);
    if (tileset) tileset.clippingPolygons = createClipping(Cesium, viewer.scene, polygons) ?? undefined;
    viewer.scene.requestRender();
    return () => {
      if (viewer.isDestroyed()) return;
      viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
      if (tileset && !tileset.isDestroyed()) tileset.clippingPolygons = undefined;
      viewer.scene.requestRender();
    };
    // reportTerrainError only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewerReady, tilesetReady, demFootprints, siteTerrainOn]);

  // The rasters switched on, draped over the ground above the background
  // map, bottom first. Kept layer by layer: a switch adds or removes one.
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;
    const wanted = mapRasterOrder(siteRows.filter((row) => rastersShown.has(row.uuid)));
    syncImageryLayers(viewer.imageryLayers, rasterLayersRef.current, wanted, (row) => {
      const footprint = footprintLonLat(row.geom, toLonLat);
      if (!footprint) return null;
      return createOrthoLayer(Cesium, row, {
        baseUrl: rasterBaseUrl(), getToken: freshToken, extent: footprint.extent, onError: reportTileError,
      });
    }, rasterOpacity);
    viewer.scene.requestRender();
    // reportTileError only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewerReady, siteRows, rastersShown, rasterOpacity]);

  // A new record starts with none of the last one's layers.
  useEffect(() => () => {
    const viewer = viewerRef.current;
    const layers = rasterLayersRef.current;
    if (viewer && !viewer.isDestroyed()) layers.forEach((layer) => viewer.imageryLayers.remove(layer));
    layers.clear();
  }, [siteScope]);

  /** Fly to a raster, looking down at it from the side. */
  const zoomToRaster = (uuid) => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    const row = siteRows.find((r) => r.uuid === uuid);
    const footprint = row && footprintLonLat(row.geom, toLonLat);
    if (!viewer || viewer.isDestroyed() || !Cesium || !footprint) return;
    const { lon, lat, radius } = extentView(footprint.extent);
    const height = groundDem ? terrainFill(groundDem) : 0;
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(lon, lat, height), radius), {
      duration: 1.2,
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-55), radius * 1.8),
    });
  };

  // ── Toggle Ion tileset visibility ─────────────────────────────────────────
  useEffect(() => {
    const tileset = tilesetRef.current;
    if (!tileset) return;
    tileset.show = ionVisible;
    viewerRef.current?.scene?.requestRender();
  }, [ionVisible]);

  // ── Re-apply Ion tileset elevation offset when the value changes ────────────
  useEffect(() => {
    ionOffsetRef.current = ionOffset;
    const tileset = tilesetRef.current;
    const Cesium  = cesiumRef.current;
    if (!tileset || !Cesium) return;
    applyIonOffset(Cesium, tileset, ionOffset);
    viewerRef.current?.scene?.requestRender();
  }, [ionOffset]);

  // ── Capture current GPS fix (delegated to GpsInfoBar via onCapture) ─────
  // The shared GpsInfoBar builds the normalised CapturedPoint and hands it
  // back; we just push it into local state.

  // ── Derived display values (still used for the antenna popover badges) ──
  const antennaCount = Object.keys(fixes).length;

  return (
    <ScrollSheet id="cesium3d" scrollable>
      <Box sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}>

        {/* ── GPS status bar (shared component; antenna picker built-in) ─ */}
        <GpsInfoBar
          onCapture={(pt) => setCapturedPoints(prev => [...prev, pt])}
          onNewGeometry={editMode ? () => setCaptureOpen(true) : undefined}
        >
          <IconButton
            size="small"
            onClick={e => setLayersAnchor(e.currentTarget)}
            title="Toggle layers and background map"
          >
            <LayersIcon fontSize="small" />
          </IconButton>
        </GpsInfoBar>

        {/* ── Layers panel ─────────────────────────────────────────────── */}
        <Popover
          open={Boolean(layersAnchor)}
          anchorEl={layersAnchor}
          onClose={() => setLayersAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          <Box sx={{ p: 1.5, minWidth: 220 }}>
            <DataLayersPanel />
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" sx={{ fontWeight: 'bold', color: 'text.secondary', display: 'block', mb: 0.5 }}>
              BACKGROUND MAP
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={bgMap}
              onChange={(_, v) => v && setBgMap(v)}
              sx={{ mb: 1.5, flexWrap: 'wrap' }}
            >
              {BG_MAPS.map(m => (
                <ToggleButton key={m.id} value={m.id} sx={{ fontSize: '0.7rem', px: 1 }}>
                  {m.label}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>

            {groundDem && (
              <>
                <Divider sx={{ mb: 1 }} />
                <Typography variant="caption" sx={{ fontWeight: 'bold', color: 'text.secondary', display: 'block', mb: 0.5 }}>
                  GROUND
                </Typography>
                <FormControlLabel
                  sx={{ display: 'flex', mb: 0.5 }}
                  label={(
                    <Typography variant="caption">
                      From {demFootprints.length === 1 ? rasterLabel(groundDem) : `${demFootprints.length} DEMs`}
                    </Typography>
                  )}
                  control={<Switch size="small" checked={siteTerrainOn} onChange={e => setSiteTerrainOn(e.target.checked)} />}
                />
              </>
            )}
            <RasterLayersPanel rasters={{ ...rasters, error: null, zoomTo: zoomToRaster }} />

            <Divider sx={{ mb: 1 }} />

            <Typography variant="caption" sx={{ fontWeight: 'bold', color: 'text.secondary', display: 'block', mb: 0.5 }}>
              ION 2275207 — SURVEY
            </Typography>
            <FormControlLabel
              sx={{ display: 'flex', mb: 0.5 }}
              label={<Typography variant="caption">Visible</Typography>}
              control={
                <Switch
                  size="small"
                  checked={ionVisible}
                  onChange={e => setIonVisible(e.target.checked)}
                />
              }
            />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', flexShrink: 0 }}>Elevation offset</Typography>
              <TextField
                size="small"
                type="number"
                value={ionOffset}
                onChange={e => setIonOffset(Number(e.target.value))}
                sx={{ width: 80 }}
                slotProps={{
                  htmlInput: { step: 1, style: { width: 56, fontSize: '0.75rem', padding: '4px 8px' } }
                }}
              />
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>m</Typography>
            </Box>
          </Box>
        </Popover>

        {rasters.error && <Alert severity="warning" sx={{ borderRadius: 0, py: 0 }} onClose={() => setRasterError(null)}>{rasters.error}</Alert>}

        {/* ── Cesium viewport ────────────────────────────────────────── */}
        <Box ref={containerRef} sx={{ flexGrow: 1, minHeight: 0 }} />

        {/* ── Captured points list (shared component) ─────────────── */}
        <CapturedPointsList
          points={capturedPoints}
          onClear={() => setCapturedPoints([])}
          onDeleteOne={(key) => setCapturedPoints(prev => prev.filter(p => p.key !== key))}
        />
      </Box>
      <GeoCaptureMode
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onSaved={() => { setRefreshKey(k => k + 1); bumpMapDataVersion(); }}
        currData={currData}
        currentFix={currentFix}
      />
    </ScrollSheet>
  );
}
