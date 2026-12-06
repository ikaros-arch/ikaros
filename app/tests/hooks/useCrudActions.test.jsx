/**
 * useCrudActions answers the page's Save/Revert/Delete buttons through the
 * global `buttonAction` flag, and EVERY mounted instance answers. NewMenu
 * mounts one next to the record sheet's, only to call `new`; with
 * `listen: false` it stays out of the buttons. Before that, each Save sent a
 * second PATCH of the whole loaded row, which on a raster put the status,
 * footprint and metadata from before an upload back over the pipeline's (#69).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ current: null, listeners: new Set() }));
vi.mock('@/stores/store', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (fn) => { state.listeners.add(fn); return () => state.listeners.delete(fn); };
  const useStore = (selector) => selector(useSyncExternalStore(subscribe, () => state.current));
  useStore.getState = () => state.current;
  return { useStore };
});
vi.mock('services/query', () => ({ makeRequest: vi.fn(async () => [{}]) }));

import { makeRequest } from 'services/query';
import useCrudActions from '../../src/hooks/useCrudActions';
import NewMenu from '../../src/components/buttons/NewMenu';

const set = (patch) => {
  state.current = { ...state.current, ...patch };
  state.listeners.forEach((fn) => fn());
};

beforeEach(() => {
  makeRequest.mockClear();
  state.current = {
    buttonAction: { save: false, revert: false, delete: false },
    setButtonAction: (buttonAction) => set({ buttonAction }),
    setSnackbarOpen: () => {},
    setSnackbarData: () => {},
    activeActor: { uuid: 'actor-1' },
    terms: {},
  };
});

const UUID = '63396683-e348-4de5-8be2-0d1710fae184';
const loaded = { uuid: UUID, raster_type: 'dem', status: 'uploading', geom: 'OLD', file_metadata: { old: true } };
const { status, geom, file_metadata, ...withoutPipeline } = loaded;

/** The record sheet: saves the row without the pipeline's columns, as LeftRaster does. */
const Sheet = () => {
  useCrudActions({ setSelectedRowData: () => {}, selectedRowData: withoutPipeline, viewTable: 'edit_raster', editTable: 'edit_raster' });
  return null;
};
/** NewMenu's use of the hook: the whole loaded row, for the sake of `new`. */
const Menu = ({ listen }) => {
  useCrudActions({ setSelectedRowData: () => {}, selectedRowData: loaded, viewTable: 'edit_raster', editTable: 'edit_raster', listen });
  return null;
};

const pressSave = () => act(async () => { set({ buttonAction: { ...state.current.buttonAction, save: true } }); });
const patches = () => makeRequest.mock.calls.filter(([method]) => method === 'PATCH');

describe('useCrudActions', () => {
  it('a Save is answered by the record sheet alone when the menu does not listen', async () => {
    render(<MemoryRouter><Sheet /><Menu listen={false} /></MemoryRouter>);
    await pressSave();
    await waitFor(() => expect(patches()).toHaveLength(1));
    const [, endpoint, body] = patches()[0];
    expect(endpoint).toBe(`edit_raster?uuid=eq.${UUID}`);
    expect(body).not.toHaveProperty('status');
    expect(body).not.toHaveProperty('geom');
    expect(body).not.toHaveProperty('file_metadata');
    expect(body.raster_type).toBe('dem');
  });

  it('listens by default, which is what the record sheets rely on', async () => {
    render(<MemoryRouter><Menu /></MemoryRouter>);
    await pressSave();
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0][2].status).toBe('uploading');
  });

  it('still hands back its actions when it does not listen', async () => {
    let actions;
    const Probe = () => { actions = useCrudActions({ selectedRowData: loaded, editTable: 'edit_raster', listen: false }); return null; };
    render(<MemoryRouter><Probe /></MemoryRouter>);
    expect(actions.new).toBeTypeOf('function');
    expect(patches()).toHaveLength(0);
  });

  it('the New menu on a record page leaves Save to the record sheet', async () => {
    render(
      <MemoryRouter>
        <NewMenu initialData={{}} currData={loaded} setCurrData={() => {}} apiTable="edit_raster" terms={[]} typeCol="media_type" parent="media" />
      </MemoryRouter>,
    );
    await pressSave();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patches()).toHaveLength(0);
  });
});
