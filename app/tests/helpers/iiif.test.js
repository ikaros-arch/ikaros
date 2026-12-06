import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/offline/connectivity', () => ({ isOffline: vi.fn(() => false) }));

const { isOffline } = await import('@/offline/connectivity');
const { iiifImageUrl, iiifInfoUrl, iiifThumbUrl } = await import('../../src/helpers/iiif');
const { initMediaIndex, resetMediaIndexForTests } = await import('../../src/offline/mediaIndex');
const { mediaKeyFor } = await import('../../src/offline/mediaKey');

const DOMAIN = 'keros.example';

beforeEach(() => {
  resetMediaIndexForTests();
  isOffline.mockReturnValue(false);
});

async function cacheThumbnail(subtype, filename) {
  await initMediaIndex({
    mediaStore: { keys: async () => [mediaKeyFor(subtype, filename)] },
    cache: { rootUri: async () => 'file:///DATA/offline-media' },
    convertFileSrc: (uri) => uri.replace('file://', 'capacitor://localhost/_capacitor_file_'),
  });
}

describe('iiifImageUrl — online', () => {
  it('builds the IIIF URL and ignores the cache entirely', async () => {
    await cacheThumbnail('bag', 'a.jpg');
    expect(iiifImageUrl(DOMAIN, 'bag', 'a.jpg', { size: ',180' }))
      .toBe('https://keros.example/iiif/bag/a.jpg/full/,180/0/default.jpg');
  });

  it('url-encodes the filename', () => {
    expect(iiifImageUrl(DOMAIN, 'field', 'my photo.jpg')).toContain('my%20photo.jpg');
  });

  it('defaults to this deployment\'s own domain when VITE_IIIF_URL is unset', () => {
    // A dev deployment sets it, because it shares the production IIIF server
    // rather than running a second one; prod leaves it empty.
    expect(import.meta.env.VITE_IIIF_URL || '').toBe('');
    expect(iiifInfoUrl(DOMAIN, 'bag', 'a.jpg')).toBe('https://keros.example/iiif/bag/a.jpg/info.json');
  });
});

describe('iiifImageUrl — offline', () => {
  it('returns the cached thumbnail whatever size was asked for (one derivative serves all)', async () => {
    await cacheThumbnail('bag', 'a.jpg');
    isOffline.mockReturnValue(true);
    const expected = 'capacitor://localhost/_capacitor_file_/DATA/offline-media/bag__a.jpg';
    expect(iiifImageUrl(DOMAIN, 'bag', 'a.jpg', { size: ',180' })).toBe(expected);
    expect(iiifImageUrl(DOMAIN, 'bag', 'a.jpg', { size: '600,' })).toBe(expected);
    expect(iiifThumbUrl(DOMAIN, 'bag', 'a.jpg')).toBe(expected);
  });

  it('falls back to the live URL for a photo that was never cached', async () => {
    await cacheThumbnail('bag', 'a.jpg');
    isOffline.mockReturnValue(true);
    expect(iiifImageUrl(DOMAIN, 'bag', 'other.jpg')).toBe('https://keros.example/iiif/bag/other.jpg/full/max/0/default.jpg');
  });

  it('does not confuse the same filename under a different subtype', async () => {
    await cacheThumbnail('bag', 'a.jpg');
    isOffline.mockReturnValue(true);
    expect(iiifImageUrl(DOMAIN, 'field', 'a.jpg')).toContain('https://');
  });

  it('never substitutes for info.json — deep zoom needs the live tile server', async () => {
    await cacheThumbnail('bag', 'a.jpg');
    isOffline.mockReturnValue(true);
    expect(iiifInfoUrl(DOMAIN, 'bag', 'a.jpg')).toBe('https://keros.example/iiif/bag/a.jpg/info.json');
  });
});

// Phase I.2 WP8: a photo saved offline is shown from the device until it is
// uploaded — online too, since the IIIF server does not have it yet.
describe('iiifImageUrl and photos waiting to upload', () => {
  it('serves the device copy first', async () => {
    const { notePendingUpload, forgetPendingUpload } = await import('../../src/offline/uploadQueue');
    const { iiifImageUrl } = await import('../../src/helpers/iiif');
    notePendingUpload('bag', 'p1.jpg', 'capacitor://localhost/_capacitor_file_/p1.heic');
    expect(iiifImageUrl('keros', 'bag', 'p1.jpg', { size: ',120' })).toBe('capacitor://localhost/_capacitor_file_/p1.heic');
    forgetPendingUpload('bag', 'p1.jpg');
    expect(iiifImageUrl('keros', 'bag', 'p1.jpg', { size: ',120' })).toMatch(/\/iiif\/bag\/p1\.jpg\/full\/,120\//);
  });
});
