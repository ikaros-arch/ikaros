/**
 * Thumbnail prefetch (Phase I.1 Step 8): download one IIIF derivative per
 * photo in the mirror, so photo sheets and map popups still show something
 * offline. Since the full mirror (Phase I.3) that is every photo, whatever
 * the Data Scope.
 *
 * `!400,400` — a box fit, so *both* dimensions are bounded and storage is
 * predictable for portrait and landscape alike. Measured 2026-10-03 at a
 * mean 18 kB against the live IIIF server, i.e. ~69 MB for the busiest
 * trench and ~0.5 GB for the whole project, which is why this is opt-in and
 * why the size is shown before downloading. It is crisp at the 120/180 px
 * the app renders in lists and popups and acceptably soft in the 600 px
 * expanded card; the deep-zoom viewer needs the live server either way and
 * falls back to a static image offline (`Media.jsx`).
 *
 * Every collaborator is injected, so the whole flow is testable without a
 * device, a network or a filesystem.
 */
import { mediaKeyFor } from './mediaKey';

export const THUMB_SIZE = '!400,400';

/** The photo views whose rows carry a thumbnail, and the IIIF subtype each maps to. */
export const PHOTO_VIEWS = {
  list_photo_field: 'field',
  list_photo_bag: 'bag',
  list_photo_find: 'find',
  list_photo_vessel: 'vessel',
};

/**
 * The photos to cache, from the snapshot's own cached rows — so the media
 * set always matches the data set, with no second scoping rule to drift.
 * De-duplicated by cache key: the same picture can be listed under more than
 * one row, and must not be downloaded twice.
 * @returns {Promise<{uuid: string, subtype: string, filename: string, key: string}[]>}
 */
export async function photosToCache(rowStore, views = PHOTO_VIEWS) {
  const byKey = new Map();
  for (const [view, subtype] of Object.entries(views)) {
    // eslint-disable-next-line no-await-in-loop -- four small reads; sequential is fine
    for (const row of await rowStore.getRows(view)) {
      const key = mediaKeyFor(subtype, row.filename);
      if (key && !byKey.has(key)) byKey.set(key, { uuid: row.uuid, subtype, filename: row.filename, key });
    }
  }
  return [...byKey.values()];
}

/** Run `task` over `items` with at most `limit` in flight. */
async function pooled(items, limit, task) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) {
      // eslint-disable-next-line no-await-in-loop -- that's the point: this worker takes one at a time
      await task(items[i]);
    }
  });
  await Promise.all(workers);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Download every missing thumbnail.
 *
 * Resumable: anything already recorded in the media store is skipped, so a
 * sync interrupted after 2,000 of 3,800 photos resumes rather than restarts.
 * A photo that still fails after `retries` is counted and skipped — one
 * missing thumbnail (or a legacy filename the IIIF server 404s, which this
 * dataset has) must not abort the whole prefetch.
 *
 * @returns {Promise<{downloaded: number, skipped: number, failed: number, bytes: number}>}
 */
export async function prefetchThumbnails({
  photos,
  cache,
  mediaStore,
  urlFor,
  onProgress = () => {},
  concurrency = 4,
  retries = 2,
  retryDelayMs = 500,
  shouldStop = () => false,
}) {
  const cached = new Set(await mediaStore.keys());
  const pending = photos.filter((p) => !cached.has(p.key));
  const result = { downloaded: 0, skipped: photos.length - pending.length, failed: 0, bytes: 0 };

  onProgress({ phase: 'start', total: pending.length, ...result });

  await pooled(pending, concurrency, async (photo) => {
    if (shouldStop()) return;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop -- retries are inherently sequential
        const bytes = await cache.download(photo.key, urlFor(photo));
        // eslint-disable-next-line no-await-in-loop
        await mediaStore.record({ uuid: photo.uuid, subtype: photo.subtype, key: photo.key, bytes });
        result.downloaded += 1;
        result.bytes += bytes;
        break;
      } catch (error) {
        if (attempt === retries) {
          result.failed += 1;
        } else {
          // eslint-disable-next-line no-await-in-loop
          await sleep(retryDelayMs * (attempt + 1));
        }
      }
    }
    onProgress({ phase: 'photo', total: pending.length, ...result });
  });

  onProgress({ phase: 'done', total: pending.length, ...result });
  return result;
}
