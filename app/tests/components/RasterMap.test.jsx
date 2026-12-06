/**
 * #70: the map on a raster record. OpenLayers itself is real here (it builds
 * layers and sources without a canvas); what is checked is which layer the
 * component asks for, and what it says when there is nothing to draw.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';

vi.mock('services/rasterUpload', () => ({
  fetchRasterRow: vi.fn(), freshToken: vi.fn(async () => 'tok'), rasterBaseUrl: () => 'https://host/rasters',
  fetchRasterClip: vi.fn(async () => ({ available: false, clip: null })), saveRasterClip: vi.fn(),
}));

// Real OpenLayers, with the maps and raster layers it is asked for recorded.
vi.mock('ol', async (original) => {
  const ol = await original();
  const maps = [];
  class Map extends ol.Map {
    constructor(options) { super(options); maps.push(this); }
  }
  return { ...ol, Map, mapsForTest: maps };
});
vi.mock('../../src/components/sheets/excavation/map/olSetup', async (original) => {
  const setup = await original();
  return { ...setup, createRasterLayer: vi.fn(setup.createRasterLayer) };
});

import { mapsForTest } from 'ol';
import RasterMap from '../../src/components/sheets/excavation/map/RasterMap';
import { createRasterLayer } from '../../src/components/sheets/excavation/map/olSetup';
import Feature from 'ol/Feature';
import Polygon from 'ol/geom/Polygon';
import { currentRasterRow, publishRasterRow, resetRasterRows } from '../../src/hooks/useRasterRow';

const UUID = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';
const SQUARE = { type: 'MultiPolygon', coordinates: [[[[357000, 4083000], [357040, 4083000], [357040, 4083030], [357000, 4083030], [357000, 4083000]]]] };
const ORTHO = { band_count: 4, data_type: 'uint8', max_zoom: 23 };
const DEM = { band_count: 1, data_type: 'float32', value_min: 12.5, value_max: 203.25, max_zoom: 22 };
const ready = (file_metadata, extra = {}) => ({ uuid: UUID, status_text_value: 'ready', geom: SQUARE, file_metadata, ...extra });

const deps = () => ({ fetchRow: vi.fn(async () => null), getToken: vi.fn(async () => 'tok'), baseUrl: () => 'https://host/rasters' });
const show = (row, d = deps()) => {
  if (row) publishRasterRow(row);
  return { deps: d, ...render(<RasterMap uuid={UUID} deps={d} />) };
};
/** The raster layers on the map now (the basemaps and the footprint are not made by createRasterLayer). */
const rasterLayers = () => {
  const made = createRasterLayer.mock.results.map((r) => r.value);
  return mapsForTest.at(-1).getLayers().getArray().filter((layer) => made.includes(layer));
};
const lastOptions = () => createRasterLayer.mock.calls.at(-1)[2];

beforeEach(() => {
  resetRasterRows();
  createRasterLayer.mockClear();
  mapsForTest.length = 0;
});

