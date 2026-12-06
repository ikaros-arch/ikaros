/**
 * #111: "Heights from DEM" in the geometry editor — a vertex tapped on the
 * map takes its height from the DEM switched on in the raster panel. The
 * editor and its OpenLayers map are real; the network and the DEM tiles are
 * replaced, and the map tap is delivered to the editor's own click handler.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Map as OlMap } from 'ol';
import Observable from 'ol/Observable';

vi.mock('@/stores/store', () => {
  const state = {
    terms: { geometry_source: [{ label: 'Drawn on map', value: 'u-drawn', text_value: 'drawn' }] },
    env: { domainName: 'host' }, editMode: false, activeActor: null,
  };
  const useStore = (selector) => (selector ? selector(state) : state);
  useStore.getState = () => state;
  useStore.subscribe = () => () => {};
  return { useStore };
});
vi.mock('services/query', () => ({ makeRequest: vi.fn(async () => []), LIVE_ONLY_HEADER: 'X-Live-Only' }));

const DEM = {
  uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', title: 'Kav3 DEM', raster_type_text: 'DEM', level: 'context', at: null,
  geom: { type: 'Polygon', coordinates: [[[375800, 4083240], [375840, 4083240], [375840, 4083280], [375800, 4083280], [375800, 4083240]]] },
  file_metadata: { band_count: 1, max_zoom: 23, value_min: 10, value_max: 15 },
};
vi.mock('services/rasterLayers', () => ({ fetchMapRasters: vi.fn(async () => [DEM]) }));
vi.mock('services/rasterUpload', () => ({ freshToken: vi.fn(async () => 'tok'), rasterBaseUrl: () => 'https://host/rasters' }));
// Every DEM tile is flat at 12.345 m.
vi.mock('components/sheets/excavation/map/demHeights', () => ({
  makeDemHeightLoader: () => async () => Float32Array.from({ length: 65 * 65 }, () => 12.345),
}));

import GeoEditMode from '../../src/components/sheets/excavation/map/GeoEditMode';

const CTX = { uuid: '0507fe8c-d528-4a06-a3d7-6fc101c7a3c8', identifier: 'TT6-12' };

// Catch the editor's map-tap handler as it registers it. OpenLayers copies
// `onInternal` to `this.on` in the constructor, so that is what is wrapped;
// both patched methods are put back after each test.
let tap;
const original = {};
beforeEach(() => {
  tap = null;
  original.onInternal = Observable.prototype.onInternal;
  original.forEach = OlMap.prototype.forEachFeatureAtPixel;
  Observable.prototype.onInternal = function (type, listener) {
    if (type === 'singleclick' && this instanceof OlMap) tap = listener;
    return original.onInternal.call(this, type, listener);
  };
  OlMap.prototype.forEachFeatureAtPixel = () => undefined;
});
afterEach(() => {
  Observable.prototype.onInternal = original.onInternal;
  OlMap.prototype.forEachFeatureAtPixel = original.forEach;
});

const openEditor = async () => {
  render(<GeoEditMode open onClose={() => {}} currData={CTX} mode="add" />);
  await waitFor(() => expect(tap).toBeTypeOf('function'), { timeout: 2000 });
  await act(async () => {});
};

const switchOnDem = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Raster backgrounds' }));
  const sw = await screen.findByRole('switch', { name: /Kav3 DEM/ });
  if (!sw.checked) fireEvent.click(sw);
  await act(async () => {});
  fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
};

const tapAt = async (x, y) => {
  await act(async () => { tap({ coordinate: [x, y], pixel: [0, 0] }); });
  await act(async () => {});
};

const showVertexList = () => fireEvent.click(screen.getByRole('button', { name: 'Vertex list' }));

describe('Heights from DEM (GeoEditMode)', () => {
  it('gives a tapped vertex its height from the DEM switched on', async () => {
    await openEditor();
    await switchOnDem();
    fireEvent.click(screen.getByRole('switch', { name: 'Heights from DEM' }));
    await tapAt(375820, 4083260);
    showVertexList();
    await waitFor(() => expect(screen.getByLabelText('Vertex 1 elevation').value).toBe('12.345'));
  });

  it('leaves a tapped vertex without a height when the switch is off', async () => {
    await openEditor();
    await switchOnDem();
    await tapAt(375820, 4083260);
    showVertexList();
    expect(screen.getByLabelText('Vertex 1 elevation').value).toBe('');
  });

  it('drops the "switch on a DEM" hint once a DEM is switched on', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('switch', { name: 'Heights from DEM' }));
    expect(screen.getByText(/Switch on a DEM in the raster panel/)).toBeInTheDocument();
    await switchOnDem();
    await waitFor(() => expect(screen.queryByText(/Switch on a DEM in the raster panel/)).toBeNull());
  });
});
