/**
 * Cache key for one thumbnail, shared by the prefetch (`mediaPrefetch.js`)
 * and the display lookup (`mediaIndex.js`) — they must agree exactly or a
 * prefetched file is never found again.
 *
 * Keyed on subtype + filename rather than the photo's uuid because that is
 * precisely the IIIF server's own identity for an image
 * (`/iiif/<subtype>/<filename>/…`): two photo rows sharing a filename within
 * a subtype (403 of 27,579 rows do) resolve to the *same* picture, so they
 * should share one cached file. It also means the display side only needs
 * what it already has in hand — `MapPopup.jsx` fetches `select=filename`
 * and never sees a uuid.
 *
 * `encodeURIComponent` keeps the key a single safe path segment (2,680
 * filenames contain spaces or other characters that aren't path-safe, and a
 * `/` would otherwise escape the cache directory). It is reversible, so it
 * introduces no collisions of its own; filenames are ≤65 characters, so the
 * worst-case encoded key stays well inside the filesystem's limit.
 */
export function mediaKeyFor(subtype, filename) {
  if (!subtype || !filename) return null;
  return `${subtype}__${encodeURIComponent(filename)}`;
}
