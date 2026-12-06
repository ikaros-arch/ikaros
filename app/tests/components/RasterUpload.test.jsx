/**
 * #69: the upload control on one raster record. Covers the entry point with
 * no parent (a raster record on its own page): the control only ever gets a
 * uuid, so nothing here depends on a photogrammetry session.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';

vi.mock('services/rasterUpload', () => ({
  tusRequest: vi.fn(), freshToken: vi.fn(), fetchRasterRow: vi.fn(), uploadBaseUrl: () => 'https://x/upload',
}));

import RasterUpload from '../../src/components/input/excavation/RasterUpload';
import { currentRasterRow, publishRasterRow, resetRasterRows } from '../../src/hooks/useRasterRow';

const UUID = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';
const reply = (status, headers = {}, detail = null) => ({ status, detail, header: (n) => headers[n] ?? null });

/** A tus server that takes any file in one go, unless told to refuse the chunk. */
function makeDeps(rows, { refuse = null } = {}) {
  const queue = [...rows];
  const calls = [];
  return {
    calls,
    baseUrl: () => 'https://x/upload',
    getToken: async () => 'tok',
    fetchRow: vi.fn(async () => (queue.length > 1 ? queue.shift() : queue[0])),
    request: vi.fn(async ({ method, url, body }) => {
      calls.push(`${method} ${url}`);
      if (method === 'HEAD') return reply(404);
      if (method === 'POST') return reply(201);
      if (method === 'PATCH') {
        if (refuse) return reply(refuse.status, {}, refuse.detail);
        return reply(204, { 'Upload-Offset': String(body.size), 'Raster-Registered': 'true' });
      }
      return reply(204);
    }),
  };
}

const row = (status, extra = {}) => ({
  uuid: UUID, status: status ? status[0].toUpperCase() + status.slice(1) : null, status_text_value: status,
  filename: null, processing_error: null, file_metadata: null, updated_at: String(Math.random()), ...extra,
});

const tiff = (name = 'ortho.tif', size = 20) => new File([new Uint8Array(size)], name, { type: 'image/tiff' });
const choose = (file) => fireEvent.change(screen.getByTestId(`raster-file-${UUID}`), { target: { files: [file] } });

afterEach(() => vi.restoreAllMocks());

