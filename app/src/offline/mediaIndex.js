/**
 * Synchronous "is this thumbnail cached, and where?" lookup, so
 * `helpers/iiif.js` can answer inside a render without every call site
 * becoming async. The set of cached keys is loaded once (one indexed column
 * from the `media` table) and the directory URI resolved once; a src is then
 * pure string work.
 *
 * Until `initMediaIndex()` has run — and always in the browser — every lookup
 * returns null, so callers fall back to the live IIIF URL exactly as before.
 */
let cachedKeys = null;
let rootUri = null;
let convertSrc = (uri) => uri;

/**
 * @param {{ mediaStore: {keys: () => Promise<string[]>},
 *           cache: {rootUri: () => Promise<string>},
 *           convertFileSrc?: (uri: string) => string }} deps
 */
export async function initMediaIndex({ mediaStore, cache, convertFileSrc = (uri) => uri }) {
  const [keys, uri] = await Promise.all([mediaStore.keys(), cache.rootUri()]);
  cachedKeys = new Set(keys);
  rootUri = String(uri).replace(/\/+$/, ''); // iOS returns the directory with a trailing slash
  convertSrc = convertFileSrc;
  return cachedKeys.size;
}

/** Record a key cached during this session, so it displays without a reload. */
export function noteMediaCached(key) {
  cachedKeys?.add(key);
}

export function mediaIndexSize() {
  return cachedKeys?.size ?? 0;
}

/**
 * @param {string} key from `mediaKeyFor()`
 * @returns {string|null} an `<img src>` for the cached file, or null if absent
 */
export function cachedMediaSrc(key) {
  if (!key || !cachedKeys?.has(key) || !rootUri) return null;
  // The key itself is already percent-encoded (`my photo.jpg` -> `my%20photo.jpg`), and it is
  // the file's *literal* name on disk. Capacitor's file server percent-decodes the path it is
  // given, so the `%` has to be escaped again here or it would look for `my photo.jpg`.
  return convertSrc(`${rootUri}/${encodeURIComponent(key)}`);
}

/** Test-only. */
export function resetMediaIndexForTests() {
  cachedKeys = null;
  rootUri = null;
  convertSrc = (uri) => uri;
}

/** What the index actually holds — for diagnosing "no thumbnails offline" on a device. */
export function mediaIndexDiagnostics() {
  return {
    loaded: cachedKeys !== null,
    size: cachedKeys?.size ?? 0,
    rootUri,
    sampleKeys: cachedKeys ? [...cachedKeys].slice(0, 3) : [],
    sampleSrc: cachedKeys?.size ? cachedMediaSrc([...cachedKeys][0]) : null,
  };
}

if (typeof window !== 'undefined') {
  window.__offlineMedia = {
    diagnostics: mediaIndexDiagnostics,
    /** Does one photo resolve to a cached file? Pass what the component holds. */
    probe: (subtype, filename) => {
      const key = `${subtype}__${encodeURIComponent(filename)}`;
      return { key, cached: cachedKeys?.has(key) ?? false, src: cachedMediaSrc(key) };
    },
  };
}
