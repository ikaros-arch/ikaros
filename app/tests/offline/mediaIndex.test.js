import { describe, it, expect, beforeEach } from 'vitest';
import {
  initMediaIndex, cachedMediaSrc, noteMediaCached, mediaIndexSize, resetMediaIndexForTests,
} from '../../src/offline/mediaIndex';
import { mediaKeyFor } from '../../src/offline/mediaKey';

const deps = (keys = []) => ({
  mediaStore: { keys: async () => keys },
  cache: { rootUri: async () => 'file:///DATA/offline-media' },
  convertFileSrc: (uri) => uri.replace('file://', 'capacitor://localhost/_capacitor_file_'),
});

beforeEach(resetMediaIndexForTests);

describe('cachedMediaSrc', () => {
  it('is null before the index is loaded, so callers fall back to the live URL', () => {
    expect(cachedMediaSrc('bag__a.jpg')).toBeNull();
  });

  it('returns a converted src for a cached key and null for one that is not cached', async () => {
    await initMediaIndex(deps(['bag__a.jpg']));
    expect(cachedMediaSrc('bag__a.jpg')).toBe('capacitor://localhost/_capacitor_file_/DATA/offline-media/bag__a.jpg');
    expect(cachedMediaSrc('bag__missing.jpg')).toBeNull();
  });

  it('re-escapes the percent in an encoded key, so the file server resolves the real filename', async () => {
    // The file on disk is literally `field__my%20photo.jpg`; Capacitor's file server
    // percent-decodes the path, so an unescaped `%20` would send it looking for a space.
    const key = mediaKeyFor('field', 'my photo.jpg');
    await initMediaIndex(deps([key]));
    expect(cachedMediaSrc(key)).toMatch(/field__my%2520photo\.jpg$/);
  });

  it('is null for a null key (a photo row with no filename)', async () => {
    await initMediaIndex(deps(['bag__a.jpg']));
    expect(cachedMediaSrc(null)).toBeNull();
  });

  it('does not double the slash when the platform returns the directory with a trailing one', async () => {
    // iOS does exactly this: ".../Documents/offline-media/"
    await initMediaIndex({
      mediaStore: { keys: async () => ['bag__a.jpg'] },
      cache: { rootUri: async () => 'file:///DATA/offline-media/' },
    });
    expect(cachedMediaSrc('bag__a.jpg')).toBe('file:///DATA/offline-media/bag__a.jpg');
  });
});

describe('initMediaIndex / noteMediaCached', () => {
  it('reports how many thumbnails are cached', async () => {
    expect(await initMediaIndex(deps(['a', 'b']))).toBe(2);
    expect(mediaIndexSize()).toBe(2);
  });

  it('a thumbnail cached during this session shows without a reload', async () => {
    await initMediaIndex(deps([]));
    expect(cachedMediaSrc('bag__new.jpg')).toBeNull();
    noteMediaCached('bag__new.jpg');
    expect(cachedMediaSrc('bag__new.jpg')).not.toBeNull();
  });

  it('noteMediaCached before loading does not resurrect a stale index', () => {
    noteMediaCached('bag__a.jpg');
    expect(cachedMediaSrc('bag__a.jpg')).toBeNull();
  });
});
