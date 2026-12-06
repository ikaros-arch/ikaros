import { describe, it, expect } from 'vitest';
import {
  CHUNK_BYTES, MAX_BYTES, RasterUploadError,
  validateRasterFile, identifierFromFilename, guessRasterType, rasterTitle, newRasterRow, base64Utf8, uploadUrl,
  uploadRaster, abandonUpload, rasterState, watchRaster, formatBytes, metadataRows, metadataWarnings,
  withoutPipelineColumns,
} from 'helpers/rasterUpload';

const UUID = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';
const BASE = 'https://example.test/upload';
const URL_ = `${BASE}/rasters/uploads/${UUID}`;

/** A File stand-in whose slices remember which bytes they are. */
const fakeFile = (size, name = 'ortho.tif') => ({
  name,
  size,
  slice: (from, to) => ({ from, to, size: to - from }),
});

/**
 * storage-api's tus routes in miniature: one upload, with the same answers
 * the real ones give (#66), plus a script of things to go wrong.
 */
function fakeServer() {
  const server = {
    upload: null,          // { length, offset }
    stored: false,         // the original is in place
    registered: false,     // the record says Uploaded
    registerOnLastChunk: true,
    log: [],
    tokens: [],
    script: [],            // [{ method, act }] consumed in order by matching requests
    validTokens: null,     // null = any
  };
  const reply = (status, headers = {}, detail = null) => ({
    status, detail, header: (name) => headers[name] ?? null,
  });
  server.on = (method, act) => server.script.push({ method, act });
  server.request = async ({ method, url, headers, body, onProgress }) => {
    server.log.push(`${method} ${url.replace(BASE, '')}${headers['Upload-Offset'] !== undefined ? ` @${headers['Upload-Offset']}` : ''}`);
    server.tokens.push(headers.Authorization);
    const index = server.script.findIndex((s) => s.method === method);
    if (index >= 0) {
      const [{ act }] = server.script.splice(index, 1);
      const scripted = act({ headers, body, reply });
      if (scripted) return scripted;
    }
    if (server.validTokens && !server.validTokens.includes(headers.Authorization)) return reply(401, {}, 'expired');
    if (headers['Tus-Resumable'] !== '1.0.0' && !url.endsWith('/complete')) return reply(412);
    if (method === 'POST' && url === `${BASE}/rasters/uploads`) {
      server.upload = { length: Number(headers['Upload-Length']), offset: 0, metadata: headers['Upload-Metadata'] };
      return reply(201, { Location: `/upload/rasters/uploads/${UUID}` });
    }
    if (url === `${URL_}/complete`) {
      if (server.upload) return reply(409, {}, 'The upload has not finished.');
      if (!server.stored) return reply(404, {}, 'No uploaded file for this record.');
      server.registered = true;
      return reply(200);
    }
    if (url !== URL_) return reply(404);
    if (!server.upload) return reply(404, {}, 'No upload in progress for this record.');
    if (method === 'HEAD') {
      return reply(200, { 'Upload-Offset': String(server.upload.offset), 'Upload-Length': String(server.upload.length) });
    }
    if (method === 'DELETE') {
      server.upload = null;
      return reply(204);
    }
    if (method === 'PATCH') {
      if (Number(headers['Upload-Offset']) !== server.upload.offset) return reply(409, {}, 'Offset mismatch.');
      if (body.from !== server.upload.offset) throw new Error('test: body does not start at the offset');
      if (onProgress) onProgress(Math.floor(body.size / 2));
      server.upload.offset += body.size;
      const done = server.upload.offset >= server.upload.length;
      const out = { 'Upload-Offset': String(server.upload.offset) };
      if (done) {
        server.upload = null;
        server.stored = true;
        server.registered = server.registerOnLastChunk;
        out['Raster-Registered'] = server.registerOnLastChunk ? 'true' : 'false';
      }
      return reply(204, out);
    }
    return reply(405);
  };
  return server;
}

