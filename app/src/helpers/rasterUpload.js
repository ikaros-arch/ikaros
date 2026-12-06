/**
 * Raster upload (#69): everything about getting a GeoTIFF from the browser to
 * storage-api's tus endpoint (#66) and following the record until the ingest
 * worker (#67) is done with it, as plain functions with their collaborators
 * passed in. No DOM, no axios, no Keycloak here: the component hands in
 * `request`, `getToken` and `sleep`, which is what lets the tests drive a
 * whole interrupted-and-resumed upload without a network.
 *
 * The server speaks tus 1.0.0 (creation + termination). The upload's address
 * is always <base>/rasters/uploads/<raster uuid>, so resuming needs nothing
 * remembered in the browser: ask the server how far it got (HEAD) and go on
 * from there.
 *
 * Tokens: every request asks `getToken()` afresh. A 3 GB upload outlives a
 * 25-minute access token many times over; no single 16 MB chunk does.
 */

export const TUS_VERSION = '1.0.0';
export const CHUNK_BYTES = 16 * 1024 * 1024;
export const MAX_BYTES = 4 * 1024 * 1024 * 1024;
export const RETRY_DELAYS_MS = [1000, 3000, 10000];
export const POLL_INTERVAL_MS = 3000;

const CHUNK_TYPE = 'application/offset+octet-stream';
const EXTENSION = /\.tiff?$/i;

export class RasterUploadError extends Error {
  constructor(message, { status = null, cancelled = false, wrongFile = false } = {}) {
    super(message);
    this.name = 'RasterUploadError';
    this.status = status;
    this.cancelled = cancelled;
    this.wrongFile = wrongFile;   // not the file of the upload being continued
  }
}

// -- before the upload -------------------------------------------------------

/** Why this file cannot be uploaded, or null if it can. The server checks the content. */
export function validateRasterFile(file, maxBytes = MAX_BYTES) {
  if (!file || !file.name) return 'No file chosen.';
  if (!EXTENSION.test(file.name)) return 'Only GeoTIFF files (.tif, .tiff) can be uploaded.';
  if (!(Number(file.size) > 0)) return 'The file is empty.';
  if (Number(file.size) > maxBytes) {
    return `The file is ${formatBytes(file.size)}; the largest accepted is ${formatBytes(maxBytes)}. Export it as several tiles.`;
  }
  return null;
}

/** The file's name without folder or extension: the new record's identifier. */
export function identifierFromFilename(name) {
  const base = String(name ?? '').split(/[\\/]/).pop();
  return base.replace(EXTENSION, '').trim();
}

/**
 * A suggestion for the raster type from the file's name: 'dem', 'orthophoto'
 * or null. Only ever a pre-filled choice the user sees and can change.
 */
export function guessRasterType(name) {
  const words = identifierFromFilename(name).toLowerCase().split(/[^a-z0-9]+/);
  if (words.some((w) => ['dem', 'dsm', 'dtm', 'elevation'].includes(w))) return 'dem';
  if (words.some((w) => ['ortho', 'orthophoto', 'orthomosaic', 'mosaic'].includes(w))) return 'orthophoto';
  return null;
}

/**
 * Title of a raster made from a photogrammetry record: "<session> <type>",
 * numbered from the second one ("Kav3_EoS2026 Orthophoto 2") so titles under
 * one session stay distinct. `taken` are the titles already used there.
 */
