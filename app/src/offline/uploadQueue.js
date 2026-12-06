/**
 * Photos taken offline (Phase I.2, WP8): the file, kept on the device until
 * it can be uploaded.
 *
 * A photo is two writes online: the file goes to the storage API first
 * (`POST /upload/`, multipart — FileUpload.jsx), which stores it as
 * `iiif/<subtype>/<uuid>.jpg`; then the form saves the photo *row*, naming
 * that file. Offline neither can happen. So:
 *
 *  1. On picking the photo, `stashUpload` writes the file under
 *     `offline-uploads/` (not the thumbnail cache: "Delete offline data"
 *     empties that, and this file exists nowhere else yet) and the form gets
 *     the filename the server will give it, `<uuid>.jpg` — known in advance,
 *     because the storage API names photos by their uuid.
 *  2. On saving, the router (offlineWrites.js) takes the stash and queues an
 *     **upload item** right before the row: FIFO sends the file first, and
 *     the row waits on it (flush.js holds a row back while its file has
 *     failed — `dependsOn`).
 *  3. The flush sends the upload item with `sendQueuedUpload`: the same
 *     multipart request as FileUpload.jsx. A repeat is harmless — the server
 *     writes to the same path again — so replay stays idempotent.
 *
 * While waiting, the photo shows from the device: `pendingUploadSrc` answers
 * the IIIF helper for that `<subtype>/<filename>`, online too (the server
 * does not have it yet).
 *
 * The Filesystem client and Capacitor's `convertFileSrc` are injected, so
 * this is testable without a device.
 */
import { mediaKeyFor } from './mediaKey';

export const UPLOAD_VIEW = 'upload';
export const UPLOAD_DIR = 'offline-uploads';
/** The photo subtypes the storage API converts to `iiif/<subtype>/<uuid>.jpg`. */
export const PHOTO_SUBTYPES = ['field', 'find', 'bag', 'vessel'];
/**
 * Refuse bigger files at the device rather than at upload time, hours later.
 * A phone or iPad photo is 2–6 MB (HEIC/JPEG); this leaves room for large
 * TIFFs without letting one file fill the queue.
 */
export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;

/** The outbox uuid of a photo's file: its own item, separate from the row. */
export const uploadItemUuid = (photoUuid) => `${photoUuid}:file`;
/** And back: the photo a file item belongs to, or null if it is not one. */
export const photoUuidOfUpload = (itemUuid) => (String(itemUuid).endsWith(':file') ? String(itemUuid).slice(0, -5) : null);

/** The name the storage API gives a photo: `<uuid>.jpg`. */
export const storedFilenameFor = (photoUuid) => `${photoUuid}.jpg`;

// ---------------------------------------------------------------------------
// Display: picked photos the server does not have yet, by IIIF key.

const pendingSrc = new Map(); // mediaKeyFor(subtype, filename) -> src

export function notePendingUpload(subtype, filename, src) {
  const key = mediaKeyFor(subtype, filename);
  if (key && src) pendingSrc.set(key, src);
}

export function forgetPendingUpload(subtype, filename) {
  pendingSrc.delete(mediaKeyFor(subtype, filename));
}

/** The device copy of a photo still waiting to be uploaded, or null. */
export function pendingUploadSrc(subtype, filename) {
  return pendingSrc.get(mediaKeyFor(subtype, filename)) ?? null;
}

// ---------------------------------------------------------------------------
// Picked but not yet saved: held until the form saves the row.

const stash = new Map(); // photo uuid -> upload payload

/** Read a File/Blob as base64 (no `data:` prefix), as Filesystem wants it. */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.readAsDataURL(blob);
  });
}

function extensionOf(name) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(String(name ?? ''));
  return m ? `.${m[1].toLowerCase()}` : '';
}

/**
 * Keep a picked photo on the device. Returns what the form should hold:
 * `{uuid, filename}` — the uuid the row and the file share, and the stored
 * name the server will give the file.
 *
 * @param {{photoUuid: string, subtype: string, file: File, fields: object}} args
 *   `fields`: the multipart fields FileUpload.jsx sends (media type,
 *   creator, licence, EXIF context…), sent as-is at upload time.
 * @param {{fs: object, directory?: string, convertFileSrc?: Function, readBase64?: Function}} deps
 */
