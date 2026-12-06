/**
 * @vitest-environment node
 *
 * Phase I.2, WP8: photos taken offline — the file kept on the device, then
 * uploaded ahead of the row that names it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  stashUpload, takeStashedUpload, hasStashedUpload, sendQueuedUpload, removeUploadFile,
  restorePendingUploads, pendingUploadSrc, uploadItemUuid, photoUuidOfUpload, storedFilenameFor,
  MAX_UPLOAD_BYTES, UPLOAD_VIEW,
} from '../../src/offline/uploadQueue';

function fakeFs() {
  const files = new Map();
  return {
    files,
    writeFile: vi.fn(async ({ path, data }) => { files.set(path, data); }),
    readFile: vi.fn(async ({ path }) => {
      if (!files.has(path)) throw new Error('File does not exist');
      return { data: files.get(path) };
    }),
    deleteFile: vi.fn(async ({ path }) => { files.delete(path); }),
    getUri: vi.fn(async ({ path }) => ({ uri: `file:///data/${path}` })),
  };
}
const file = (name = 'IMG_0001.HEIC', size = 3_000_000, type = 'image/heic') => ({ name, size, type });
const deps = (fs) => ({ fs, convertFileSrc: (u) => u.replace('file://', 'capacitor://localhost/_capacitor_file_'), readBase64: async () => 'QUJD' });

describe('stashUpload', () => {
  beforeEach(() => { takeStashedUpload('p1'); });

  it('keeps the file under offline-uploads and hands the form the name the server will use', async () => {
    const fs = fakeFs();
    const out = await stashUpload({ photoUuid: 'p1', subtype: 'bag', file: file(), fields: { creator: 'me' } }, deps(fs));

    expect(out).toEqual({ uuid: 'p1', filename: 'p1.jpg' });
    expect([...fs.files.keys()]).toEqual(['offline-uploads/p1.heic']);
    expect(hasStashedUpload('p1')).toBe(true);
    // Shown from the device until uploaded, under the IIIF name.
    expect(pendingUploadSrc('bag', 'p1.jpg')).toBe('capacitor://localhost/_capacitor_file_/data/offline-uploads/p1.heic');
  });

  it('refuses a file over the limit at once, not hours later at upload', async () => {
    const fs = fakeFs();
    await expect(stashUpload({ photoUuid: 'p1', subtype: 'bag', file: file('big.tif', MAX_UPLOAD_BYTES + 1) }, deps(fs)))
      .rejects.toThrow(/the limit is/);
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('refuses an unknown subtype', async () => {
    await expect(stashUpload({ photoUuid: 'p1', subtype: 'trench', file: file() }, deps(fakeFs()))).rejects.toThrow(/subtype/);
  });

  it('the stash is taken once, by the save', async () => {
    await stashUpload({ photoUuid: 'p1', subtype: 'find', file: file() }, deps(fakeFs()));
    expect(takeStashedUpload('p1')).toMatchObject({ photoUuid: 'p1', subtype: 'find', filename: 'p1.jpg', bytes: 3_000_000 });
    expect(takeStashedUpload('p1')).toBeNull();
  });
});

describe('sendQueuedUpload', () => {
  const item = (fsPath = 'offline-uploads/p1.heic') => ({
    view: UPLOAD_VIEW,
    uuid: uploadItemUuid('p1'),
    payload: {
      photoUuid: 'p1', subtype: 'bag', path: fsPath, filename: 'p1.jpg', originalName: 'IMG_0001.HEIC',
      mimeType: 'image/heic', bytes: 3, fields: { creator: 'me', license: '', media_type: 'Bag photo' },
    },
  });

  // The same request FileUpload.jsx makes online.
  it('posts the file and its fields, then removes the device copy', async () => {
    const fs = fakeFs();
    fs.files.set('offline-uploads/p1.heic', 'QUJD');
    const post = vi.fn(async () => ({ data: { filename: 'p1.jpg' } }));

    await sendQueuedUpload(item(), { fs, post, uploadUrl: 'https://keros/upload/' });

    const [url, form] = post.mock.calls[0];
    expect(url).toBe('https://keros/upload/');
    expect(form.get('uuid')).toBe('p1');
    expect(form.get('subtype')).toBe('bag');
    expect(form.get('creator')).toBe('me');
    expect(form.get('media_type')).toBe('Bag photo');
    expect(form.has('license')).toBe(false); // empty fields are left out, as online
    const sent = form.get('file');
    expect(sent.name).toBe('IMG_0001.HEIC');
    expect(await sent.text()).toBe('ABC');
    expect(fs.files.size).toBe(0);
  });

  it('a failed upload keeps the device copy for the retry', async () => {
    const fs = fakeFs();
    fs.files.set('offline-uploads/p1.heic', 'QUJD');
    const post = vi.fn(async () => { throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }); });
    await expect(sendQueuedUpload(item(), { fs, post, uploadUrl: 'u' })).rejects.toThrow('Network Error');
    expect(fs.files.size).toBe(1);
  });

  /**
   * Device test 2026-10-11: nginx refused a 3 MB photo with 413 (its 1 MB
   * client_max_body_size), without CORS headers, so the app saw no response
   * at all and retried for ever. With the server reachable, that is a
   * refusal: fail the item and say so.
   */
  it('a response-less failure while the server is reachable is a refusal, explained', async () => {
    const fs = fakeFs();
    fs.files.set('offline-uploads/p1.heic', 'QUJD');
    const masked = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', isAxiosError: true });
    const err = await sendQueuedUpload({ ...item(), payload: { ...item().payload, bytes: 3_250_000 } }, {
      fs, uploadUrl: 'u', post: async () => { throw masked; }, isReachable: async () => true,
    }).catch((e) => e);
    expect(err.isAxiosError).toBeUndefined(); // so flush.js marks it failed, not "retry"
    expect(err.message).toMatch(/refused the upload .* file \(3\.1 MB\) is over its size limit/);
    expect(fs.files.size).toBe(1); // kept for after the limit is raised
  });

  it('...and a genuinely dropped connection stays a retry', async () => {
    const fs = fakeFs();
    fs.files.set('offline-uploads/p1.heic', 'QUJD');
    const dropped = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', isAxiosError: true });
    await expect(sendQueuedUpload(item(), {
      fs, uploadUrl: 'u', post: async () => { throw dropped; }, isReachable: async () => false,
    })).rejects.toBe(dropped);
  });

  // Not an HTTP answer: flush.js marks it failed and shows it, rather than retrying forever.
  it('says so when the file is gone from the device', async () => {
    await expect(sendQueuedUpload(item(), { fs: fakeFs(), post: vi.fn(), uploadUrl: 'u' }))
      .rejects.toThrow(/no longer on this device \(IMG_0001.HEIC\)/);
  });
});

describe('helpers', () => {
  it('file items are named after their photo', () => {
    expect(uploadItemUuid('p1')).toBe('p1:file');
    expect(photoUuidOfUpload('p1:file')).toBe('p1');
    expect(photoUuidOfUpload('p1')).toBeNull();
    expect(storedFilenameFor('p1')).toBe('p1.jpg');
  });

  it('restorePendingUploads shows waiting photos again after a restart', async () => {
    const fs = fakeFs();
    await restorePendingUploads([
      { view: UPLOAD_VIEW, payload: { subtype: 'vessel', filename: 'v1.jpg', path: 'offline-uploads/v1.jpg' } },
      { view: 'edit_bag_pottery', payload: {} },
    ], { fs, convertFileSrc: (u) => u });
    expect(pendingUploadSrc('vessel', 'v1.jpg')).toBe('file:///data/offline-uploads/v1.jpg');
    await removeUploadFile({ subtype: 'vessel', filename: 'v1.jpg', path: 'offline-uploads/v1.jpg' }, { fs });
    expect(pendingUploadSrc('vessel', 'v1.jpg')).toBeNull();
  });
});