export function rasterTitle(sessionIdentifier, typeLabel, taken = []) {
  const base = [sessionIdentifier, typeLabel].map((s) => String(s ?? '').trim()).filter(Boolean).join(' ');
  if (!base) return '';
  const used = new Set((taken || []).map((t) => String(t ?? '').trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * The raster record to create for a file uploaded from a photogrammetry
 * record: linked to the session, with the session's area, trench, contexts
 * and date of recording, the identifier from the file's name and the title from the
 * session and type. `rasterType` and `mediaType` are vocabulary terms
 * ({ value, label }), `updatedBy` the active actor's uuid; nothing is filled in
 * that the caller did not supply.
 */
export function newRasterRow({ uuid, file, session, rasterType, mediaType = null, takenTitles = [], updatedBy = null }) {
  const row = {
    uuid,
    identifier: identifierFromFilename(file.name),
    title: rasterTitle(session?.identifier, rasterType?.label, takenTitles),
    raster_type: rasterType?.value ?? null,
    parent_media: session?.uuid ?? null,
    area: session?.area ?? null,
    trench: session?.trench ?? null,
    contexts: Array.isArray(session?.contexts) ? session.contexts : null,
  };
  // The ground was recorded when the session was, not when the file was uploaded.
  if (session?.recorded_at) row.recorded_at = session.recorded_at;
  if (mediaType?.value) row.media_type = mediaType.value;
  // As every record page does on create: who made it (the active actor).
  if (updatedBy) row.updated_by = updatedBy;
  return row;
}

/** base64 of a string's UTF-8 bytes (tus Upload-Metadata values). */
export function base64Utf8(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary);
}

export function uploadUrl(baseUrl, uuid) {
  const base = String(baseUrl).replace(/\/+$/, '');
  return uuid ? `${base}/rasters/uploads/${uuid}` : `${base}/rasters/uploads`;
}

// -- the upload --------------------------------------------------------------

const number = (value) => {
  const n = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(n) ? n : null;
};

function failure(res, fallback) {
  return new RasterUploadError(res.detail || `${fallback} (${res.status}).`, { status: res.status });
}

/**
 * Why a chosen file cannot continue an unfinished upload. `name` and `size`
 * are what is known of the file that was being uploaded.
 */
export function wrongFileMessage({ name = null, size = null } = {}) {
  const known = [name, Number.isFinite(size) ? formatBytes(size) : null].filter(Boolean).join(', ');
  return `This is not the file that was being uploaded${known ? ` (${known})` : ''}. `
    + 'Choose that file to continue, or discard the upload to use another.';
}

/**
 * Upload `file` to the raster record `uuid`, resuming where the server
 * already is. Resolves `{ registered }` when every byte is stored and the
 * record is marked Uploaded; rejects with RasterUploadError otherwise.
 *
 *   request({ method, url, headers, body, onProgress, signal })
 *       -> { status, header(name), detail }   for ANY HTTP status;
 *          rejects only when there was no answer (network down).
 *   getToken(force)  -> a currently valid access token (force: refresh now)
 *   sleep(ms), onProgress({ sent, total }), signal (AbortSignal)
 *   continuing: the caller means to finish an upload left unfinished, so a
 *       file of another size is refused, not uploaded in its place.
 */
export async function uploadRaster({
  file, uuid, baseUrl, request, getToken,
  onProgress = () => {}, signal = null, continuing = false,
  chunkBytes = CHUNK_BYTES, retryDelays = RETRY_DELAYS_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const total = Number(file.size);
  const url = uploadUrl(baseUrl, uuid);
  const cancelled = () => Boolean(signal && signal.aborted);
  const stopIfCancelled = () => {
    if (cancelled()) throw new RasterUploadError('Upload cancelled.', { cancelled: true });
  };

  // One request with a fresh token; a 401 gets one more try with a forced refresh.
  const send = async (method, target, headers = {}, body = undefined, progress = undefined) => {
    let res;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      stopIfCancelled();
      const token = await getToken(attempt > 0);
      res = await request({
        method, url: target, body, signal, onProgress: progress,
        headers: { Authorization: `Bearer ${token}`, 'Tus-Resumable': TUS_VERSION, ...headers },
      });
      if (res.status !== 401) return res;
    }
    return res;
  };

  // Network failures and 5xx answers are retried after a pause; anything else is the answer.
  const patiently = async (fn) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const res = await fn();
        if (res.status < 500 || attempt >= retryDelays.length) return res;
      } catch (err) {
        if (err instanceof RasterUploadError) throw err;
        stopIfCancelled();
        if (attempt >= retryDelays.length) {
          throw new RasterUploadError('The connection was lost. The upload can be resumed.');
        }
      }
      await sleep(retryDelays[attempt]);
    }
  };

  const create = async () => {
    const res = await patiently(() => send('POST', uploadUrl(baseUrl), {
      'Upload-Length': String(total),
      'Upload-Metadata': `uuid ${base64Utf8(uuid)},filename ${base64Utf8(file.name)}`,
    }));
    if (res.status !== 201) throw failure(res, 'The upload could not be started');
    return 0;
  };

  // How far the server is: a byte offset, or null when it holds no upload for this record.
  const serverOffset = async () => {
    const res = await patiently(() => send('HEAD', url));
    if (res.status === 404) return null;
    if (res.status !== 200) throw failure(res, 'The upload could not be resumed');
    const length = number(res.header('Upload-Length'));
    if (length !== total) return { other: true, length };
    return number(res.header('Upload-Offset')) ?? 0;
  };

  let offset = await serverOffset();
  if (offset !== null && typeof offset === 'object') {
    if (continuing) throw new RasterUploadError(wrongFileMessage({ size: offset.length }), { wrongFile: true });
    // A different file was being uploaded to this record: drop it, start this one.
    const dropped = await patiently(() => send('DELETE', url));
    if (dropped.status !== 204 && dropped.status !== 404) throw failure(dropped, 'The earlier upload could not be replaced');
    offset = null;
  }
  if (offset === null) offset = await create();

  let registered = false;
  let finished = false;
  let stumbles = 0;
  onProgress({ sent: offset, total });
  while (!finished) {
    const start = offset;
    const body = file.slice(start, Math.min(start + chunkBytes, total));
    let res = null;
    try {
      res = await send('PATCH', url, { 'Upload-Offset': String(start), 'Content-Type': CHUNK_TYPE }, body,
        (loaded) => onProgress({ sent: Math.min(start + loaded, total), total }));
    } catch (err) {
      if (err instanceof RasterUploadError) throw err;
      stopIfCancelled();
    }
    if (res && res.status === 204) {
      stumbles = 0;
      offset = number(res.header('Upload-Offset')) ?? start + body.size;
      onProgress({ sent: offset, total });
      if (offset >= total) {
        finished = true;
        registered = res.header('Raster-Registered') === 'true';
      }
      continue;
    }
    if (res && res.status < 500 && res.status !== 409) throw failure(res, 'The upload was refused');
    // No answer, a server error, or the server is somewhere else than we thought
    // (it keeps what arrived of a broken chunk): pause, ask where it is, go on.
    if (stumbles >= retryDelays.length) {
      throw new RasterUploadError(
        res ? `The upload keeps failing (${res.status}). It can be resumed.` : 'The connection was lost. The upload can be resumed.',
        { status: res ? res.status : null });
    }
    await sleep(retryDelays[stumbles]);
    stumbles += 1;
    const where = await serverOffset();
    if (where === null) {
      finished = true; // nothing left to resume: the last chunk did arrive, only its answer was lost
    } else if (typeof where === 'object') {
      throw new RasterUploadError('Another file is being uploaded to this record.', { status: 409 });
    } else {
      offset = where;
      onProgress({ sent: offset, total });
    }
  }

  if (!registered) {
    // The file is stored but the record does not say so yet (an expired token
    // on the last chunk, or its answer never arrived). Safe to repeat.
    const res = await patiently(() => send('POST', `${url}/complete`));
    if (res.status !== 200) throw failure(res, 'The file was sent, but the record could not be updated');
  }
  onProgress({ sent: total, total });
  return { registered: true };
}

