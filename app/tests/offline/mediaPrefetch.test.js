import { describe, it, expect, vi } from 'vitest';
import { photosToCache, prefetchThumbnails, THUMB_SIZE } from '../../src/offline/mediaPrefetch';
import { mediaKeyFor } from '../../src/offline/mediaKey';
import { createInMemoryRowStore } from '../../src/offline/rowStore';

function fakeMediaStore(initialKeys = []) {
  const rows = new Map(initialKeys.map((k) => [k, { bytes: 0 }]));
  return {
    keys: async () => [...rows.keys()],
    record: vi.fn(async ({ key, bytes }) => { rows.set(key, { bytes }); }),
    rows,
  };
}

describe('mediaKeyFor', () => {
  it('keys on subtype + filename, so the same picture under two rows is one file', () => {
    expect(mediaKeyFor('bag', 'A.jpg')).toBe(mediaKeyFor('bag', 'A.jpg'));
    expect(mediaKeyFor('bag', 'A.jpg')).not.toBe(mediaKeyFor('field', 'A.jpg'));
  });

  it('keeps a filename with spaces or a slash inside one safe path segment', () => {
    expect(mediaKeyFor('field', 'my photo.jpg')).toBe('field__my%20photo.jpg');
    expect(mediaKeyFor('field', '../escape.jpg')).not.toContain('/');
  });

  it('is null when either part is missing, so a row without a filename is skipped', () => {
    expect(mediaKeyFor('field', null)).toBeNull();
    expect(mediaKeyFor(null, 'a.jpg')).toBeNull();
  });
});

describe('photosToCache', () => {
  it('collects photos from the cached rows of every photo view', async () => {
    const rowStore = createInMemoryRowStore();
    rowStore.replaceView('list_photo_bag', [{ uuid: 'b1', filename: 'b.jpg' }]);
    rowStore.replaceView('list_photo_field', [{ uuid: 'f1', filename: 'f.jpg' }]);
    const photos = await photosToCache(rowStore);
    expect(photos).toEqual(expect.arrayContaining([
      { uuid: 'b1', subtype: 'bag', filename: 'b.jpg', key: 'bag__b.jpg' },
      { uuid: 'f1', subtype: 'field', filename: 'f.jpg', key: 'field__f.jpg' },
    ]));
    expect(photos).toHaveLength(2);
  });

  it('downloads one file when two rows of the same subtype share a filename', async () => {
    const rowStore = createInMemoryRowStore();
    rowStore.replaceView('list_photo_bag', [{ uuid: 'b1', filename: 'same.jpg' }, { uuid: 'b2', filename: 'same.jpg' }]);
    expect(await photosToCache(rowStore)).toHaveLength(1);
  });

  it('skips rows with no filename rather than producing a broken key', async () => {
    const rowStore = createInMemoryRowStore();
    rowStore.replaceView('list_photo_bag', [{ uuid: 'b1', filename: null }, { uuid: 'b2', filename: 'ok.jpg' }]);
    expect(await photosToCache(rowStore)).toEqual([{ uuid: 'b2', subtype: 'bag', filename: 'ok.jpg', key: 'bag__ok.jpg' }]);
  });
});

describe('prefetchThumbnails', () => {
  const photos = [
    { uuid: '1', subtype: 'bag', filename: 'a.jpg', key: 'bag__a.jpg' },
    { uuid: '2', subtype: 'bag', filename: 'b.jpg', key: 'bag__b.jpg' },
  ];
  const urlFor = (p) => `https://x/iiif/${p.subtype}/${p.filename}/full/${THUMB_SIZE}/0/default.jpg`;

  it('downloads each photo once and records it', async () => {
    const cache = { download: vi.fn(async () => 18_000) };
    const mediaStore = fakeMediaStore();
    const result = await prefetchThumbnails({ photos, cache, mediaStore, urlFor });

    expect(result).toMatchObject({ downloaded: 2, skipped: 0, failed: 0, bytes: 36_000 });
    expect(cache.download).toHaveBeenCalledWith('bag__a.jpg', 'https://x/iiif/bag/a.jpg/full/!400,400/0/default.jpg');
    expect(mediaStore.record).toHaveBeenCalledTimes(2);
  });

  it('is resumable: anything already recorded is skipped, not re-downloaded', async () => {
    const cache = { download: vi.fn(async () => 18_000) };
    const mediaStore = fakeMediaStore(['bag__a.jpg']);
    const result = await prefetchThumbnails({ photos, cache, mediaStore, urlFor });

    expect(result).toMatchObject({ downloaded: 1, skipped: 1 });
    expect(cache.download).toHaveBeenCalledTimes(1);
    expect(cache.download).toHaveBeenCalledWith('bag__b.jpg', expect.any(String));
  });

  it('retries a failing download, then gives up and carries on with the rest', async () => {
    const cache = {
      download: vi.fn()
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce(18_000) // a.jpg succeeds on its retry
        .mockRejectedValue(new Error('404')), // b.jpg never succeeds
    };
    const mediaStore = fakeMediaStore();
    const result = await prefetchThumbnails({ photos, cache, mediaStore, urlFor, concurrency: 1, retries: 2, retryDelayMs: 0 });

    expect(result).toMatchObject({ downloaded: 1, failed: 1 });
    expect(mediaStore.record).toHaveBeenCalledTimes(1); // the failure is not recorded as cached
  });

  it('never runs more downloads at once than the concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const cache = {
      download: vi.fn(async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => { setTimeout(r, 1); });
        inFlight -= 1;
        return 100;
      }),
    };
    const many = Array.from({ length: 10 }, (_, i) => ({ uuid: String(i), subtype: 'bag', filename: `${i}.jpg`, key: `bag__${i}.jpg` }));
    await prefetchThumbnails({ photos: many, cache, mediaStore: fakeMediaStore(), urlFor, concurrency: 3 });

    expect(peak).toBeLessThanOrEqual(3);
    expect(cache.download).toHaveBeenCalledTimes(10);
  });

  it('reports start/photo/done progress with a running count', async () => {
    const onProgress = vi.fn();
    await prefetchThumbnails({ photos, cache: { download: async () => 10 }, mediaStore: fakeMediaStore(), urlFor, onProgress });

    const phases = onProgress.mock.calls.map((c) => c[0].phase);
    expect(phases[0]).toBe('start');
    expect(phases.at(-1)).toBe('done');
    expect(onProgress.mock.calls.at(-1)[0]).toMatchObject({ total: 2, downloaded: 2 });
  });

  it('stops early when asked (cancel / going offline mid-prefetch)', async () => {
    const cache = { download: vi.fn(async () => 10) };
    const many = Array.from({ length: 20 }, (_, i) => ({ uuid: String(i), subtype: 'bag', filename: `${i}.jpg`, key: `bag__${i}.jpg` }));
    await prefetchThumbnails({ photos: many, cache, mediaStore: fakeMediaStore(), urlFor, concurrency: 1, shouldStop: () => cache.download.mock.calls.length >= 5 });

    expect(cache.download.mock.calls.length).toBeLessThan(20);
  });
});
