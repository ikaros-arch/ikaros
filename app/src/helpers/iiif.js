/**
 * IIIF Image API URL helpers — one home for what used to be duplicated
 * (with identical logic) in `Media.jsx` and `MapPopup.jsx` (Phase I.1 Step 5).
 *
 * Spec: {scheme}://{server}{/prefix}/{identifier}/{region}/{size}/{rotation}/{quality}.{format}
 * Notes:
 *  - size segment must be one of: full, max, w,, ,h, w,h, pct:n, !w,h
 *    Trailing/extra commas are invalid and the IIIF server will return 400.
 *  - identifier must be URL-encoded (filenames may contain spaces/special chars).
 *
 * Offline: `iiifImageUrl` returns the prefetched thumbnail instead, when one
 * was cached for that photo (`offline/mediaPrefetch.js`). That substitution
 * lives here rather than at the call sites because every thumbnail in the app
 * already comes through this one function — `Media.jsx`, `MapPopup.jsx` and
 * the rest need no change, and online behaviour is untouched. One cached
 * derivative serves every size the app asks for; `iiifInfoUrl` has no offline
 * equivalent (deep zoom needs the live tile server), so `Media.jsx` falls back
 * to a static image there.
 */
import { isOffline } from '@/offline/connectivity';
import { cachedMediaSrc } from '@/offline/mediaIndex';
import { mediaKeyFor } from '@/offline/mediaKey';
import { pendingUploadSrc } from '@/offline/uploadQueue';

/**
 * `VITE_IIIF_URL` points at the IIIF server when it is not on this
 * deployment's own domain — a dev instance typically shares the production
 * one rather than running its own. Unset (the normal case) keeps the
 * previous behaviour exactly: `https://<domain>/iiif`.
 */
const IIIF_BASE = import.meta.env.VITE_IIIF_URL || '';

export const iiifBase = (domain, subtype) => `${IIIF_BASE || `https://${domain}/iiif`}/${subtype}`;

export const iiifInfoUrl = (domain, subtype, filename) =>
  `${iiifBase(domain, subtype)}/${encodeURIComponent(filename)}/info.json`;

export const iiifImageUrl = (domain, subtype, filename, { size = 'max', rotation = 0, quality = 'default', format = 'jpg' } = {}) => {
  // A photo saved offline and not uploaded yet: only the device has it,
  // online or not (Phase I.2 WP8, offline/uploadQueue.js).
  const waiting = pendingUploadSrc(subtype, filename);
  if (waiting) return waiting;
  if (isOffline()) {
    const cached = cachedMediaSrc(mediaKeyFor(subtype, filename));
    if (cached) return cached;
  }
  return `${iiifBase(domain, subtype)}/${encodeURIComponent(filename)}/full/${size}/${rotation || 0}/${quality}.${format}`;
};

/** A small (120px-tall) thumbnail — the shape `MapPopup.jsx` uses for its popup preview. */
export const iiifThumbUrl = (domain, subtype, filename) =>
  iiifImageUrl(domain, subtype, filename, { size: ',120', rotation: 0 });