/** Give up an upload: the server deletes the partial file and restores the record's status. */
export async function abandonUpload({ uuid, baseUrl, request, getToken }) {
  const res = await request({
    method: 'DELETE', url: uploadUrl(baseUrl, uuid),
    headers: { Authorization: `Bearer ${await getToken(false)}`, 'Tus-Resumable': TUS_VERSION },
  });
  if (res.status !== 204 && res.status !== 404) throw failure(res, 'The upload could not be cancelled');
}

// -- after the upload --------------------------------------------------------

const STATES = {
  uploading: { label: 'Uploading', color: 'info', busy: true },
  uploaded: { label: 'Waiting to be processed', color: 'info', busy: true },
  processing: { label: 'Processing', color: 'info', busy: true },
  ready: { label: 'Ready', color: 'success', busy: false },
  failed: { label: 'Failed', color: 'error', busy: false },
};

/**
 * What a record's status means for the UI. `status` is media_status's
 * text_value (list_raster.status_text_value); empty means no file yet.
 *   settled   the pipeline has nothing more to do (ready, failed, or no file)
 *   canUpload a file may be sent now (the server refuses one while Processing)
 */
export function rasterState(status) {
  const known = STATES[status];
  if (!known) return { status: null, label: 'No file', color: 'default', busy: false, settled: true, canUpload: true };
  return { status, ...known, settled: !known.busy, canUpload: status !== 'processing' };
}

