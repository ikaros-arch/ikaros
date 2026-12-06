/**
 * #71: the trench, context and photogrammetry maps each ask for the rasters
 * of what they show. The maps themselves are real (OpenLayers and all); only
 * the network is replaced. This is the check that the hook is wired to the
 * right record on each map, and that photo maps are left alone.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/stores/store', () => {
  const state = {
    terms: {}, env: { domainName: 'host' }, editMode: false,
    trenches: [{ uuid: '0507fe8c-d528-4a06-a3d7-6fc101c7a3c8', area: 'faf8d164-f555-42b1-9093-63ddda21893b' }],
  };
  const useStore = (selector) => (selector ? selector(state) : state);
  useStore.getState = () => state;
  useStore.subscribe = () => () => {};
  return { useStore };
});
vi.mock('services/query', () => ({ makeRequest: vi.fn(async () => []), LIVE_ONLY_HEADER: 'X-Live-Only' }));
vi.mock('services/rasterLayers', () => ({ fetchMapRasters: vi.fn(async () => []) }));
vi.mock('services/rasterUpload', () => ({ freshToken: vi.fn(async () => 'tok'), rasterBaseUrl: () => 'https://host/rasters' }));

import { fetchMapRasters } from 'services/rasterLayers';
import TrenchMap from '../../src/components/sheets/excavation/map/TrenchMap';
import MediaMap from '../../src/components/sheets/excavation/map/MediaMap';
import ContextMap from '../../src/components/sheets/excavation/map/ContextMap';
import ProjectAreaMap from '../../src/components/sheets/excavation/map/ProjectAreaMap';
import GeoEditMode from '../../src/components/sheets/excavation/map/GeoEditMode';
import AddGeomMap from '../../src/components/sheets/excavation/map/AddGeomMap';

const UUID = '0507fe8c-d528-4a06-a3d7-6fc101c7a3c8';
const AREA = 'faf8d164-f555-42b1-9093-63ddda21893b';
const show = async (ui) => {
  const view = render(<MemoryRouter>{ui}</MemoryRouter>);
  await act(async () => {});
  return view;
};

beforeEach(() => fetchMapRasters.mockClear());

describe('rasters on the maps', () => {
  it('the trench map asks for its trench\'s rasters', async () => {
    await show(<TrenchMap currData={{ uuid: UUID, identifier: 'TT6', area: AREA }} />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ trench: UUID, area: AREA });
  });

  it('the trench map asks for nothing before a trench is loaded', async () => {
    await show(<TrenchMap currData={true} />);
    expect(fetchMapRasters).not.toHaveBeenCalled();
  });

  it('the photogrammetry map asks for the rasters made from that record', async () => {
    await show(<MediaMap currData={{ uuid: UUID, identifier: 'Kav3_EoS2026' }} parent="photogrammetry" />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ parentMedia: UUID });
  });

  it('a photo\'s map asks for no rasters', async () => {
    await show(<MediaMap currData={{ uuid: UUID, identifier: 'IMG_1' }} parent="field" />);
    expect(fetchMapRasters).not.toHaveBeenCalled();
  });

  it('the context map asks for the rasters of its context', async () => {
    await show(<ContextMap currData={{ uuid: UUID, identifier: 'TT6-12', excavation_period: '[2026-05-05,2026-05-21)' }} />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ context: UUID, period: '[2026-05-05,2026-05-21)' });
  });

  it('the area map asks for the area\'s own rasters', async () => {
    await show(<ProjectAreaMap currData={{ uuid: AREA, title: 'Kavos' }} setCurrData={() => {}} editTable="edit_area" trenchFilter="area" />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ area: AREA });
  });

  it('the project map asks for no rasters', async () => {
    await show(<ProjectAreaMap currData={{ uuid: AREA, title: 'Keros' }} setCurrData={() => {}} editTable="edit_project" />);
    expect(fetchMapRasters).not.toHaveBeenCalled();
  });

  it('the whole-project map asks for every raster', async () => {
    await show(<ContextMap currData={{ uuid: UUID }} globalMode />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ all: true });
  });

  // #111: the geometry editors.
  it('the geometry editor asks for its context\'s rasters once its map exists, and not while closed', async () => {
    const ctx = { uuid: UUID, identifier: 'TT6-12', excavation_period: '[2026-05-05,2026-05-21)' };
    const { rerender } = await show(<GeoEditMode open={false} onClose={() => {}} currData={ctx} />);
    expect(fetchMapRasters).not.toHaveBeenCalled();
    rerender(<MemoryRouter><GeoEditMode open onClose={() => {}} currData={ctx} /></MemoryRouter>);
    await waitFor(() => expect(fetchMapRasters).toHaveBeenCalledWith({ context: UUID, period: '[2026-05-05,2026-05-21)' }));
  });

  it('a new record\'s map asks for its trench\'s and that trench\'s area\'s rasters', async () => {
    await show(<AddGeomMap currData={{ uuid: 'new', trench: UUID }} setCurrData={() => {}} geomType="Point" />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ trench: UUID, area: AREA });
  });

  it('a new ASU\'s map asks for its parent context\'s rasters', async () => {
    const C = '8c7be8f2-249b-485c-8ac0-9b90941f54fb';
    await show(<AddGeomMap currData={{ uuid: 'new', trench: UUID, parent_context: C }} setCurrData={() => {}} />);
    expect(fetchMapRasters).toHaveBeenCalledWith({ context: C });
  });

  it('a new record\'s map asks for nothing before the form names a trench or area', async () => {
    await show(<AddGeomMap currData={{ uuid: 'new' }} setCurrData={() => {}} />);
    expect(fetchMapRasters).not.toHaveBeenCalled();
  });
});