function run(server, file, extra = {}) {
  const progress = [];
  const sleeps = [];
  const promise = uploadRaster({
    file, uuid: UUID, baseUrl: `${BASE}/`, request: server.request,
    getToken: async (force) => (force ? 'forced' : 'tok'),
    onProgress: (p) => progress.push(p.sent),
    sleep: async (ms) => { sleeps.push(ms); },
    chunkBytes: 10,
    ...extra,
  });
  return { promise, progress, sleeps };
}

describe('validateRasterFile', () => {
  it('accepts .tif and .tiff in any case', () => {
    expect(validateRasterFile({ name: 'a.tif', size: 1 })).toBeNull();
    expect(validateRasterFile({ name: 'A.TIFF', size: 1 })).toBeNull();
  });
  it('refuses other extensions, empty and oversize files', () => {
    expect(validateRasterFile({ name: 'a.jpg', size: 1 })).toMatch(/GeoTIFF/);
    expect(validateRasterFile({ name: 'a.tif.zip', size: 1 })).toMatch(/GeoTIFF/);
    expect(validateRasterFile({ name: 'a.tif', size: 0 })).toMatch(/empty/);
    expect(validateRasterFile({ name: 'a.tif', size: MAX_BYTES })).toBeNull();
    expect(validateRasterFile({ name: 'a.tif', size: MAX_BYTES + 1 })).toMatch(/4\.0 GB/);
    expect(validateRasterFile(null)).toMatch(/No file/);
  });
});

describe('naming', () => {
  it('identifier is the file name without folder or extension', () => {
    expect(identifierFromFilename('Kav3_EoS2026_ortho.tif')).toBe('Kav3_EoS2026_ortho');
    expect(identifierFromFilename('C:\\data\\a.b.TIFF')).toBe('a.b');
    expect(identifierFromFilename('/x/y/dem.tif')).toBe('dem');
    expect(identifierFromFilename('noext')).toBe('noext');
  });
  it('guesses the type from whole words only', () => {
    expect(guessRasterType('Kav3_EoS2026_DEM.tif')).toBe('dem');
    expect(guessRasterType('site-ortho-2026.tif')).toBe('orthophoto');
    expect(guessRasterType('Overview_orthomosaic.tiff')).toBe('orthophoto');
    expect(guessRasterType('academy.tif')).toBeNull();     // "dem" inside a word
    expect(guessRasterType('northo.tif')).toBeNull();
    expect(guessRasterType('dem_ortho.tif')).toBe('dem');
  });
  it('title is session plus type, numbered from the second', () => {
    expect(rasterTitle('Kav3_EoS2026', 'Orthophoto', [])).toBe('Kav3_EoS2026 Orthophoto');
    expect(rasterTitle('Kav3_EoS2026', 'Orthophoto', ['Kav3_EoS2026 Orthophoto'])).toBe('Kav3_EoS2026 Orthophoto 2');
    expect(rasterTitle('Kav3_EoS2026', 'Orthophoto', ['kav3_eos2026 orthophoto ', 'Kav3_EoS2026 Orthophoto 2']))
      .toBe('Kav3_EoS2026 Orthophoto 3');
    expect(rasterTitle('Kav3_EoS2026', 'DEM', ['Kav3_EoS2026 Orthophoto'])).toBe('Kav3_EoS2026 DEM');
    expect(rasterTitle('', 'DEM', [])).toBe('DEM');
    expect(rasterTitle(null, null, [])).toBe('');
  });
  it('encodes metadata as base64 of UTF-8', () => {
    expect(base64Utf8('ortho.tif')).toBe('b3J0aG8udGlm');
    expect(base64Utf8('Δάσκαλος.tif')).toBe('zpTOrM+DzrrOsc67zr/Pgi50aWY=');
  });
  it('builds the upload address', () => {
    expect(uploadUrl('https://h/upload/', UUID)).toBe(`https://h/upload/rasters/uploads/${UUID}`);
    expect(uploadUrl('https://h/upload')).toBe('https://h/upload/rasters/uploads');
  });
});