/**
 * Follow a record until the pipeline has settled (Ready or Failed).
 * `fetchRow()` resolves the record ({ status_text_value, ... }) or null.
 * Read errors are waited out, not fatal: the worker carries on regardless.
 * Resolves the last row seen (null if cancelled before any).
 */
export async function watchRaster({
  fetchRow, onChange = () => {}, signal = null,
  intervalMs = POLL_INTERVAL_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  let last = null;
  let seen;
  for (;;) {
    if (signal && signal.aborted) return last;
    let row = null;
    try {
      row = await fetchRow();
    } catch {
      row = null;
    }
    if (signal && signal.aborted) return last;
    if (row) {
      last = row;
      const key = `${row.status_text_value ?? ''}|${row.updated_at ?? ''}`;
      if (key !== seen) {
        seen = key;
        onChange(row);
      }
      // "No file" also ends it: nothing is on its way.
      if (rasterState(row.status_text_value).settled) return row;
    }
    await sleep(intervalMs);
  }
}

/**
 * Columns the upload and the ingest worker own. A record page saves back the
 * whole row it loaded, so a raster page left open through an upload would
 * write its stale copy of these over what the pipeline has stored since
 * (wiping status, metadata and footprint). The page saves the row without them.
 */
// `clip` (#84) is not the pipeline's, but it is saved by the crop tool alone: a form
// saving back a stale copy would undo a crop and send the raster through conversion again.
export const PIPELINE_COLUMNS = ['status', 'geom', 'filename', 'file_metadata', 'processing_error', 'clip'];

export function withoutPipelineColumns(row) {
  if (!row || typeof row !== 'object') return row;
  const rest = { ...row };
  PIPELINE_COLUMNS.forEach((column) => { delete rest[column]; });
  return rest;
}

// -- display -----------------------------------------------------------------

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

const significant = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toPrecision(4))) : String(value);
};

/** [label, value] pairs describing a raster's file_metadata (migration 074), skipping what is absent. */
export function metadataRows(meta) {
  if (!meta || typeof meta !== 'object') return [];
  const has = (v) => v !== null && v !== undefined && v !== '';
  const rows = [];
  if (has(meta.source_crs)) rows.push(['Coordinate system', String(meta.source_crs)]);
  if (has(meta.width_px) && has(meta.height_px)) rows.push(['Size', `${meta.width_px} × ${meta.height_px} px`]);
  if (has(meta.pixel_size)) rows.push(['Pixel size', `${significant(meta.pixel_size)} (in the file's units)`]);
  if (has(meta.band_count)) {
    rows.push(['Bands', `${meta.band_count}${has(meta.data_type) ? ` × ${meta.data_type}` : ''}`]);
  }
  if (has(meta.value_min) && has(meta.value_max)) {
    rows.push(['Value range', `${significant(meta.value_min)} to ${significant(meta.value_max)}`]);
  }
  if (has(meta.nodata)) rows.push(['No-data value', String(meta.nodata)]);
  if (has(meta.source_size_bytes)) rows.push(['Uploaded file', formatBytes(meta.source_size_bytes)]);
  if (has(meta.cog_size_bytes)) rows.push(['Served file', formatBytes(meta.cog_size_bytes)]);
  return rows;
}

/** The warning messages in file_metadata, as strings. */
export function metadataWarnings(meta) {
  const list = meta && Array.isArray(meta.warnings) ? meta.warnings : [];
  return list.map((w) => (w && typeof w === 'object' ? w.message : w)).filter(Boolean).map(String);
}
