/**
 * Showing a raster on a map (#70): everything that can be decided from the
 * raster record alone, with no map and no network.
 *
 * A ready raster is a COG served as XYZ tiles in Web Mercator by TiTiler, at
 *   <base>/<uuid>/tiles/{z}/{x}/{y}?<render parameters>
 * behind the same Keycloak token as the rest of the app (#68). The record's
 * `file_metadata` (written by the ingest worker, #67) says what is in the
 * file; from that this module works out how to draw it. The proxy only lets
 * through the parameters listed in scripts/nginx/default.conf
 * ($raster_args_ok), so anything added here must be on that list.
 */

/** TiTiler's Web Mercator grid ends at zoom 24 (#80). */
export const GRID_MAX_ZOOM = 24;
/** Pixels per tile side asked for; fewer, larger requests than 256 (spike, #73). */
export const TILE_SIZE = 512;

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const meta = (row) => (row && row.file_metadata && typeof row.file_metadata === 'object' ? row.file_metadata : {});

/**
 * What the file is, for drawing: 'elevation' (one band of measured values: a
 * DEM) or 'image' (colour bands: an orthophoto). Taken from the file, not the
 * record's raster type, so an orthophoto on a record marked DEM still shows
 * as the photo it is (the worker flags that mismatch separately). Before the
 * file has been read, the raster type's label is the only clue.
 */
export function rasterKind(row) {
  const bands = finite(meta(row).band_count);
  if (bands !== null) return bands === 1 ? 'elevation' : 'image';
  const type = String(row?.raster_type_text || '').toLowerCase();
  return /\b(dem|dsm|dtm|elevation)\b/.test(type) ? 'elevation' : 'image';
}

/** The ways this raster can be drawn; the first is the default. */
export function renderModes(row) {
  if (rasterKind(row) !== 'elevation') return [{ key: 'image', label: 'Image' }];
  return [
    { key: 'relief', label: 'Elevation colours' },
    { key: 'hillshade', label: 'Hillshade' },
  ];
}

/**
 * TiTiler query parameters for drawing `row` in `mode`, as [name, value] pairs
 * (a name may repeat). An unknown mode falls back to the raster's default.
 */
export function renderParams(row, mode = null) {
  const modes = renderModes(row);
  const chosen = modes.some((m) => m.key === mode) ? mode : modes[0].key;
  const m = meta(row);
  const params = [['tilesize', String(TILE_SIZE)]];

  if (chosen === 'hillshade') {
    // The buffer gives the algorithm the neighbouring pixels at tile edges; without it every tile has a seam.
    params.push(['algorithm', 'hillshade'], ['buffer', '3']);
    return params;
  }
  if (chosen === 'relief') {
    const min = finite(m.value_min);
    const max = finite(m.value_max);
    // Without stored statistics there is nothing to stretch to: TiTiler then draws the raw values.
    if (min !== null && max !== null && max > min) {
      params.push(['rescale', `${min},${max}`], ['colormap_name', 'terrain']);
    }
    return params;
  }
  // Image. Up to four bands is grey, grey+alpha, RGB or RGBA, which TiTiler
  // draws as it is. More (multispectral) needs telling which three to use.
  const bands = finite(m.band_count);
  if (bands !== null && bands > 4) params.push(['bidx', '1'], ['bidx', '2'], ['bidx', '3']);
  return params;
}

// The characters the proxy accepts in a parameter value ($raster_args_ok).
const SAFE_VALUE = /^[A-Za-z0-9_.,:%+*()-]*$/;

/**
 * The XYZ url template for a raster's tiles. `baseUrl` is where /rasters/ is
 * reached ("https://host/rasters"). Throws on a value the proxy would refuse,
 * since that would otherwise show as a map of failed tiles with no reason.
 */
export function rasterTileUrl({ uuid, baseUrl, params = [] }) {
  if (!uuid) throw new Error('rasterTileUrl: the raster has no uuid');
  const query = params.map(([name, value]) => {
    if (!SAFE_VALUE.test(String(value))) throw new Error(`rasterTileUrl: "${name}=${value}" would be refused by the proxy`);
    return `${name}=${value}`;
  }).join('&');
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return `${base}/${uuid}/tiles/{z}/{x}/{y}${query ? `?${query}` : ''}`;
}

/**
 * The deepest zoom tiles exist for. Beyond it the map enlarges the last
 * level; asking further would only return 404s. The stored minimum is not
 * used as a limit: tiles below it still render (spike, #73).
 */