describe('newRasterRow', () => {
  const session = { uuid: 's-1', identifier: 'Kav3_EoS2026', area: 'a-1', trench: 't-1', contexts: ['c-1', 'c-2'], title: 'x', recorded_at: '2026-05-06T21:00:00+00:00' };
  const ortho = { value: 'term-ortho', label: 'Orthophoto', text_value: 'orthophoto' };

  it('links the record to the session and copies its place and its date of recording', () => {
    expect(newRasterRow({
      uuid: UUID, file: { name: 'Kav3_ortho_final.tif' }, session, rasterType: ortho,
      mediaType: { value: 'term-raster', label: 'Raster' }, takenTitles: ['Kav3_EoS2026 Orthophoto'],
      updatedBy: 'actor-1',
    })).toEqual({
      updated_by: 'actor-1',
      uuid: UUID,
      identifier: 'Kav3_ortho_final',
      title: 'Kav3_EoS2026 Orthophoto 2',
      raster_type: 'term-ortho',
      media_type: 'term-raster',
      parent_media: 's-1',
      area: 'a-1',
      trench: 't-1',
      contexts: ['c-1', 'c-2'],
      recorded_at: '2026-05-06T21:00:00+00:00',
    });
  });

  it('leaves out what it was not given', () => {
    const row = newRasterRow({ uuid: UUID, file: { name: 'dem.tif' }, session: { uuid: 's-1', identifier: 'S' }, rasterType: null });
    expect(row).toEqual({
      uuid: UUID, identifier: 'dem', title: 'S', raster_type: null,
      parent_media: 's-1', area: null, trench: null, contexts: null,
    });
    expect('media_type' in row).toBe(false);
    expect('updated_by' in row).toBe(false);
    expect('status' in row).toBe(false);
  });
});