describe('createRasterLayer', () => {
  it('asks TiTiler for the record\'s own tiles, drawn the way the file calls for', () => {
    const layer = createRasterLayer(ready(DEM), async () => 'tok', { baseUrl: 'https://host/rasters', opacity: 0.4, extent: [1, 2, 3, 4] });
    const source = layer.getSource();
    expect(source.getUrls()).toEqual([`https://host/rasters/${UUID}/tiles/{z}/{x}/{y}?tilesize=512&rescale=12.5,203.25&colormap_name=terrain`]);
    expect(source.getTileGrid().getMaxZoom()).toBe(22);
    expect(source.getTileGrid().getTileSize(0)).toBe(512);
    expect(source.getProjection().getCode()).toBe('EPSG:3857');
    expect(layer.getOpacity()).toBe(0.4);
    expect(layer.getExtent()).toEqual([1, 2, 3, 4]);
  });

  it('draws in the mode asked for', () => {
    const layer = createRasterLayer(ready(DEM), async () => 'tok', { baseUrl: 'https://host/rasters', mode: 'hillshade' });
    expect(layer.getSource().getUrls()[0]).toMatch(/\?tilesize=512&algorithm=hillshade&buffer=3$/);
  });

  it('loads tiles through the token-carrying loader, not a plain image request', async () => {
    const getToken = vi.fn(async () => 'tok');
    const onTileError = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 503 });
    const layer = createRasterLayer(ready(ORTHO), getToken, { baseUrl: 'https://host/rasters', onTileError });
    const tile = { setState: vi.fn(), getImage: () => ({ addEventListener() {}, removeEventListener() {} }) };
    await layer.getSource().getTileLoadFunction()(tile, 'https://host/rasters/x/tiles/1/2/3');
    expect(getToken).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith('https://host/rasters/x/tiles/1/2/3', { headers: { Authorization: 'Bearer tok' } });
    expect(onTileError).toHaveBeenCalledWith(503);
    fetchSpy.mockRestore();
  });
});

