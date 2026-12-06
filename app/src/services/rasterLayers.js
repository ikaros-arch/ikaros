/**
 * Finding the rasters that belong on a map (#71). The query and the choice
 * of what belongs are in helpers/rasterLayers.js; this adds the lookups they
 * need and the requests.
 */
import { makeRequest, LIVE_ONLY_HEADER } from 'services/query';
import { mapRastersQuery, placeMapRasters } from 'helpers/rasterLayers';

// Rasters are not in the offline mirror, and the Data Scope should not hide
// a raster of the very trench or context whose map is open.
const LIVE = { [LIVE_ONLY_HEADER]: '1', 'X-Skip-Scope': '1' };

/**
 * A raster seldom has a date of its own: it is the photogrammetry session
 * that was recorded on a day. The dates of the sessions behind `rows`, as
 * { session uuid: recorded_at }. A failure only leaves those rasters undated.
 */
async function sessionDates(rows, request) {
  const sessions = [...new Set(rows.filter((row) => !row.recorded_at && row.parent_media).map((row) => row.parent_media))];
  if (!sessions.length) return {};
  try {
    const found = await request(
      'get', `list_photogrammetry?uuid=in.(${sessions.join(',')})&select=uuid,recorded_at`, {}, { ...LIVE });
    return Object.fromEntries((found || []).map((session) => [session.uuid, session.recorded_at]));
  } catch {
    return {};
  }
}

/**
 * The ready rasters for a map, newest first, each with its `level` and `at`
 * (see placeMapRasters).
 *
 *   { parentMedia }    a photogrammetry record's rasters
 *   { trench, area }   a trench's rasters, and those of its area
 *   { context }        the rasters recorded for the context or one of its
 *                      ASUs, and those of its area. A raster's `contexts`
 *                      holds ASU uuids, so the context's ASUs (and with them
 *                      its area) are looked up first.
 */
export async function fetchMapRasters(scope, request = makeRequest) {
  let resolved = scope;
  if (scope?.context) {
    const asus = await request(
      'get', `list_context_asu?context=eq.${scope.context}&select=value,area_uuid`, {}, { 'X-Skip-Scope': '1' });
    resolved = {
      contexts: [scope.context, ...(asus || []).map((a) => a.value)],
      area: (asus || []).map((a) => a.area_uuid).find(Boolean) || null,
    };
  }
  const query = mapRastersQuery(resolved);
  if (!query) return [];
  const rows = (await request('get', query, {}, { ...LIVE })) || [];
  return placeMapRasters(rows, resolved, await sessionDates(rows, request));
}