describe('uploadRaster', () => {
  it('creates, sends the chunks in order and reports progress', async () => {
    const server = fakeServer();
    const { promise, progress } = run(server, fakeFile(25));
    await expect(promise).resolves.toEqual({ registered: true });
    expect(server.log).toEqual([
      `HEAD /rasters/uploads/${UUID}`,
      'POST /rasters/uploads',
      `PATCH /rasters/uploads/${UUID} @0`,
      `PATCH /rasters/uploads/${UUID} @10`,
      `PATCH /rasters/uploads/${UUID} @20`,
    ]);
    expect(server.stored && server.registered).toBe(true);
    expect(progress).toEqual([0, 5, 10, 15, 20, 22, 25, 25]);
  });

  it('sends length, uuid and file name when creating', async () => {
    const server = fakeServer();
    let created;
    server.on('POST', ({ headers }) => { created = headers; });
    await run(server, fakeFile(5, 'Δ.tif')).promise;
    expect(created['Upload-Length']).toBe('5');
    expect(created['Upload-Metadata']).toBe(`uuid ${base64Utf8(UUID)},filename ${base64Utf8('Δ.tif')}`);
    expect(created['Tus-Resumable']).toBe('1.0.0');
  });

  it('marks chunks as tus bodies', async () => {
    const server = fakeServer();
    let patch;
    server.on('PATCH', ({ headers }) => { patch = headers; });
    await run(server, fakeFile(5)).promise;
    expect(patch['Content-Type']).toBe('application/offset+octet-stream');
  });

  it('uses 16 MB chunks unless told otherwise', () => {
    expect(CHUNK_BYTES).toBe(16 * 1024 * 1024);
  });

  it('resumes where the server already is, without creating again', async () => {
    const server = fakeServer();
    server.upload = { length: 25, offset: 20 };
    const { promise, progress } = run(server, fakeFile(25));
    await promise;
    expect(server.log).toEqual([`HEAD /rasters/uploads/${UUID}`, `PATCH /rasters/uploads/${UUID} @20`]);
    expect(progress[0]).toBe(20);
  });

  it('replaces an unfinished upload of a different file', async () => {
    const server = fakeServer();
    server.upload = { length: 999, offset: 500 };
    await run(server, fakeFile(15)).promise;
    expect(server.log.slice(0, 3)).toEqual([
      `HEAD /rasters/uploads/${UUID}`, `DELETE /rasters/uploads/${UUID}`, 'POST /rasters/uploads',
    ]);
    expect(server.stored).toBe(true);
  });

  it('when continuing, refuses a file of another size and leaves the unfinished upload alone', async () => {
    const server = fakeServer();
    server.upload = { length: 999, offset: 500 };
    const error = await run(server, fakeFile(15), { continuing: true }).promise.catch((e) => e);
    expect(error).toBeInstanceOf(RasterUploadError);
    expect(error.wrongFile).toBe(true);
    expect(error.message).toMatch(/not the file that was being uploaded \(999 B\)/);
    expect(server.log).toEqual([`HEAD /rasters/uploads/${UUID}`]);
    expect(server.upload).toEqual({ length: 999, offset: 500 });
  });

  it('when continuing, carries on with the file of the same size', async () => {
    const server = fakeServer();
    server.upload = { length: 25, offset: 20 };
    await run(server, fakeFile(25), { continuing: true }).promise;
    expect(server.log).toEqual([`HEAD /rasters/uploads/${UUID}`, `PATCH /rasters/uploads/${UUID} @20`]);
  });

  it('when continuing and the server holds nothing, starts the upload', async () => {
    const server = fakeServer();
    await run(server, fakeFile(15), { continuing: true }).promise;
    expect(server.log.slice(0, 2)).toEqual([`HEAD /rasters/uploads/${UUID}`, 'POST /rasters/uploads']);
  });

  it('asks for a fresh token for every request', async () => {
    const server = fakeServer();
    let n = 0;
    await run(server, fakeFile(25), { getToken: async () => `t${++n}` }).promise;
    expect(server.tokens).toEqual(['Bearer t1', 'Bearer t2', 'Bearer t3', 'Bearer t4', 'Bearer t5']);
  });

  it('retries a 401 once with a forced refresh', async () => {
    const server = fakeServer();
    server.validTokens = ['Bearer forced'];
    const forces = [];
    await run(server, fakeFile(10), {
      getToken: async (force) => { forces.push(force); return force ? 'forced' : 'stale'; },
    }).promise;
    expect(server.stored).toBe(true);
    expect(forces).toEqual([false, true, false, true, false, true]);
  });

  it('gives up on a 401 that a fresh token does not cure', async () => {
    const server = fakeServer();
    server.validTokens = [];
    await expect(run(server, fakeFile(10)).promise).rejects.toMatchObject({ status: 401, message: 'expired' });
    expect(server.log).toHaveLength(2);
  });

  it('survives a dropped chunk: pauses, asks the server where it is, goes on from there', async () => {
    const server = fakeServer();
    // The connection breaks mid-chunk; the server kept 4 of the 10 bytes.
    server.on('PATCH', () => {
      server.upload.offset += 4;
      throw new Error('network down');
    });
    const { promise, sleeps } = run(server, fakeFile(25));
    await promise;
    expect(server.log).toEqual([
      `HEAD /rasters/uploads/${UUID}`,
      'POST /rasters/uploads',
      `PATCH /rasters/uploads/${UUID} @0`,
      `HEAD /rasters/uploads/${UUID}`,
      `PATCH /rasters/uploads/${UUID} @4`,
      `PATCH /rasters/uploads/${UUID} @14`,
      `PATCH /rasters/uploads/${UUID} @24`,
    ]);
    expect(sleeps).toEqual([1000]);
    expect(server.stored).toBe(true);
  });

  it('resyncs on an offset mismatch (409)', async () => {
    const server = fakeServer();
    server.on('PATCH', () => { server.upload.offset = 7; });
    await run(server, fakeFile(25)).promise;
    expect(server.log).toContain(`PATCH /rasters/uploads/${UUID} @7`);
    expect(server.stored).toBe(true);
  });

  it('retries server errors, then gives up saying it can be resumed', async () => {
    const server = fakeServer();
    for (let i = 0; i < 4; i += 1) server.on('PATCH', ({ reply }) => reply(502, {}, 'bad gateway'));
    const { promise, sleeps } = run(server, fakeFile(25));
    await expect(promise).rejects.toThrow(/keeps failing \(502\).*resumed/);
    expect(sleeps).toEqual([1000, 3000, 10000]);
    expect(server.upload.offset).toBe(0);
  });

  it('counts failures per chunk, not for the whole upload', async () => {
    const server = fakeServer();
    const flaky = fakeFile(60);
    let n = 0;
    const request = async (req) => {
      if (req.method === 'PATCH' && (n += 1) % 2 === 1) throw new Error('blip');
      return server.request(req);
    };
    await run(server, flaky, { request }).promise;   // six chunks, each fails once
    expect(server.stored).toBe(true);
  });

  it('gives up when the network stays down', async () => {
    const server = fakeServer();
    const request = async (req) => {
      if (req.method === 'PATCH') throw new Error('offline');
      return server.request(req);
    };
    await expect(run(server, fakeFile(25), { request }).promise).rejects.toThrow(/connection was lost.*resumed/);
  });

  it('stops at once on a refusal and shows the server\'s reason', async () => {
    const server = fakeServer();
    server.on('PATCH', ({ reply }) => reply(415, {}, 'This is not a TIFF file.'));
    const { promise, sleeps } = run(server, fakeFile(25));
    await expect(promise).rejects.toMatchObject({ status: 415, message: 'This is not a TIFF file.' });
    expect(sleeps).toEqual([]);
    expect(server.log.filter((l) => l.startsWith('PATCH'))).toHaveLength(1);
  });

  it('reports why an upload cannot start', async () => {
    const server = fakeServer();
    server.on('POST', ({ reply }) => reply(423, {}, 'The raster is being processed.'));
    await expect(run(server, fakeFile(5)).promise).rejects.toMatchObject({ status: 423, message: 'The raster is being processed.' });
    const plain = fakeServer();
    plain.on('POST', ({ reply }) => reply(403));
    await expect(run(plain, fakeFile(5)).promise).rejects.toThrow('The upload could not be started (403).');
  });

  it('registers the file itself when the last chunk could not', async () => {
    const server = fakeServer();
    server.registerOnLastChunk = false;
    await run(server, fakeFile(15)).promise;
    expect(server.log.at(-1)).toBe(`POST /rasters/uploads/${UUID}/complete`);
    expect(server.registered).toBe(true);
  });

  it('does not call complete when the last chunk registered it', async () => {
    const server = fakeServer();
    await run(server, fakeFile(15)).promise;
    expect(server.log.some((l) => l.endsWith('/complete'))).toBe(false);
  });

  it('finishes when only the answer to the last chunk was lost', async () => {
    const server = fakeServer();
    server.upload = { length: 25, offset: 20 };
    server.on('PATCH', ({ body }) => {
      server.upload = null;      // the chunk arrived and the file was moved into place...
      server.stored = true;
      expect(body.size).toBe(5);
      throw new Error('...but the reply never came');
    });
    await run(server, fakeFile(25)).promise;
    expect(server.log.slice(-2)).toEqual([`HEAD /rasters/uploads/${UUID}`, `POST /rasters/uploads/${UUID}/complete`]);
    expect(server.registered).toBe(true);
  });

  it('fails if the file is stored but the record cannot be updated', async () => {
    const server = fakeServer();
    server.registerOnLastChunk = false;
    server.on('POST', () => null);                      // the create
    server.on('POST', ({ reply }) => reply(403, {}, 'Your account may not edit raster records.'));
    await expect(run(server, fakeFile(5)).promise).rejects.toMatchObject({ status: 403 });
  });

  it('stops when cancelled, between chunks', async () => {
    const server = fakeServer();
    const controller = new AbortController();
    server.on('PATCH', () => { controller.abort(); });
    const { promise } = run(server, fakeFile(25), { signal: controller.signal });
    await expect(promise).rejects.toMatchObject({ cancelled: true });
    expect(server.log.filter((l) => l.startsWith('PATCH'))).toHaveLength(1);
  });

  it('a request aborted mid-flight is a cancellation, not a lost connection', async () => {
    const server = fakeServer();
    const controller = new AbortController();
    const request = async (req) => {
      if (req.method === 'PATCH') {
        controller.abort();
        throw new Error('aborted');
      }
      return server.request(req);
    };
    const { promise, sleeps } = run(server, fakeFile(25), { request, signal: controller.signal });
    await expect(promise).rejects.toMatchObject({ cancelled: true });
    expect(sleeps).toEqual([]);
  });

  it('errors are RasterUploadError', async () => {
    const server = fakeServer();
    server.on('HEAD', ({ reply }) => reply(403, {}, 'no'));
    await expect(run(server, fakeFile(5)).promise).rejects.toBeInstanceOf(RasterUploadError);
  });
});

