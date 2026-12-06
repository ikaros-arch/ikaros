/**
 * Thumbnail cache for the offline dataset's media prefetch (Step 4). Backed
 * by `@capacitor/filesystem`; `fs` is injected (same `TcpClient`-style
 * pattern as the rest of `offline/`) so this is testable without a device.
 *
 * `Directory.Data`, never `Directory.Cache`: Capacitor's own docs say Cache
 * "can be deleted in cases of low memory" with no app-visible warning — a
 * thumbnail the user explicitly asked to keep available offline must not
 * silently vanish the way a casually-viewed one in a browser cache might.
 *
 * `get()` returns a `capacitor://`-style src ready for `<img src>`
 * (`Capacitor.convertFileSrc`), not raw bytes — callers never touch a file
 * path directly.
 */

const ROOT = 'offline-media';

function pathFor(key) {
  return `${ROOT}/${key}`;
}

/**
 * @param {{writeFile,getUri,stat,readdir,rmdir,mkdir,deleteFile}} fs a Filesystem-shaped client
 * @param {{ directory?: string, convertFileSrc?: (uri: string) => string }} [opts]
 *   `directory` defaults to the string `'DATA'` (== Capacitor's `Directory.Data`,
 *   kept as a plain string here so tests don't need the real enum import).
 */
export function createMediaCache(fs, { directory = 'DATA', convertFileSrc = (uri) => uri } = {}) {
  let rootEnsured = false;
  async function ensureRoot() {
    if (rootEnsured) return;
    try {
      await fs.mkdir({ path: ROOT, directory, recursive: true });
    } catch {
      // OS-PLUG-FILE-0010: already exists — fine, that's the common case after the first call.
    }
    rootEnsured = true;
  }

  return {
    /** @param {string} key e.g. a photo uuid+ext @param {string} base64Data */
    async put(key, base64Data) {
      await ensureRoot();
      await fs.writeFile({ path: pathFor(key), data: base64Data, directory });
    },

    /**
     * Fetch straight to disk, natively. Not `fetch` + base64 through
     * `put()`: that would carry every image across the JS bridge as a
     * ~1.3× inflated string, and would be subject to CORS from
     * `capacitor://localhost`, whereas the native download is not.
     * @returns {Promise<number>} bytes written
     */
    async download(key, url) {
      await ensureRoot();
      await fs.downloadFile({ url, path: pathFor(key), directory, recursive: true });
      const { size } = await fs.stat({ path: pathFor(key), directory });
      return size ?? 0;
    },

    /** @returns {Promise<string|null>} an `<img src>`-ready URI, or null if not cached */
    async get(key) {
      try {
        const { uri } = await fs.getUri({ path: pathFor(key), directory });
        return convertFileSrc(uri);
      } catch {
        return null;
      }
    },

    /**
     * `file://` URI of the cache directory, resolved once. `mediaIndex.js`
     * builds per-thumbnail srcs from it synchronously, which is what lets
     * `iiifImageUrl()` stay a plain function call.
     */
    async rootUri() {
      await ensureRoot();
      const { uri } = await fs.getUri({ path: ROOT, directory });
      return uri;
    },

    async has(key) {
      try {
        await fs.stat({ path: pathFor(key), directory });
        return true;
      } catch {
        return false;
      }
    },

    async remove(key) {
      try {
        await fs.deleteFile({ path: pathFor(key), directory });
      } catch {
        // already gone — removing a non-cached key is not an error for a cache.
      }
    },

    /** Total bytes currently cached — the "X MB used" figure for Settings. */
    async size() {
      try {
        const { files } = await fs.readdir({ path: ROOT, directory });
        return files.reduce((sum, f) => sum + (f.size ?? 0), 0);
      } catch {
        return 0; // root directory not created yet == nothing cached
      }
    },

    async clear() {
      try {
        await fs.rmdir({ path: ROOT, directory, recursive: true });
      } catch {
        // nothing to clear
      }
      rootEnsured = false;
    },
  };
}
