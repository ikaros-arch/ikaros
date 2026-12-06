import { describe, it, expect, beforeEach } from 'vitest';
import { photosToCache } from '../../src/offline/mediaPrefetch';
import { mediaKeyFor } from '../../src/offline/mediaKey';
import { initMediaIndex, cachedMediaSrc, resetMediaIndexForTests } from '../../src/offline/mediaIndex';
import { createInMemoryRowStore } from '../../src/offline/rowStore';

/**
 * The two halves of the media feature are written against the same key but in
 * different modules: the prefetch derives it from a cached row, the display
 * from the `subtype` prop a component happens to hold. If those ever disagree
 * every thumbnail silently falls back to the live URL and nothing shows
 * offline — so pin them against one row, per photo view.
 */
const CASES = [
  ['list_photo_field', 'field'],
  ['list_photo_bag', 'bag'],
  ['list_photo_find', 'find'],
  ['list_photo_vessel', 'vessel'],
];

beforeEach(resetMediaIndexForTests);

describe('prefetch and display agree on the cache key', () => {
  it.each(CASES)('%s -> subtype "%s"', async (view, subtype) => {
    const filename = 'E2407F76-F2C2-4803-A01B-87974D4573EE.jpg';
    const rowStore = createInMemoryRowStore();
    rowStore.replaceView(view, [{ uuid: 'p1', filename }]);

    const [photo] = await photosToCache(rowStore);
    expect(photo.subtype).toBe(subtype);

    await initMediaIndex({
      mediaStore: { keys: async () => [photo.key] }, // exactly what the prefetch recorded
      cache: { rootUri: async () => 'file:///DATA/offline-media' },
    });

    // what helpers/iiif.js computes at render time, from the component's subtype prop
    expect(cachedMediaSrc(mediaKeyFor(subtype, filename))).not.toBeNull();
  });
});