describe('RasterMap', () => {
  it('says why there is no map for a record without a file, and shows no map', () => {
    show({ uuid: UUID, status_text_value: null });
    expect(screen.getByText(/no file yet/)).toBeInTheDocument();
    expect(screen.queryByTestId('raster-map')).toBeNull();
    expect(screen.queryByText('Opacity')).toBeNull();
  });

  it('says a file is still being converted, and why one failed', () => {
    const { rerender } = show({ uuid: UUID, status_text_value: 'processing' });
    expect(screen.getByText(/being converted for the map/)).toBeInTheDocument();
    act(() => publishRasterRow({ uuid: UUID, status_text_value: 'failed', processing_error: 'This TIFF has no georeferencing.' }));
    rerender(<RasterMap uuid={UUID} deps={deps()} />);
    expect(screen.getByText(/could not be processed\. This TIFF has no georeferencing\./)).toBeInTheDocument();
    expect(screen.queryByTestId('raster-map')).toBeNull();
  });

  it('shows the map with an opacity control for a ready raster', () => {
    show(ready(ORTHO));
    expect(screen.getByTestId('raster-map')).toBeInTheDocument();
    expect(screen.getByText('Opacity')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'How to draw the raster' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers elevation colours or hillshade for a DEM', () => {
    show(ready(DEM));
    expect(screen.getByRole('button', { name: 'Elevation colours' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Hillshade' }));
    expect(screen.getByRole('button', { name: 'Hillshade' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('appears by itself when the record becomes ready', () => {
    show({ uuid: UUID, status_text_value: 'processing' });
    expect(screen.queryByTestId('raster-map')).toBeNull();
    act(() => publishRasterRow(ready(ORTHO)));
    expect(screen.getByTestId('raster-map')).toBeInTheDocument();
    expect(screen.queryByText(/being converted/)).toBeNull();
  });

  it('gives way to a message again when the file is replaced', () => {
    show(ready(ORTHO));
    act(() => publishRasterRow({ uuid: UUID, status_text_value: 'uploading', geom: SQUARE, file_metadata: ORTHO }));
    expect(screen.queryByTestId('raster-map')).toBeNull();
    expect(screen.getByText(/still being uploaded/)).toBeInTheDocument();
  });

  it('fetches the record when no upload control has published it', async () => {
    const d = deps();
    d.fetchRow.mockResolvedValue(ready(ORTHO));
    show(null, d);
    expect(screen.getByText(/Loading the raster record/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('raster-map')).toBeInTheDocument());
    expect(d.fetchRow).toHaveBeenCalledWith(UUID);
  });

  it('puts the record\'s raster on the map, limited to its footprint and fitted to it', () => {
    show(ready(DEM));
    expect(rasterLayers()).toHaveLength(1);
    expect(createRasterLayer.mock.calls[0][0].uuid).toBe(UUID);
    expect(lastOptions()).toMatchObject({ baseUrl: 'https://host/rasters', mode: 'relief', extent: [357000, 4083000, 357040, 4083030] });
    expect(rasterLayers()[0].getSource().getUrls()[0]).toMatch(/colormap_name=terrain/);
    const view = mapsForTest.at(-1).getView();
    expect(view.getProjection().getCode()).toBe('EPSG:32635');
    const [x, y] = view.getCenter();
    expect(x).toBeCloseTo(357020, 0);
    expect(y).toBeCloseTo(4083015, 0);
  });

  it('follows a raster outside the site area: the view has no extent limit', () => {
    const far = { type: 'Polygon', coordinates: [[[-2727270, 3792513], [-2727268, 3792513], [-2727268, 3792515], [-2727270, 3792513]]] };
    show(ready(ORTHO, { geom: far }));
    expect(mapsForTest.at(-1).getView().getCenter()[0]).toBeCloseTo(-2727269, 0);
  });

  it('replaces the layer, not adds a second, when the way of drawing changes', () => {
    show(ready(DEM));
    const first = rasterLayers()[0];
    fireEvent.click(screen.getByRole('button', { name: 'Hillshade' }));
    expect(rasterLayers()).toHaveLength(1);
    expect(rasterLayers()[0]).not.toBe(first);
    expect(rasterLayers()[0].getSource().getUrls()[0]).toMatch(/algorithm=hillshade/);
  });

  it('changes the opacity of the layer in place', () => {
    show(ready(ORTHO));
    const layer = rasterLayers()[0];
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.35' } });
    expect(layer.getOpacity()).toBeCloseTo(0.35);
    expect(rasterLayers()[0]).toBe(layer);
    expect(createRasterLayer).toHaveBeenCalledTimes(1);
  });

  it('keeps the chosen opacity when the layer is rebuilt', () => {
    show(ready(DEM));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hillshade' }));
    expect(rasterLayers()[0].getOpacity()).toBeCloseTo(0.5);
  });

  it('does not rebuild the layer when the record changes in a way that does not touch the file', () => {
    show(ready(ORTHO));
    const layer = rasterLayers()[0];
    act(() => publishRasterRow(ready(ORTHO, { title: 'Renamed', updated_at: 'later' })));
    expect(rasterLayers()[0]).toBe(layer);
  });

  it('draws the new file when one replaces the old', () => {
    show(ready(ORTHO));
    act(() => publishRasterRow(ready(DEM)));
    expect(rasterLayers()).toHaveLength(1);
    expect(rasterLayers()[0].getSource().getUrls()[0]).toMatch(/rescale=12\.5,203\.25/);
  });

  it('redraws when the same kind of file comes with different values', () => {
    show(ready(DEM));
    act(() => publishRasterRow(ready({ ...DEM, value_min: 0, value_max: 9 })));
    expect(rasterLayers()).toHaveLength(1);
    expect(rasterLayers()[0].getSource().getUrls()[0]).toMatch(/rescale=0,9&/);
  });

  it('says once why tiles are not arriving, however many fail', () => {
    show(ready(ORTHO));
    act(() => { lastOptions().onTileError(503); lastOptions().onTileError(503); lastOptions().onTileError(401); });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/raster service is not running/);
  });

  it('clears that message when the raster is drawn afresh', () => {
    show(ready(DEM));
    act(() => lastOptions().onTileError(400));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hillshade' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes the map down with the component', () => {
    const { unmount } = show(ready(ORTHO));
    const map = mapsForTest.at(-1);
    unmount();
    expect(map.getTarget()).toBeFalsy();
  });
});

// -- cropping (#84) ----------------------------------------------------------

describe('RasterMap: cropping', () => {
  const OUTLINE = [[[357005, 4083005], [357030, 4083005], [357030, 4083025], [357005, 4083025], [357005, 4083005]]];
  const STORED = { type: 'MultiPolygon', coordinates: [OUTLINE] };
  /** The record as the server holds it; fetchRow answers with it, so a test can move it on. */
  const server = { row: null };
  const cropDeps = (clip = null, available = true) => ({
    ...deps(),
    fetchRow: vi.fn(async () => server.row),
    fetchClip: vi.fn(async () => ({ available, clip })),
    saveClip: vi.fn(async () => {}),
  });
  const showEditable = async (row, d) => {
    server.row = row;
    publishRasterRow(row);
    const view = render(<RasterMap uuid={UUID} canEdit deps={d} />);
    await act(async () => {});
    return view;
  };
  const cropSource = () => mapsForTest.at(-1).getLayers().getArray().find((l) => l.get('title') === 'Crop outline').getSource();
  const draw = (rings) => act(() => { cropSource().addFeature(new Feature(new Polygon(rings))); });
  const tools = () => mapsForTest.at(-1).getInteractions().getArray().map((i) => i.constructor.name)
    .filter((name) => ['Draw', 'Modify', 'Snap'].includes(name));
  const button = (name) => screen.getByRole('button', { name });

  it('offers no crop to someone who may not edit, and does not ask for the outline', async () => {
    const d = cropDeps();
    publishRasterRow(ready(ORTHO));
    render(<RasterMap uuid={UUID} deps={d} />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Crop' })).toBeNull();
    expect(d.fetchClip).not.toHaveBeenCalled();
  });

  it('offers no crop where the outline column cannot be read', async () => {
    await showEditable(ready(ORTHO), cropDeps(null, false));
    expect(screen.queryByRole('button', { name: 'Crop' })).toBeNull();
    expect(screen.getByTestId('raster-map')).toBeInTheDocument();
  });

  it('offers Crop on a ready raster, and the drawing tools only while cropping', async () => {
    await showEditable(ready(ORTHO), cropDeps());
    expect(tools()).toEqual([]);
    fireEvent.click(button('Crop'));
    expect(tools()).toEqual(['Draw', 'Modify', 'Snap']);
    expect(screen.getByText(/Only what is inside the outline/)).toBeInTheDocument();
    fireEvent.click(button('Cancel'));
    expect(tools()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Save crop' })).toBeNull();
  });

  it('saves what was drawn as an outline in EPSG:32635', async () => {
    const d = cropDeps();
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Crop'));
    draw(OUTLINE);
    await act(async () => { fireEvent.click(button('Save crop')); });
    expect(d.saveClip).toHaveBeenCalledWith(UUID,
      'SRID=32635;MULTIPOLYGON(((357005 4083005,357030 4083005,357030 4083025,357005 4083025,357005 4083005)))');
    expect(screen.queryByRole('button', { name: 'Save crop' })).toBeNull();
  });

  it('saves several parts as one outline', async () => {
    const d = cropDeps();
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Crop'));
    draw(OUTLINE);
    draw([[[357032, 4083002], [357038, 4083002], [357038, 4083008], [357032, 4083002]]]);
    await act(async () => { fireEvent.click(button('Save crop')); });
    expect(d.saveClip.mock.calls[0][1]).toMatch(/^SRID=32635;MULTIPOLYGON\(\(\(.*\)\),\(\(.*\)\)\)$/);
  });

  it('says what is wrong with an outline and sends nothing', async () => {
    const d = cropDeps();
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Crop'));
    fireEvent.click(button('Save crop'));
    expect(screen.getByRole('alert')).toHaveTextContent(/Draw an outline/);
    draw([[[400000, 4083005], [400030, 4083005], [400030, 4083025], [400000, 4083005]]]);
    fireEvent.click(button('Save crop'));
    expect(screen.getByRole('alert')).toHaveTextContent(/beside the raster/);
    fireEvent.click(button('Clear'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(cropSource().getFeatures()).toHaveLength(0);
    expect(d.saveClip).not.toHaveBeenCalled();
  });

  it('follows the record while the file is cut again, and shows the map when it is ready', async () => {
    const d = cropDeps();
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Crop'));
    draw(OUTLINE);
    // Saving puts the record back in the queue (the database does that).
    d.saveClip.mockImplementation(async () => { server.row = { ...ready(ORTHO), status_text_value: 'uploaded', updated_at: 't1' }; });
    await act(async () => { fireEvent.click(button('Save crop')); });
    expect(await screen.findByText(/waiting to be converted/)).toBeInTheDocument();
    expect(screen.queryByTestId('raster-map')).toBeNull();
    expect(currentRasterRow(UUID).status_text_value).toBe('uploaded');   // the upload control sees it too
  });

  it('keeps the outline and says so when saving fails', async () => {
    const d = cropDeps();
    d.saveClip.mockRejectedValue(new Error('permission denied for view edit_raster'));
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Crop'));
    draw(OUTLINE);
    await act(async () => { fireEvent.click(button('Save crop')); });
    expect(screen.getByRole('alert')).toHaveTextContent('The crop could not be saved. permission denied for view edit_raster');
    expect(cropSource().getFeatures()).toHaveLength(1);
    expect(button('Save crop')).toBeEnabled();
  });

  it('prefers the database\'s own reason for refusing an outline', async () => {
    const d = cropDeps();
    d.saveClip.mockRejectedValue(Object.assign(new Error('Request failed with status code 400'),
      { response: { data: { message: 'violates check constraint "raster_clip_valid_check"' } } }));
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Crop'));
    draw(OUTLINE);
    await act(async () => { fireEvent.click(button('Save crop')); });
    expect(screen.getByRole('alert')).toHaveTextContent('The crop could not be saved. violates check constraint "raster_clip_valid_check"');
  });

  it('a cropped raster offers to change the outline, starting from the stored one, or to remove it', async () => {
    const d = cropDeps(STORED);
    await showEditable(ready(ORTHO, { file_metadata: { ...ORTHO, clipped: true } }), d);
    expect(screen.queryByRole('button', { name: 'Crop' })).toBeNull();
    fireEvent.click(button('Change crop'));
    expect(cropSource().getFeatures().map((f) => f.getGeometry().getCoordinates())).toEqual([OUTLINE]);
    fireEvent.click(button('Cancel'));
    await act(async () => { fireEvent.click(button('Remove crop')); });
    expect(d.saveClip).toHaveBeenCalledWith(UUID, null);
  });

  it('lets a new outline reach beyond a crop already in place', async () => {
    const d = cropDeps(STORED);
    await showEditable(ready(ORTHO), d);
    fireEvent.click(button('Change crop'));
    fireEvent.click(button('Clear'));
    draw([[[400000, 4083005], [400030, 4083005], [400030, 4083025], [400000, 4083005]]]);
    await act(async () => { fireEvent.click(button('Save crop')); });
    expect(d.saveClip).toHaveBeenCalledTimes(1);
  });

  it('a crop that left nothing to show can be removed from the message, with no map to draw on', async () => {
    const d = cropDeps(STORED);
    await showEditable({ uuid: UUID, status_text_value: 'failed', processing_error: 'The crop outline does not cover any part of the raster.' }, d);
    expect(screen.getByText(/does not cover any part/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(button('Remove crop')); });
    expect(d.saveClip).toHaveBeenCalledWith(UUID, null);
  });

  it('offers no removal on a failed raster that has no crop', async () => {
    await showEditable({ uuid: UUID, status_text_value: 'failed', processing_error: 'The file has no raster bands.' }, cropDeps(null));
    expect(screen.queryByRole('button', { name: 'Remove crop' })).toBeNull();
  });

  it('reads the outline again when the record changes', async () => {
    const d = cropDeps();
    await showEditable(ready(ORTHO, { updated_at: 't0' }), d);
    expect(d.fetchClip).toHaveBeenCalledTimes(1);
    await act(async () => { publishRasterRow(ready(ORTHO, { updated_at: 't1' })); });
    expect(d.fetchClip).toHaveBeenCalledTimes(2);
  });
});
