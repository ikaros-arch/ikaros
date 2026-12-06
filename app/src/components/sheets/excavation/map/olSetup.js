/**
 * olSetup.js
 *
 * Shared OpenLayers setup utilities:
 *   - EPSG:32635 (UTM Zone 35N) projection registration (idempotent)
 *   - Basemap layer factories
 *   - Raster (COG tile) layer factory
 *   - Site-centre constant
 */

import TileLayer from 'ol/layer/Tile';
import XYZ from 'ol/source/XYZ';
import OSM from 'ol/source/OSM';
import proj4 from 'proj4';
import { register } from 'ol/proj/proj4';
import * as proj from 'ol/proj';
import {
  TILE_SIZE, makeTileLoader, rasterMaxZoom, rasterTileUrl, renderParams,
} from 'helpers/raster';

// ── Projection ────────────────────────────────────────────────────────────────

proj4.defs('EPSG:32635', '+proj=utm +zone=35 +datum=WGS84 +units=m +no_defs');
register(proj4);

export const SITE_PROJECTION = 'EPSG:32635';

// Site centre: read from env var (lon,lat in WGS84) or fall back to Keros.
// Set VITE_SITE_CENTER="25.64687,36.89245" in your .env to override.
function parseSiteCenter() {
  const raw = import.meta.env.VITE_SITE_CENTER;
  if (raw) {
    const [lon, lat] = raw.split(',').map(Number);
    if (!isNaN(lon) && !isNaN(lat)) {
      return proj.transform([lon, lat], 'EPSG:4326', SITE_PROJECTION);
    }
  }
  // Keros default
  return proj.transform([25.64687372, 36.89245276], 'EPSG:4326', SITE_PROJECTION);
}

export const SITE_CENTER_UTM = parseSiteCenter();

// Generous UTM extent for the Greek archipelago
export const SITE_EXTENT = [200000, 3900000, 800000, 4400000];

// ── Basemap factories ─────────────────────────────────────────────────────────
// Each function returns a *new* TileLayer so instances are not shared between
// map instances.

// Note: we deliberately do NOT override `tileLoadFunction` with a
// `referrerPolicy = 'no-referrer'` shim here. OpenStreetMap's tile usage
// policy *requires* a Referer header and returns "Access Blocked, Referer
// is required" tiles when none is sent. Browsers may log a benign info
// message about a less-restricted referrer policy being ignored — we
// tolerate that in exchange for tiles that actually load.

export const createOSMLayer = () =>
  new TileLayer({
    title: 'OSM',
    type: 'base',
    source: new OSM(),
    visible: true,
  });

export const createEsriSatLayer = () =>
  new TileLayer({
    title: 'Esri Satellite',
    type: 'base',
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attributions: 'Map data © Esri',
      maxZoom: 20,
    }),
    visible: false,
  });

export const createEsriTopoLayer = () =>
  new TileLayer({
    title: 'Esri Topo',
    type: 'base',
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      attributions: 'Map data © Esri',
      maxZoom: 20,
    }),
    visible: false,
  });

export const createEsriShadeLayer = () =>
  new TileLayer({
    title: 'Esri Hillshade',
    type: 'base',
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}',
      attributions: 'Map data © Esri',
      maxZoom: 20,
    }),
    visible: false,
  });

export const createDARELayer = () =>
  new TileLayer({
    title: 'DARE',
    type: 'base',
    source: new XYZ({
      url: 'https://dh.gu.se/tiles/imperium/{z}/{x}/{y}.png',
      attributions: 'DARE, CC-BY 4.0 Johan Åhlfeldt, Centre for Digital Humanities, University of Gothenburg',
      maxZoom: 18,
    }),
    visible: false,
  });

// createEsriShadeLayer and createDARELayer are kept for optional use but excluded
// from createBasemapLayers (too low resolution at site scale).

// ── Rasters ───────────────────────────────────────────────────────────────────

/**
 * A raster record's COG as a tile layer (#70): XYZ tiles in Web Mercator from
 * /rasters/<uuid>/tiles/, each fetched with the bearer token. OpenLayers
 * reprojects them to the view's projection, so the layer can be put on any of
 * the maps here (all in EPSG:32635).
 *
 *   raster     the record: uuid, file_metadata (what is in the file)
 *   getToken   () -> a currently valid access token
 *   baseUrl    where /rasters/ is reached (services/rasterUpload.rasterBaseUrl)
 *   mode       one of helpers/raster.renderModes(raster); default the first
 *   extent     in the view's projection: nothing is requested outside it
 *   onTileError(status)  a tile failed for a reason worth telling the user
 */
export const createRasterLayer = (raster, getToken, {
  baseUrl, mode = null, opacity = 1, extent = undefined, onTileError = undefined, title = 'Raster',
} = {}) =>
  new TileLayer({
    title,
    opacity,
    extent,
    source: new XYZ({
      url: rasterTileUrl({ uuid: raster.uuid, baseUrl, params: renderParams(raster, mode) }),
      tileSize: TILE_SIZE,
      maxZoom: rasterMaxZoom(raster),
      tileLoadFunction: makeTileLoader({ getToken, onError: onTileError }),
      // Draw nothing while a tile is on its way rather than a stretched parent
      // tile fading out: the raster sits on a basemap, and the flicker reads as a fault.
      transition: 0,
    }),
  });

/** Returns standard basemap layers in display order (radio group).
 *  OSM is visible by default. Esri Satellite and Topo are available
 *  but hidden. */
export const createBasemapLayers = () => [
  createOSMLayer(),
  createEsriSatLayer(),
  createEsriTopoLayer(),
];