describe('abandonUpload', () => {
  it('deletes the upload with a token', async () => {
    const server = fakeServer();
    server.upload = { length: 10, offset: 3 };
    await abandonUpload({ uuid: UUID, baseUrl: BASE, request: server.request, getToken: async () => 'tok' });
    expect(server.upload).toBeNull();
    expect(server.tokens).toEqual(['Bearer tok']);
  });
  it('is fine when there is nothing to delete, and reports a refusal', async () => {
    const server = fakeServer();
    await abandonUpload({ uuid: UUID, baseUrl: BASE, request: server.request, getToken: async () => 'tok' });
    server.on('DELETE', ({ reply }) => reply(403, {}, 'no'));
    await expect(abandonUpload({ uuid: UUID, baseUrl: BASE, request: server.request, getToken: async () => 'tok' }))
      .rejects.toMatchObject({ status: 403 });
  });
});

describe('rasterState', () => {
  it('knows the pipeline states', () => {
    expect(rasterState('uploading')).toMatchObject({ busy: true, settled: false, canUpload: true });
    expect(rasterState('uploaded')).toMatchObject({ busy: true, settled: false, canUpload: true });
    expect(rasterState('processing')).toMatchObject({ label: 'Processing', busy: true, canUpload: false });
    expect(rasterState('ready')).toMatchObject({ color: 'success', settled: true, canUpload: true });
    expect(rasterState('failed')).toMatchObject({ color: 'error', settled: true, canUpload: true });
  });
  it('treats no status as no file', () => {
    for (const s of [null, undefined, '', 'something-else']) {
      expect(rasterState(s)).toMatchObject({ status: null, label: 'No file', settled: true, canUpload: true });
    }
  });
});

