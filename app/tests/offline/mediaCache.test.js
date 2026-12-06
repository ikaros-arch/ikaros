import { describe, it, expect, vi } from 'vitest';
import { createMediaCache } from '../../src/offline/mediaCache';

/** A Filesystem-shaped fake backed by a plain in-memory Map, keyed on `${directory}:${path}`. */
function createFakeFilesystem() {
  const files = new Map(); // key -> { data, size }
  const dirs = new Set();
  const key = (path, directory) => `${directory}:${path}`;
  const notFound = () => { const e = new Error('File does not exist'); e.code = 'OS-PLUG-FILE-0008'; throw e; };

  return {
    mkdir: vi.fn(async ({ path, directory }) => {
      const k = key(path, directory);
      if (dirs.has(k)) { const e = new Error('Directory already exists'); e.code = 'OS-PLUG-FILE-0010'; throw e; }
      dirs.add(k);
    }),
    writeFile: vi.fn(async ({ path, data, directory }) => {
      files.set(key(path, directory), { data, size: data.length });
      return { uri: `file:///fake/${directory}/${path}` };
    }),
    downloadFile: vi.fn(async ({ path, directory, url }) => {
      if (String(url).includes('missing')) { const e = new Error('HTTP 404'); throw e; }
      files.set(key(path, directory), { data: url, size: 18_000 });
      return { path: `file:///fake/${directory}/${path}` };
    }),
    getUri: vi.fn(async ({ path, directory }) => {
      if (!files.has(key(path, directory))) notFound();
      return { uri: `file:///fake/${directory}/${path}` };
    }),
    stat: vi.fn(async ({ path, directory }) => {
      const f = files.get(key(path, directory));
      if (!f) notFound();
      return { name: path, type: 'file', size: f.size, uri: `file:///fake/${directory}/${path}` };
    }),
    readdir: vi.fn(async ({ path, directory }) => {
      const prefix = `${directory}:${path}/`;
      const matched = [...files.entries()].filter(([k]) => k.startsWith(prefix));
      return { files: matched.map(([k, f]) => ({ name: k.slice(prefix.length), type: 'file', size: f.size })) };
    }),
    rmdir: vi.fn(async ({ path, directory }) => {
      const prefix = `${directory}:${path}/`;
      for (const k of [...files.keys()]) if (k.startsWith(prefix)) files.delete(k);
      dirs.delete(key(path, directory));
    }),
    deleteFile: vi.fn(async ({ path, directory }) => {
      if (!files.delete(key(path, directory))) notFound();
    }),
  };
}

describe('createMediaCache', () => {
  it('get() returns null for a key never put', async () => {
    const cache = createMediaCache(createFakeFilesystem());
    expect(await cache.get('missing.jpg')).toBeNull();
  });

  it('put() then get() returns a src built through convertFileSrc', async () => {
    const convertFileSrc = vi.fn((uri) => `capacitor://localhost/_capacitor_file_${uri}`);
    const cache = createMediaCache(createFakeFilesystem(), { convertFileSrc });
    await cache.put('a.jpg', 'QkFTRTY0');
    const src = await cache.get('a.jpg');
    expect(convertFileSrc).toHaveBeenCalledWith('file:///fake/DATA/offline-media/a.jpg');
    expect(src).toBe('capacitor://localhost/_capacitor_file_file:///fake/DATA/offline-media/a.jpg');
  });

  it('has() reflects whether a key is cached', async () => {
    const cache = createMediaCache(createFakeFilesystem());
    expect(await cache.has('a.jpg')).toBe(false);
    await cache.put('a.jpg', 'data');
    expect(await cache.has('a.jpg')).toBe(true);
  });

  it('uses Directory.Data by default, not Cache', async () => {
    const fs = createFakeFilesystem();
    await createMediaCache(fs).put('a.jpg', 'data');
    expect(fs.writeFile).toHaveBeenCalledWith(expect.objectContaining({ directory: 'DATA' }));
  });

  it('size() sums the bytes of every cached file', async () => {
    const cache = createMediaCache(createFakeFilesystem());
    await cache.put('a.jpg', '12345'); // length 5
    await cache.put('b.jpg', '1234567890'); // length 10
    expect(await cache.size()).toBe(15);
  });

  it('size() is 0 before anything has been cached', async () => {
    expect(await createMediaCache(createFakeFilesystem()).size()).toBe(0);
  });

  it('remove() deletes one file without affecting others', async () => {
    const cache = createMediaCache(createFakeFilesystem());
    await cache.put('a.jpg', 'x');
    await cache.put('b.jpg', 'y');
    await cache.remove('a.jpg');
    expect(await cache.has('a.jpg')).toBe(false);
    expect(await cache.has('b.jpg')).toBe(true);
  });

  it('remove() on a key that was never cached does not throw', async () => {
    await expect(createMediaCache(createFakeFilesystem()).remove('missing.jpg')).resolves.toBeUndefined();
  });

  it('clear() empties the cache', async () => {
    const cache = createMediaCache(createFakeFilesystem());
    await cache.put('a.jpg', 'x');
    await cache.clear();
    expect(await cache.has('a.jpg')).toBe(false);
    expect(await cache.size()).toBe(0);
  });
});

describe('download', () => {
  it('fetches natively to the cache path and reports the bytes written', async () => {
    const fs = createFakeFilesystem();
    const cache = createMediaCache(fs);
    const bytes = await cache.download('bag__a.jpg', 'https://x/iiif/bag/a.jpg/full/!400,400/0/default.jpg');

    expect(bytes).toBe(18_000);
    expect(fs.downloadFile).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://x/iiif/bag/a.jpg/full/!400,400/0/default.jpg',
      path: 'offline-media/bag__a.jpg',
      directory: 'DATA',
    }));
    expect(await cache.has('bag__a.jpg')).toBe(true);
  });

  it('never routes image bytes through writeFile (no base64 across the bridge)', async () => {
    const fs = createFakeFilesystem();
    await createMediaCache(fs).download('bag__a.jpg', 'https://x/a.jpg');
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('lets a failed download throw, so the prefetch can retry or count it', async () => {
    const cache = createMediaCache(createFakeFilesystem());
    await expect(cache.download('bag__m.jpg', 'https://x/missing.jpg')).rejects.toThrow();
    expect(await cache.has('bag__m.jpg')).toBe(false);
  });
});
