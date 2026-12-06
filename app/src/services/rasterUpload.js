/**
 * The real collaborators of helpers/rasterUpload.js (#69): axios for the tus
 * requests to storage-api, Keycloak for a fresh token per request, PostgREST
 * for the record. Kept apart from the helper so that one stays testable
 * without a network, and thin enough that there is little here to get wrong.
 */
import axios from 'axios';
import keycloak from 'services/keycloak';
import { makeRequest, LIVE_ONLY_HEADER } from 'services/query';
import { useStore } from '@/stores/store';

/** Seconds a token must still be valid for when a request starts (one 16 MB chunk on a slow line). */
const MIN_VALIDITY_SECONDS = 300;

// Raster records are never served from the offline mirror or queued in the
// outbox, and the Data Scope must not hide the record being uploaded to.
const LIVE = { [LIVE_ONLY_HEADER]: '1', 'X-Skip-Scope': '1' };

/** Where storage-api is reached: the reverse proxy's /upload/ on the app's own host. */
export function uploadBaseUrl() {
  return `https://${useStore.getState().env.domainName}/upload`;
}

/** Where raster tiles and files are reached (#68): /rasters/ on the app's own host. */
export function rasterBaseUrl() {
  return `https://${useStore.getState().env.domainName}/rasters`;
}

/** FastAPI's `detail` is a string for our own errors and a list for validation errors. */
function detailOf(data) {
  const detail = data && typeof data === 'object' ? data.detail : null;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((d) => d?.msg).filter(Boolean).join(' ') || null;
  return null;
}

/** `request` for uploadRaster: answers for any HTTP status, throws only when there is no answer. */
export async function tusRequest({ method, url, headers, body, onProgress, signal }) {
  const response = await axios.request({
    method, url, headers, data: body,
    signal: signal || undefined,
    validateStatus: () => true,
    transformRequest: [(data) => data],
    onUploadProgress: onProgress ? (event) => onProgress(event.loaded) : undefined,
  });
  const found = response.headers || {};
  return {
    status: response.status,
    detail: detailOf(response.data),
    header: (name) => (typeof found.get === 'function' ? found.get(name) : found[name.toLowerCase()]) ?? null,
  };
}

/** `getToken` for uploadRaster: a token good for the next few minutes; `force` refreshes regardless. */
export async function freshToken(force = false) {
  await keycloak.updateToken(force ? -1 : MIN_VALIDITY_SECONDS);
  return keycloak.token;
}

// geom and raster_type_text are for the map (#70): where the raster is and how to draw it.
const ROW_COLUMNS = 'uuid,identifier,title,filename,status,status_text_value,processing_error,file_metadata,updated_at,geom,raster_type_text';

/** The raster record as the upload control shows it, or null. */
export async function fetchRasterRow(uuid) {
  const rows = await makeRequest('get', `list_raster?uuid=eq.${uuid}&select=${ROW_COLUMNS}`, {}, { ...LIVE });
  return rows && rows[0] ? rows[0] : null;
}

/**
 * The record's crop outline (#84): { available, clip }. `available` is false
 * where the column cannot be read (the migration is not in, or no access);
 * the crop tool is then not offered, and nothing else is affected.
 */
export async function fetchRasterClip(uuid) {
  try {
    const rows = await makeRequest('get', `edit_raster?uuid=eq.${uuid}&select=clip`, {}, { ...LIVE });
    return { available: true, clip: rows[0]?.clip ?? null };
  } catch {
    return { available: false, clip: null };
  }
}

/**
 * Store the crop outline (EWKT, or null to remove the crop). The database
 * then queues the raster for conversion by itself (migration 075).
 */
export async function saveRasterClip(uuid, clip) {
  const actor = useStore.getState().activeActor?.uuid;
  const body = actor ? { clip, updated_by: actor } : { clip };
  await makeRequest('patch', `edit_raster?uuid=eq.${uuid}`, body, { Prefer: 'return=minimal', ...LIVE });
}

/** Create a raster record; resolves the stored row. */
export async function createRasterRow(row) {
  const rows = await makeRequest('post', 'edit_raster', row, { Prefer: 'return=representation', ...LIVE });
  return Array.isArray(rows) ? rows[0] : rows;
}

/** The photogrammetry record a new raster is made from: what newRasterRow copies. */
export async function fetchSession(uuid) {
  const rows = await makeRequest(
    'get', `edit_photogrammetry?uuid=eq.${uuid}&select=uuid,identifier,area,trench,contexts`, {}, { ...LIVE });
  return rows && rows[0] ? rows[0] : null;
}

const LIST_COLUMNS = `${ROW_COLUMNS},raster_type,description`;

/** The rasters made from a record, oldest first. */
export async function fetchRastersOf(parentUuid) {
  const rows = await makeRequest(
    'get', `list_raster?parent_media=eq.${parentUuid}&select=${LIST_COLUMNS}&order=created_at`, {}, { ...LIVE });
  return rows || [];
}