export function rasterMaxZoom(row) {
  const stored = finite(meta(row).max_zoom);
  if (stored === null) return GRID_MAX_ZOOM;
  return Math.max(0, Math.min(GRID_MAX_ZOOM, Math.round(stored)));
}

/** [minX, minY, maxX, maxY] of a GeoJSON geometry (object or string), or null. */
export function geometryExtent(geom) {
  let geometry = geom;
  if (typeof geometry === 'string') {
    try { geometry = JSON.parse(geometry); } catch { return null; }
  }
  if (!geometry || typeof geometry !== 'object') return null;
  const extent = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      if (!Number.isFinite(node[0]) || !Number.isFinite(node[1])) return;
      extent[0] = Math.min(extent[0], node[0]);
      extent[1] = Math.min(extent[1], node[1]);
      extent[2] = Math.max(extent[2], node[0]);
      extent[3] = Math.max(extent[3], node[1]);
      return;
    }
    node.forEach(walk);
  };
  if (geometry.type === 'GeometryCollection') (geometry.geometries || []).forEach((g) => walk(g?.coordinates));
  else walk(geometry.coordinates);
  return extent.every(Number.isFinite) ? extent : null;
}

/**
 * Whether the raster can be drawn, and what to say if not:
 * { ready: true } or { ready: false, severity, message }.
 */
export function rasterMapState(row) {
  if (!row) return { ready: false, severity: 'info', message: 'Loading the raster record.' };
  switch (row.status_text_value ?? null) {
    case 'ready':
      if (!geometryExtent(row.geom)) {
        return {
          ready: false, severity: 'warning',
          message: 'The file is ready, but its position was not recorded, so the map cannot find it. Upload the file again.',
        };
      }
      return { ready: true };
    case 'uploading':
      return { ready: false, severity: 'info', message: 'The file is still being uploaded. The map appears when it has been converted.' };
    case 'uploaded':
      return { ready: false, severity: 'info', message: 'The file is stored and waiting to be converted. The map appears when that is done.' };
    case 'processing':
      return { ready: false, severity: 'info', message: 'The file is being converted for the map. This page updates by itself.' };
    case 'failed':
      return {
        ready: false, severity: 'error',
        message: `There is no map because the file could not be processed. ${row.processing_error || ''}`.trim(),
      };
    default:
      return { ready: false, severity: 'info', message: 'This record has no file yet. Upload a GeoTIFF under File to see it here.' };
  }
}

/** Why tiles are not arriving, from the HTTP status of a failed tile (0: no answer). */
export function tileErrorMessage(status) {
  if (status === 401 || status === 403) return 'The raster could not be shown: your login was not accepted for raster tiles. Reload the page, or log in again.';
  if (status === 503 || status === 502 || status === 504) return 'The raster could not be shown: the raster service is not running on the server.';
  if (status === 400) return 'The raster could not be shown: the server refused the drawing settings.';
  if (status === 0) return 'The raster could not be shown: no connection to the server.';
  return `The raster could not be shown (the server answered ${status}).`;
}

/** OpenLayers' TileState values, so this module needs no OpenLayers. */
const TILE_ERROR = 3;

/**
 * A `tileLoadFunction` that fetches each tile with the bearer token (an
 * <img> cannot send one) and hands the image over as an object URL.
 *
 *   getToken()          -> a currently valid access token
 *   onError(status)     -> called for a failed tile, except a 404
 *
 * A 404 is not reported: it is the ordinary answer for a tile with nothing
 * in it at the edge of the grid. Either way the tile is marked failed so the
 * map shows what it has from other zoom levels.
 */
export function makeTileLoader({
  getToken,
  onError = () => {},
  fetchImpl = (...args) => fetch(...args),
  createObjectURL = (blob) => URL.createObjectURL(blob),
  revokeObjectURL = (url) => URL.revokeObjectURL(url),
}) {
  return async function loadTile(tile, src) {
    const fail = (status) => {
      tile.setState(TILE_ERROR);
      if (status !== 404) onError(status);
    };
    let response;
    try {
      const token = await getToken();
      response = await fetchImpl(src, { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      fail(0);
      return;
    }
    if (!response.ok) {
      fail(response.status);
      return;
    }
    let url;
    try {
      url = createObjectURL(await response.blob());
    } catch {
      fail(0);
      return;
    }
    const image = tile.getImage();
    const release = () => {
      revokeObjectURL(url);
      image.removeEventListener('load', release);
      image.removeEventListener('error', release);
    };
    image.addEventListener('load', release);
    image.addEventListener('error', release);
    image.src = url;
  };
}
