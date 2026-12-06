/**
 * #83: the 3D map's site rasters, wired. The same selection as the 2D maps
 * (useRasterSelection, real here): which rasters it asks for, the panel with
 * its switches and date slider, a DEM as the ground for the slider's date,
 * the rasters switched on draped over it, and the Area page's 3D map.
 * Cesium is a stand-in viewer; the builders in cesiumRasters.js are spies
 * around stand-ins, except the layer sync, which is real.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';

const viewers = [];
vi.mock('cesium', () => {
  class Viewer {
    constructor() {
      const layers = [];
      this.terrainProvider = { kind: 'ellipsoid' };
      this.imageryLayers = {
        list: layers,
        removeAll: () => { layers.length = 0; },
        addImageryProvider: (provider, index) => {
          const layer = { provider };
          if (index === undefined) layers.push(layer); else layers.splice(index, 0, layer);
          return layer;
        },
        add: (layer) => { layers.push(layer); },
        remove: (layer) => { const i = layers.indexOf(layer); if (i >= 0) layers.splice(i, 1); },
        raiseToTop: (layer) => { layers.splice(layers.indexOf(layer), 1); layers.push(layer); },
      };
      this.scene = { requestRender: vi.fn(), globe: { clippingPolygons: undefined }, primitives: { add: vi.fn() } };
      this.entities = { add: vi.fn(), values: [], removeById: vi.fn(), remove: vi.fn() };
      this.camera = { flyToBoundingSphere: vi.fn() };
      this.flyTo = vi.fn();
      viewers.push(this);
    }

    isDestroyed() { return false; }

    destroy() {}
  }
  const stub = class { constructor(options) { this.options = options; } };
  const tilesets = [];
  const Cesium = {
    Viewer,
    Ion: {},
    tilesets,
    Cesium3DTileset: {
      fromIonAssetId: async () => {
        const tileset = { show: true, clippingPolygons: undefined, isDestroyed: () => false };
        tilesets.push(tileset);
        return tileset;
      },
    },
    Cartesian3: Object.assign(class {}, { fromDegrees: () => ({}), subtract: () => ({}) }),
    Matrix4: { fromTranslation: () => ({}) },
    BoundingSphere: class { constructor(centre, radius) { this.radius = radius; } },
    HeadingPitchRange: class {},
    Math: { toRadians: (d) => d },
    UrlTemplateImageryProvider: stub,
    EllipsoidTerrainProvider: class { constructor() { this.kind = 'ellipsoid'; } },
  };
  return { ...Cesium, default: Cesium };
});
vi.mock('cesium/Build/Cesium/Widgets/widgets.css', () => ({}));
vi.mock('../../src/components/sheets/excavation/map/cesiumRasters', async (original) => ({
  ...(await original()),
  createSiteTerrain: vi.fn((Cesium, dems) => ({ kind: 'site', dem: dems.map((d) => d.row.uuid).join(',') })),
  createOrthoLayer: vi.fn((Cesium, row) => ({ ortho: row.uuid })),
  createClipping: vi.fn(() => ({ kind: 'clipping' })),
}));
vi.mock('services/rasterLayers', () => ({ fetchMapRasters: vi.fn(async () => []) }));
vi.mock('services/rasterUpload', () => ({ freshToken: vi.fn(async () => 't'), rasterBaseUrl: () => 'https://host/rasters' }));
vi.mock('services/query', () => ({ makeRequest: vi.fn(async () => []), LIVE_ONLY_HEADER: 'X-Live-Only' }));
vi.mock('services/keycloak', () => ({ default: { updateToken: vi.fn(), token: 't' } }));
vi.mock('hooks/useGpsStream', () => ({ useGpsStream: () => ({ fixes: {}, status: 'idle', connect: vi.fn(), disconnect: vi.fn() }) }));
vi.mock('@/contexts/EditModeContext', () => ({ useEditMode: () => false }));
vi.mock('@/stores/store', () => {
  const state = { terms: {}, env: { domainName: 'host' }, selRow: null };
  const useStore = (selector) => (selector ? selector(state) : state);
  useStore.getState = () => state;
  return { useStore };
});
vi.mock('../../src/components/sheets/excavation/map/GpsInfoBar', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../src/components/sheets/excavation/map/GeoCaptureMode', () => ({ default: () => null }));
vi.mock('../../src/components/sheets/excavation/map/CapturedPointsList', () => ({ default: () => null }));
vi.mock('../../src/components/sheets/excavation/map/DataLayersPanel', () => ({ default: () => null }));

import { tilesets } from 'cesium';
import { fetchMapRasters } from 'services/rasterLayers';
import { makeRequest } from 'services/query';
import { createClipping, createOrthoLayer, createSiteTerrain } from '../../src/components/sheets/excavation/map/cesiumRasters';
import CesiumMap from '../../src/components/sheets/excavation/map/CesiumMap';

const CONTEXT = 'becc8819-e992-498e-b588-f04af4d86cae';
const AREA = 'faf8d164-f555-42b1-9093-63ddda21893b';
const day = (m, d) => new Date(2026, m - 1, d, 12).getTime();
const square = (x) => ({ type: 'MultiPolygon', coordinates: [[[[x, 4083000], [x + 40, 4083000], [x + 40, 4083030], [x, 4083000]]]] });
const raster = (uuid, title, level, at, bands, x) => ({
  uuid, title, level, at, geom: square(x), file_metadata: { band_count: bands, value_min: 1, value_max: 30, min_zoom: 18, max_zoom: 22 },
});
const DEM = raster('dem-1', 'Kavos DEM', 'area', null, 1, 375800);
const ORTHO = raster('ortho-1', 'Context ortho', 'context', null, 4, 375810);

const show = async (rows, currData = { uuid: CONTEXT, excavation_period: '[2026-05-05,2026-05-21)' }, props = {}) => {
  fetchMapRasters.mockResolvedValue(rows);
  render(<CesiumMap currData={currData} {...props} />);
  await waitFor(() => expect(viewers.length).toBeGreaterThan(0));
  await act(async () => {});
  await act(async () => {});
  return viewers.at(-1);
};
const openLayers = () => fireEvent.click(screen.getByTitle('Toggle layers and background map'));
const stack = (viewer) => viewer.imageryLayers.list.map((l) => l.ortho ?? 'background');
const groundSwitch = () => screen.getByRole('switch', { name: /From Kavos DEM/ });

beforeEach(() => {
  viewers.length = 0;
  tilesets.length = 0;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('CesiumMap: site rasters', () => {
  it('asks for the rasters of its context, as of the context\'s dates', async () => {
    await show([]);
    expect(fetchMapRasters).toHaveBeenCalledWith({ context: CONTEXT, period: '[2026-05-05,2026-05-21)' });
  });

  it('asks for every raster on the whole-project map', async () => {
    await show([], { uuid: CONTEXT }, { globalMode: true });
    expect(fetchMapRasters).toHaveBeenCalledWith({ all: true });
  });

  it('makes the ground from the DEM, and drapes what the 2D map starts with above the background map', async () => {
    const viewer = await show([DEM, ORTHO]);
    expect(createSiteTerrain).toHaveBeenCalledWith(
      expect.anything(), [{ row: DEM, extent: expect.any(Array) }], expect.objectContaining({ baseUrl: 'https://host/rasters' }));
    expect(viewer.terrainProvider).toEqual({ kind: 'site', dem: 'dem-1' });
    const { extent } = createSiteTerrain.mock.calls[0][1][0];
    expect(extent[0]).toBeGreaterThan(25.6);
    expect(extent[1]).toBeGreaterThan(36.8);
    // The context's orthophoto is on to begin with; the DEM is the ground, not drawn as colours.
    expect(stack(viewer)).toEqual(['background', 'ortho-1']);
  });

  it('lists the rasters in the same panel as the 2D map, and its switches add and remove layers', async () => {
    const viewer = await show([ORTHO, DEM]);   // listed photo first: the stacking must not follow the list
    openLayers();
    expect(screen.getByText('This context')).toBeInTheDocument();
    expect(screen.getByText('Area')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: /^Context ortho/ }));
    expect(stack(viewer)).toEqual(['background']);
    // A DEM switched on is draped as colour relief, as on the 2D map, and goes under the orthophoto.
    fireEvent.click(screen.getByRole('switch', { name: /^Kavos DEM/ }));
    fireEvent.click(screen.getByRole('switch', { name: /^Context ortho/ }));
    expect(stack(viewer)).toEqual(['background', 'dem-1', 'ortho-1']);
  });

  it('one opacity slider for all the rasters', async () => {
    const viewer = await show([DEM, ORTHO]);
    openLayers();
    fireEvent.change(screen.getByRole('slider', { name: 'Raster opacity' }), { target: { value: '0.4' } });
    expect(viewer.imageryLayers.list.find((l) => l.ortho).alpha).toBeCloseTo(0.4);
  });

  it('the date slider chooses the ground and the rasters again', async () => {
    const rows = [
      raster('dem-june', 'Kavos DEM June', 'area', day(6, 8), 1, 375800),
      raster('dem-april', 'Kavos DEM April', 'area', day(4, 20), 1, 375800),
      raster('ortho-june', 'Site June', 'area', day(6, 8), 4, 375800),
      raster('ortho-april', 'Site April', 'area', day(4, 20), 4, 375800),
    ];
    const viewer = await show(rows, { uuid: AREA }, { area: true });
    expect(viewer.terrainProvider.dem).toBe('dem-june');
    expect(stack(viewer)).toEqual(['background', 'ortho-june']);
    openLayers();
    fireEvent.change(screen.getByRole('slider', { name: /^As of/ }), { target: { value: '0' } });
    expect(viewer.terrainProvider.dem).toBe('dem-april');
    expect(stack(viewer)).toEqual(['background', 'ortho-april']);
  });

  it('cuts the Google tileset away where the DEM is, and never the globe outside it (Cesium 1.146 stops rendering)', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', 'test-token');
    const viewer = await show([DEM, ORTHO]);
    await waitFor(() => expect(tilesets).toHaveLength(1));
    await act(async () => {});
    expect(tilesets[0].clippingPolygons).toEqual({ kind: 'clipping' });
    expect(viewer.scene.globe.clippingPolygons).toBeUndefined();
    openLayers();
    fireEvent.click(groundSwitch());
    expect(tilesets[0].clippingPolygons).toBeUndefined();     // the whole Google surface is back
  });

  it('switches the ground off and on', async () => {
    const viewer = await show([DEM, ORTHO]);
    openLayers();
    fireEvent.click(groundSwitch());
    expect(viewer.terrainProvider.kind).toBe('ellipsoid');
    expect(stack(viewer)).toEqual(['background', 'ortho-1']);   // the rasters stay
    fireEvent.click(groundSwitch());
    expect(viewer.terrainProvider.kind).toBe('site');
  });

  it('puts the ground back to normal and says why when the server refuses the terrain tiles', async () => {
    const viewer = await show([DEM, ORTHO]);
    const { onError } = createSiteTerrain.mock.calls[0][2];
    act(() => onError(404));                      // a tile with no data: nothing happens
    act(() => onError(500));                      // one tile TiTiler could not make: the rest may be fine
    expect(viewer.terrainProvider.kind).toBe('site');
    act(() => onError(400));
    expect(viewer.terrainProvider.kind).toBe('ellipsoid');
    expect(screen.getByText(/refused the drawing settings\. The ground from the DEM is switched off\./)).toBeInTheDocument();
    openLayers();
    fireEvent.click(groundSwitch());
    expect(viewer.terrainProvider.kind).toBe('site');
  });

  it('keeps the rasters when the background map is changed', async () => {
    const viewer = await show([DEM, ORTHO]);
    openLayers();
    fireEvent.click(screen.getByRole('button', { name: 'Satellite' }));
    expect(stack(viewer)).toEqual(['background', 'ortho-1']);
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(stack(viewer)).toEqual(['ortho-1']);
  });

  it('flies to a raster from its zoom button', async () => {
    const viewer = await show([DEM, ORTHO]);
    openLayers();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom to Context ortho' }));
    expect(viewer.camera.flyToBoundingSphere).toHaveBeenCalledWith(expect.objectContaining({ radius: expect.any(Number) }), expect.anything());
  });

  it('shows no ground switch and no raster list, and changes nothing, where there are no rasters', async () => {
    const viewer = await show([]);
    openLayers();
    expect(screen.queryByText('GROUND')).toBeNull();
    expect(screen.queryByText('RASTERS')).toBeNull();
    expect(viewer.terrainProvider.kind).toBe('ellipsoid');
    expect(createOrthoLayer).not.toHaveBeenCalled();
  });

  it('says so when the rasters cannot be loaded', async () => {
    fetchMapRasters.mockRejectedValue(new Error('offline'));
    render(<CesiumMap currData={{ uuid: CONTEXT }} />);
    expect(await screen.findByText('The rasters for this map could not be loaded.')).toBeInTheDocument();
  });
});

describe('CesiumMap on the Area page', () => {
  it('asks for the area\'s own rasters and draws its trenches', async () => {
    await show([], { uuid: AREA }, { area: true });
    expect(fetchMapRasters).toHaveBeenCalledWith({ area: AREA });
    await waitFor(() => expect(makeRequest).toHaveBeenCalledWith(
      'get', `list_trenches?area=eq.${AREA}&select=uuid,identifier,geom_4326`, {}, {}));
    expect(makeRequest.mock.calls.some((call) => String(call[1]).startsWith('geom_contexts'))).toBe(false);
  });

  it('starts with the area\'s latest orthophoto over its DEM', async () => {
    const viewer = await show([raster('d', 'Area DEM', 'area', null, 1, 375800), raster('o', 'Area ortho', 'area', null, 4, 375800)], { uuid: AREA }, { area: true });
    expect(viewer.terrainProvider.dem).toBe('d');
    expect(stack(viewer)).toEqual(['background', 'o']);
  });
});

describe('CesiumMap on the Trench page', () => {
  const TRENCH = '0b75c1b5-e397-4567-b128-fd21da44c425';

  it('asks for the trench\'s rasters and its area\'s, and draws its outline, contexts and ASUs', async () => {
    await show([], { uuid: TRENCH, area: AREA }, { trench: true });
    expect(fetchMapRasters).toHaveBeenCalledWith({ trench: TRENCH, area: AREA });
    await waitFor(() => expect(makeRequest).toHaveBeenCalledWith(
      'get', expect.stringMatching(`^geom_contexts\\?trench_uuid=eq\\.${TRENCH}&`), {}, {}));
    expect(makeRequest).toHaveBeenCalledWith('get', `list_trenches?uuid=eq.${TRENCH}&select=uuid,identifier,geom_4326`, {}, {});
    expect(makeRequest.mock.calls.some((call) => String(call[1]).includes('context_uuid='))).toBe(false);
  });

  it('starts with the newest trench and area orthophotos over the DEM, with the date slider', async () => {
    const rows = [
      raster('d', 'Area DEM', 'area', day(6, 8), 1, 375800),
      raster('area-ortho', 'Area ortho', 'area', day(6, 8), 4, 375800),
      raster('trench-ortho', 'Trench ortho', 'trench', day(6, 10), 4, 375800),
      raster('ctx-may', 'Context May', 'context', day(5, 7), 4, 375810),
    ];
    const viewer = await show(rows, { uuid: TRENCH, area: AREA }, { trench: true });
    expect(viewer.terrainProvider.dem).toBe('d');
    expect(stack(viewer)).toEqual(['background', 'area-ortho', 'trench-ortho']);
    openLayers();
    // Contexts are a mosaic on a trench map, as in 2D: switched on, every context orthophoto up to the date.
    fireEvent.click(screen.getByRole('switch', { name: 'Group: Contexts' }));
    expect(stack(viewer)).toEqual(['background', 'area-ortho', 'trench-ortho', 'ctx-may']);
    fireEvent.change(screen.getByRole('slider', { name: /^As of/ }), { target: { value: '0' } });   // 05-07
    expect(stack(viewer)).toEqual(['background', 'ctx-may']);
  });
});

describe('CesiumMap on the /Map page', () => {
  const KAVOS = 'faf8d164-f555-42b1-9093-63ddda21893b';
  const DHASK = '851af341-0f19-45eb-8fb8-b6e47cc70351';
  const inArea = (row, area) => ({ ...row, area });

  it('makes ground in every area with a DEM, and starts with each area\'s newest orthophoto', async () => {
    const rows = [
      inArea(raster('kavos-dem', 'Kavos DEM', 'area', day(6, 4), 1, 375800), KAVOS),
      inArea(raster('dhask-dem', 'Dhaskalio DEM', 'area', day(6, 5), 1, 375900), DHASK),
      inArea(raster('kavos-ortho', 'Kavos ortho', 'area', day(6, 4), 4, 375800), KAVOS),
      inArea(raster('dhask-ortho', 'Dhaskalio ortho', 'area', day(6, 5), 4, 375900), DHASK),
      inArea(raster('ctx', 'Context ortho', 'context', day(5, 7), 4, 375810), KAVOS),
    ];
    const viewer = await show(rows, { uuid: null }, { globalMode: true });
    expect(viewer.terrainProvider.dem.split(',').sort()).toEqual(['dhask-dem', 'kavos-dem']);
    expect(stack(viewer).slice(1).sort()).toEqual(['dhask-ortho', 'kavos-ortho']);
    openLayers();
    expect(screen.getByRole('switch', { name: /From 2 DEMs/ })).toBeChecked();
    expect(screen.getByText('Areas')).toBeInTheDocument();
  });

  it('cuts the Google tileset away over every area\'s DEM', async () => {
    vi.stubEnv('VITE_CESIUM_ION_TOKEN', 'test-token');
    const rows = [
      inArea(raster('kavos-dem', 'Kavos DEM', 'area', day(6, 4), 1, 375800), KAVOS),
      inArea(raster('dhask-dem', 'Dhaskalio DEM', 'area', day(6, 5), 1, 376900), DHASK),
    ];
    await show(rows, { uuid: null }, { globalMode: true });
    await waitFor(() => expect(tilesets).toHaveLength(1));
    await act(async () => {});
    const polygons = createClipping.mock.calls.at(-1)[2];
    expect(polygons).toHaveLength(2);
    expect(polygons[0][0][0][0]).not.toBeCloseTo(polygons[1][0][0][0], 3);
  });
});