describe('watchRaster', () => {
  const rows = (...statuses) => statuses.map((s, i) => (s === 'ERR' ? 'ERR' : { status_text_value: s, updated_at: String(i) }));
  const watch = (sequence, extra = {}) => {
    const queue = [...sequence];
    const changes = [];
    const sleeps = [];
    const promise = watchRaster({
      fetchRow: async () => {
        const next = queue.length > 1 ? queue.shift() : queue[0];
        if (next === 'ERR') throw new Error('read failed');
        return next;
      },
      onChange: (row) => changes.push(row.status_text_value),
      sleep: async (ms) => { sleeps.push(ms); },
      ...extra,
    });
    return { promise, changes, sleeps };
  };

  it('follows the record to Ready and reports each change once', async () => {
    const same = { status_text_value: 'processing', updated_at: 'x' };
    const { promise, changes, sleeps } = watch([
      { status_text_value: 'uploaded', updated_at: 'a' }, same, same, { status_text_value: 'ready', updated_at: 'z' },
    ]);
    await expect(promise).resolves.toMatchObject({ status_text_value: 'ready' });
    expect(changes).toEqual(['uploaded', 'processing', 'ready']);
    expect(sleeps).toEqual([3000, 3000, 3000]);
  });

  it('stops at Failed', async () => {
    const { promise, changes } = watch(rows('processing', 'failed', 'ready'));
    await expect(promise).resolves.toMatchObject({ status_text_value: 'failed' });
    expect(changes).toEqual(['processing', 'failed']);
  });

  it('waits out read errors and missing rows', async () => {
    const { promise, changes } = watch(['ERR', null, ...rows('uploaded', 'ERR', 'ready')]);
    await promise;
    expect(changes).toEqual(['uploaded', 'ready']);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const { promise, changes } = watch(rows('processing'), {
      signal: controller.signal,
      sleep: async () => { controller.abort(); },
    });
    await expect(promise).resolves.toMatchObject({ status_text_value: 'processing' });
    expect(changes).toEqual(['processing']);
  });
});

