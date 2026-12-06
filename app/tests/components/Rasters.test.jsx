/**
 * #69: the Rasters panel of a photogrammetry record. Each chosen file becomes
 * a raster record linked to the session, then uploads to that record.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('services/rasterUpload', () => ({
  tusRequest: vi.fn(), freshToken: vi.fn(), fetchRasterRow: vi.fn(), uploadBaseUrl: () => 'https://x/upload',
  createRasterRow: vi.fn(), fetchRastersOf: vi.fn(), fetchSession: vi.fn(),
}));

// The real store persists to IndexedDB, which the test DOM does not have.
const store = vi.hoisted(() => ({ state: {} }));
vi.mock('@/stores/store', () => {
  const useStore = (select) => select(store.state);
  useStore.getState = () => store.state;
  return { useStore };
});

import { Rasters } from '../../src/components/sheets/excavation/media/Rasters';

const SESSION = { uuid: 'sess-1', identifier: 'Kav3_EoS2026', area: 'area-1', trench: 'trench-1', contexts: ['asu-1'] };
const TERMS = {
  raster_type: [
    { value: 'term-dem', label: 'DEM', text_value: 'dem' },
    { value: 'term-ortho', label: 'Orthophoto', text_value: 'orthophoto' },
  ],
  media_type: [{ value: 'term-photo', label: 'Field', text_value: null }, { value: 'term-raster', label: 'Raster', text_value: null }],
};
const reply = (status, headers = {}) => ({ status, detail: null, header: (n) => headers[n] ?? null });
const tiff = (name) => new File([new Uint8Array(12)], name, { type: 'image/tiff' });

function setup({ existing = [], canEdit = true, createRow } = {}) {
  const deps = {
    fetchRows: vi.fn(async () => existing),
    fetchSession: vi.fn(async () => SESSION),
    createRow: createRow || vi.fn(async (row) => row),
  };
  const uploads = [];
  const uploadDeps = {
    baseUrl: () => 'https://x/upload',
    getToken: async () => 'tok',
    fetchRow: vi.fn(async (uuid) => ({ uuid, status: 'Ready', status_text_value: 'ready', updated_at: '1' })),
    request: vi.fn(async ({ method, url, body }) => {
      if (method === 'HEAD') return reply(404);
      if (method === 'POST') return reply(201);
      uploads.push(url);
      return reply(204, { 'Upload-Offset': String(body.size), 'Raster-Registered': 'true' });
    }),
  };
  render(<MemoryRouter><Rasters canEdit={canEdit} deps={deps} uploadDeps={uploadDeps} /></MemoryRouter>);
  return { deps, uploadDeps, uploads };
}

const chooseFiles = (...files) => fireEvent.change(screen.getByTestId('raster-files'), { target: { files } });

beforeEach(() => {
  store.state = { currUuid: 'sess-1', editMode: true, terms: TERMS, activeActor: { uuid: 'actor-1' } };
});

describe('Rasters panel', () => {
  it('creates a record per file, linked to the session, then uploads to each', async () => {
    const { deps, uploads } = setup({ existing: [{ uuid: 'old-1', title: 'Kav3_EoS2026 Orthophoto', identifier: 'first' }] });
    await screen.findByText(/Kav3_EoS2026 Orthophoto/);
    chooseFiles(tiff('Kav3_final_ortho.tif'), tiff('Kav3_DEM.tif'));
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 2 files' }));

    await waitFor(() => expect(deps.createRow).toHaveBeenCalledTimes(2));
    const [ortho, dem] = deps.createRow.mock.calls.map((c) => c[0]);
    expect(ortho).toMatchObject({
      identifier: 'Kav3_final_ortho', title: 'Kav3_EoS2026 Orthophoto 2', raster_type: 'term-ortho',
      media_type: 'term-raster', parent_media: 'sess-1', area: 'area-1', trench: 'trench-1', contexts: ['asu-1'],
      updated_by: 'actor-1',
    });
    expect(dem).toMatchObject({ identifier: 'Kav3_DEM', title: 'Kav3_EoS2026 DEM', raster_type: 'term-dem', parent_media: 'sess-1' });
    expect(ortho.uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(ortho.uuid).not.toBe(dem.uuid);

    await waitFor(() => expect(uploads).toHaveLength(2));
    expect(uploads.sort()).toEqual(
      [ortho.uuid, dem.uuid].map((u) => `https://x/upload/rasters/uploads/${u}`).sort());
    expect(screen.queryAllByTestId('raster-pending')).toHaveLength(0);
    expect(screen.getByTestId(`raster-row-${dem.uuid}`)).toBeInTheDocument();
  });

  it('numbers the titles of several files of one type in the same batch', async () => {
    const { deps } = setup();
    await screen.findByText(/No rasters linked/);
    chooseFiles(tiff('north_ortho.tif'), tiff('south_ortho.tif'));
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 2 files' }));
    await waitFor(() => expect(deps.createRow).toHaveBeenCalledTimes(2));
    expect(deps.createRow.mock.calls.map((c) => c[0].title))
      .toEqual(['Kav3_EoS2026 Orthophoto', 'Kav3_EoS2026 Orthophoto 2']);
  });

  it('asks for the raster type when the name does not say, and waits for it', async () => {
    const { deps } = setup();
    await screen.findByText(/No rasters linked/);
    chooseFiles(tiff('site_2026.tif'));
    expect(await screen.findByText(/Choose whether this is a DEM or an orthophoto/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload 0 files' })).toBeDisabled();

    await userEvent.click(screen.getByRole('combobox', { name: 'Raster type' }));
    await userEvent.click(within(screen.getByRole('listbox')).getByText('DEM'));
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }));
    await waitFor(() => expect(deps.createRow).toHaveBeenCalledTimes(1));
    expect(deps.createRow.mock.calls[0][0]).toMatchObject({ raster_type: 'term-dem', title: 'Kav3_EoS2026 DEM' });
  });

  it('does not make a record for a file that is not a GeoTIFF', async () => {
    const { deps } = setup();
    await screen.findByText(/No rasters linked/);
    chooseFiles(tiff('photo_ortho.jpg'), tiff('real_ortho.tif'));
    expect(await screen.findByText(/Only GeoTIFF files/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }));
    await waitFor(() => expect(deps.createRow).toHaveBeenCalledTimes(1));
    expect(deps.createRow.mock.calls[0][0].identifier).toBe('real_ortho');
    expect(screen.getAllByTestId('raster-pending')).toHaveLength(1);
  });

  it('keeps the file and says why when the record cannot be created', async () => {
    const createRow = vi.fn(async () => {
      const err = new Error('Request failed');
      err.response = { data: { message: 'permission denied for view edit_raster' } };
      throw err;
    });
    const { uploads } = setup({ createRow });
    await screen.findByText(/No rasters linked/);
    chooseFiles(tiff('a_ortho.tif'));
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 1 file' }));
    expect(await screen.findByText(/could not be created: permission denied for view edit_raster/)).toBeInTheDocument();
    expect(screen.getAllByTestId('raster-pending')).toHaveLength(1);
    expect(uploads).toHaveLength(0);
  });

  it('shows existing rasters with their status to someone who cannot edit, without controls', async () => {
    setup({ existing: [{ uuid: 'old-1', title: 'Kav3_EoS2026 DEM', identifier: 'x' }], canEdit: false });
    expect(await screen.findByText(/Kav3_EoS2026 DEM/)).toBeInTheDocument();
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add rasters' })).toBeNull();
    expect(screen.queryByTestId('raster-files')).toBeNull();
  });

  it('is not shown at all to a viewer when there are no rasters', async () => {
    const { deps } = setup({ canEdit: false });
    await waitFor(() => expect(deps.fetchRows).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Rasters')).toBeNull());
    expect(screen.queryByText(/No rasters linked/)).toBeNull();
  });

  it('needs edit mode as well as permission', async () => {
    store.state = { ...store.state, editMode: false };
    setup({ existing: [{ uuid: 'old-1', title: 'T', identifier: 'x' }], canEdit: true });
    await screen.findByText('T');
    expect(screen.queryByRole('button', { name: 'Add rasters' })).toBeNull();
  });
});