export async function stashUpload({ photoUuid, subtype, file, fields = {} }, {
  fs, directory = 'DATA', convertFileSrc = (u) => u, readBase64 = blobToBase64,
}) {
  if (!PHOTO_SUBTYPES.includes(subtype)) throw new Error(`Unknown photo subtype "${subtype}".`);
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(`The photo is ${(file.size / 1048576).toFixed(0)} MB; the limit is ${MAX_UPLOAD_BYTES / 1048576} MB.`);
  }
  const path = `${UPLOAD_DIR}/${photoUuid}${extensionOf(file.name)}`;
  await fs.writeFile({ path, data: await readBase64(file), directory, recursive: true });
  const filename = storedFilenameFor(photoUuid);
  const payload = {
    photoUuid, subtype, path, filename,
    originalName: file.name ?? null,
    mimeType: file.type || 'application/octet-stream',
    bytes: file.size ?? null,
    fields,
  };
  stash.set(photoUuid, payload);
  try {
    const { uri } = await fs.getUri({ path, directory });
    notePendingUpload(subtype, filename, convertFileSrc(uri));
  } catch {
    // Display only; the upload does not depend on it.
  }
  return { uuid: photoUuid, filename };
}

/** The stashed file for a photo about to be saved (and forget the stash). */
export function takeStashedUpload(photoUuid) {
  const payload = stash.get(photoUuid) ?? null;
  stash.delete(photoUuid);
  return payload;
}

export function hasStashedUpload(photoUuid) {
  return stash.has(photoUuid);
}

// ---------------------------------------------------------------------------
// Sending, and cleaning up.

function base64ToBlob(base64, type) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Upload a queued photo file: the request FileUpload.jsx makes online.
 * Throws on failure (flush.js decides retry or refused); a missing file is
 * not an HTTP answer, so it counts as refused and is shown, not retried.
 *
 * @param {object} item  the outbox item (`view: 'upload'`)
 * A refusal the browser hides: when the proxy answers with an error that
 * carries no CORS headers (e.g. nginx's 413 for a body over
 * `client_max_body_size`, 1 MB by default — found 2026-10-11), the app sees
 * no response at all, exactly like a dropped connection, and would retry
 * for ever. So a response-less failure is checked against `isReachable`:
 * if the server answers a probe, the network is fine and the upload itself
 * was refused — the item fails, with the likely reason, instead.
 *
 * @param {{fs: object, directory?: string, post: (url, formData) => Promise, uploadUrl: string,
 *   isReachable?: () => Promise<boolean>}} deps
 */
export async function sendQueuedUpload(item, { fs, directory = 'DATA', post, uploadUrl, isReachable }) {
  const p = item.payload;
  let data;
  try {
    ({ data } = await fs.readFile({ path: p.path, directory }));
  } catch {
    throw new Error(`The photo file is no longer on this device (${p.originalName ?? p.path}).`);
  }
  const form = new FormData();
  form.append('file', base64ToBlob(data, p.mimeType), p.originalName || p.filename);
  form.append('uuid', p.photoUuid);
  form.append('subtype', p.subtype);
  for (const [key, value] of Object.entries(p.fields ?? {})) {
    if (value !== null && value !== undefined && value !== '') form.append(key, String(value));
  }
  let response;
  try {
    response = await post(uploadUrl, form);
  } catch (error) {
    if (!error?.response && isReachable && await isReachable()) {
      const size = p.bytes ? ` (${(p.bytes / 1048576).toFixed(1)} MB)` : '';
      throw new Error(`The server refused the upload without saying why — most likely the file${size} `
        + 'is over its size limit (the proxy\'s client_max_body_size).');
    }
    throw error;
  }
  // Uploaded: the server has it now, so the IIIF server shows it.
  await removeUploadFile(p, { fs, directory });
  return response;
}

/** Delete a photo file kept for upload, and stop showing it from the device. */
export async function removeUploadFile(payload, { fs, directory = 'DATA' }) {
  forgetPendingUpload(payload.subtype, payload.filename);
  try { await fs.deleteFile({ path: payload.path, directory }); } catch { /* already gone */ }
}

/**
 * At start-up: show the photos still waiting in the outbox from the device
 * again (the display map is in memory only).
 */
export async function restorePendingUploads(items, { fs, directory = 'DATA', convertFileSrc = (u) => u }) {
  for (const item of items) {
    if (item.view !== UPLOAD_VIEW) continue; // eslint-disable-line no-continue
    const p = item.payload;
    try {
      // eslint-disable-next-line no-await-in-loop
      const { uri } = await fs.getUri({ path: p.path, directory });
      notePendingUpload(p.subtype, p.filename, convertFileSrc(uri));
    } catch { /* the file is gone; the upload will say so */ }
  }
}