describe('RasterUpload', () => {
  it('shows why processing failed, and offers to replace the file', async () => {
    const deps = makeDeps([row('failed', { processing_error: 'The file has no coordinate system or position.' })]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    expect(await screen.findByText('The file has no coordinate system or position.')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace file' })).toBeEnabled();
  });

  it('a record without a file offers the upload, sends the file to that record and follows it to Ready', async () => {
    const deps = makeDeps([row(null), row('ready', { status: 'Ready', filename: 'ortho.tif' })]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    expect(await screen.findByText('No file')).toBeInTheDocument();
    choose(tiff());
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(deps.calls).toEqual([
      `HEAD https://x/upload/rasters/uploads/${UUID}`,
      'POST https://x/upload/rasters/uploads',
      `PATCH https://x/upload/rasters/uploads/${UUID}`,
    ]);
    expect(screen.getByText('ortho.tif')).toBeInTheDocument();
  });

  it('refuses a file that is not a GeoTIFF without sending anything', async () => {
    const deps = makeDeps([row(null)]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText('No file');
    choose(tiff('photo.jpg'));
    expect(await screen.findByText(/Only GeoTIFF files/)).toBeInTheDocument();
    expect(deps.request).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason when the upload is refused, and offers a retry', async () => {
    const deps = makeDeps([row(null)], { refuse: { status: 415, detail: 'This is not a TIFF file.' } });
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText('No file');
    choose(tiff());
    expect(await screen.findByText('This is not a TIFF file.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('does not offer an upload while the worker is processing', async () => {
    const deps = makeDeps([row('processing')]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    expect(await screen.findByText('Being converted for the map.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload GeoTIFF' })).toBeDisabled();
  });

  it('an upload left unfinished can be continued or discarded', async () => {
    const deps = makeDeps([row('uploading'), row(null)]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    expect(await screen.findByText(/started but has not finished/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose file to continue' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard upload' }));
    await waitFor(() => expect(deps.calls).toEqual([`DELETE https://x/upload/rasters/uploads/${UUID}`]));
    expect(await screen.findByText('No file')).toBeInTheDocument();
  });

  it('continuing an unfinished upload refuses a file with another name, sending nothing', async () => {
    const deps = makeDeps([row('uploading', { filename: 'ortho.tif' })]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText(/started but has not finished/);
    choose(tiff('dem.tif'));
    expect(await screen.findByText(/not the file that was being uploaded \(ortho\.tif\)/)).toBeInTheDocument();
    expect(deps.request).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Choose file to continue' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('continuing refuses a file of the right name but another size, and asks for another file', async () => {
    const deps = makeDeps([row('uploading', { filename: 'ortho.tif' })]);
    deps.request.mockImplementation(async ({ method }) => (
      method === 'HEAD' ? reply(200, { 'Upload-Length': '999', 'Upload-Offset': '500' }) : reply(500)));
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText(/started but has not finished/);
    choose(tiff('ortho.tif', 20));
    expect(await screen.findByText(/not the file that was being uploaded \(999 B\)/)).toBeInTheDocument();
    expect(deps.request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Choose file to continue' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('a paused upload offers Resume and Discard, not another file chooser', async () => {
    const deps = makeDeps([row(null), row('uploading', { filename: 'ortho.tif' })]);
    let release;
    deps.request.mockImplementation(async ({ method, signal }) => {
      if (method === 'HEAD') return reply(404);
      if (method === 'POST') return reply(201);
      // The first chunk hangs until the user pauses.
      return new Promise((resolve, reject) => {
        release = resolve;
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText('No file');
    choose(tiff());
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    expect(await screen.findByText('The upload is paused.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard upload' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose file to continue' })).toBeNull();
    expect(release).toBeTypeOf('function');
  });

  it('says once why the server rejected a file that is now on the record as Failed', async () => {
    const reason = 'This TIFF has no georeferencing (no GeoTIFF tags). Export it as a GeoTIFF.';
    const deps = makeDeps(
      [row(null), row('failed', { processing_error: reason })],
      { refuse: { status: 422, detail: reason } },
    );
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText('No file');
    choose(tiff());
    expect(await screen.findByText('Failed')).toBeInTheDocument();
    expect(screen.getAllByText(reason)).toHaveLength(1);
  });

  it('shows the worker\'s warnings on a ready record', async () => {
    const deps = makeDeps([row('ready', {
      file_metadata: { warnings: [{ code: 'type_mismatch', message: 'The record is marked DEM, but the file has 3 bands.' }] },
    })]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    expect(await screen.findByText('The record is marked DEM, but the file has 3 bands.')).toBeInTheDocument();
  });

  it('has no upload controls for someone who cannot edit', async () => {
    const deps = makeDeps([row('ready')]);
    render(<RasterUpload uuid={UUID} canEdit={false} deps={deps} />);
    await screen.findByText('Ready');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId(`raster-file-${UUID}`)).toBeNull();
  });

  it('is disabled offline, and says why', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const deps = makeDeps([row(null)]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    expect(await screen.findByText(/only be uploaded while online/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload GeoTIFF' })).toBeDisabled();
  });

  it('starts by itself when handed a file', async () => {
    const deps = makeDeps([row('ready')]);
    render(<RasterUpload uuid={UUID} deps={deps} initialFile={tiff()} />);
    await waitFor(() => expect(deps.calls).toContain(`PATCH https://x/upload/rasters/uploads/${UUID}`));
    expect(deps.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1);
  });

  it('uploads a handed-over file once, however often it re-renders', async () => {
    const deps = makeDeps([row('ready')]);
    const file = tiff();
    const view = render(<RasterUpload uuid={UUID} deps={deps} initialFile={file} />);
    await waitFor(() => expect(deps.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1));
    view.rerender(<RasterUpload uuid={UUID} deps={{ ...deps }} initialFile={file} />);
    await screen.findByText('Ready');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deps.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1);
  });

  it('publishes each row it sees, for the map on the same page (#70)', async () => {
    resetRasterRows();
    const deps = makeDeps([row('ready', { status: 'Ready' })]);
    render(<RasterUpload uuid={UUID} deps={deps} />);
    await screen.findByText('Ready');
    expect(currentRasterRow(UUID).status_text_value).toBe('ready');
  });

  it('tells its parent what the record looks like now', async () => {
    const deps = makeDeps([row('ready', { filename: 'a.tif' })]);
    const onRow = vi.fn();
    render(<RasterUpload uuid={UUID} deps={deps} onRow={onRow} />);
    await waitFor(() => expect(onRow).toHaveBeenCalledWith(expect.objectContaining({ filename: 'a.tif' })));
  });

  it('shows a status published by another part of the page (the map, after a crop was saved)', async () => {
    const deps = makeDeps([row('ready', { filename: 'ortho.tif' })]);
    const onRow = vi.fn();
    render(<RasterUpload uuid={UUID} deps={deps} onRow={onRow} />);
    await screen.findByText('Ready');
    const queued = row('uploaded', { filename: 'ortho.tif' });
    act(() => publishRasterRow(queued));
    expect(await screen.findByText('Uploaded')).toBeInTheDocument();
    expect(screen.getByText(/Waiting to be converted/)).toBeInTheDocument();
    expect(onRow).toHaveBeenLastCalledWith(queued);
  });
});