describe('watchRaster, cancelled before it starts', () => {
  it('does not read the record at all', async () => {
    const controller = new AbortController();
    controller.abort();
    let reads = 0;
    const result = await watchRaster({
      fetchRow: async () => { reads += 1; return { status_text_value: 'processing' }; },
      signal: controller.signal, sleep: async () => {},
    });
    expect(result).toBeNull();
    expect(reads).toBe(0);
  });
});

describe('display', () => {
  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(63421036)).toBe('60.5 MB');
    expect(formatBytes(2.9e9)).toBe('2.7 GB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
    expect(formatBytes('x')).toBe('');
  });

  it('describes the metadata the worker wrote', () => {
    expect(metadataRows({
      nodata: null, max_zoom: 24, min_zoom: 24, warnings: [], width_px: 6698, data_type: 'uint8',
      height_px: 6591, value_max: null, value_min: null, band_count: 4, pixel_size: 0.0002823154490791,
      source_crs: 'EPSG:32630', cog_size_bytes: 62920092, source_size_bytes: 63421036,
    })).toEqual([
      ['Coordinate system', 'EPSG:32630'],
      ['Size', '6698 × 6591 px'],
      ['Pixel size', "0.0002823 (in the file's units)"],
      ['Bands', '4 × uint8'],
      ['Uploaded file', '60.5 MB'],
      ['Served file', '60.0 MB'],
    ]);
  });

  it('shows value range and no-data for a DEM, including zero', () => {
    const rows = metadataRows({ band_count: 1, data_type: 'float32', nodata: 0, value_min: 0, value_max: 643.07 });
    expect(rows).toEqual([['Bands', '1 × float32'], ['Value range', '0 to 643.1'], ['No-data value', '0']]);
  });

  it('copes with nothing', () => {
    expect(metadataRows(null)).toEqual([]);
    expect(metadataRows({})).toEqual([]);
    expect(metadataWarnings(null)).toEqual([]);
    expect(metadataWarnings({ warnings: 'x' })).toEqual([]);
  });

  it('lists warning messages', () => {
    expect(metadataWarnings({ warnings: [{ code: 'type_mismatch', message: 'Marked DEM.' }, 'plain', null, {}] }))
      .toEqual(['Marked DEM.', 'plain']);
  });
});

describe('withoutPipelineColumns', () => {
  it('drops what the pipeline owns and keeps the rest', () => {
    const row = {
      uuid: UUID, title: 'T', raster_type: 'x', updated_at: 'now',
      status: 's', geom: 'g', filename: 'f.tif', file_metadata: { a: 1 }, processing_error: 'e',
      clip: 'outline',   // #84: only the crop tool saves it; a stale copy from a form would undo a crop
    };
    expect(withoutPipelineColumns(row)).toEqual({ uuid: UUID, title: 'T', raster_type: 'x', updated_at: 'now' });
    expect(row.status).toBe('s');   // the original is untouched
  });
  it('passes nothing through', () => {
    expect(withoutPipelineColumns(null)).toBeNull();
    expect(withoutPipelineColumns(undefined)).toBeUndefined();
  });
});
