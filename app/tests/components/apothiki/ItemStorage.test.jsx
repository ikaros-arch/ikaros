/**
 * The Apothiki tab on bag and find records (#55): it reads the item's current
 * check-in and history, and words them through storageStatus.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const BAG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CRATE = '11111111-1111-4111-8111-111111111111';
const STACK = '33333333-3333-4333-8333-333333333333';
const ROOM = '44444444-4444-4444-8444-444444444444';

let items = [];
let checkins = [];
let stacks = [];
let crates = [];
// The store, reduced to what the sheet reads. The real one persists to
// IndexedDB, which happy-dom lacks, as soon as anything writes to it.
const store = vi.hoisted(() => ({ state: {} }));
const emptyStore = () => ({
  trenches: [], areas: [], ASUs: [], terms: {}, actors: [],
  env: { niimprintUrl: '' }, printerSettings: null,
  setSnackbarOpen: () => {}, setSnackbarData: () => {},
});
vi.mock('@/stores/store', () => {
  const useStore = (select) => select(store.state);
  useStore.getState = () => store.state;
  return { useStore };
});

vi.mock('services/query', () => ({
  makeRequest: vi.fn(async (method, table) => {
    if (table.startsWith('list_apothiki_items')) return items;
    if (table.startsWith('list_locations')) return stacks;
    if (table.startsWith('list_crates')) return crates;
    return checkins;
  }),
}));

import { makeRequest } from 'services/query';
import ItemStorage from '../../../src/components/sheets/excavation/apothiki/ItemStorage';

const show = () => render(<MemoryRouter><ItemStorage currData={{ uuid: BAG }} kind="bag" /></MemoryRouter>);

const presentRow = {
  uuid: BAG, kind: 'bag', checkin_status: 'present',
  crate: CRATE, crate_identifier: '0007', crate_title: 'Obsidian A',
  location: STACK, location_path: 'Room 1 › Stack 2', room: ROOM,
  checked_at: '2026-11-07T15:00:00Z', checked_by_text: 'A. Person',
};

beforeEach(() => {
  store.state = emptyStore();
  items = [];
  checkins = [];
  stacks = [];
  crates = [];
  makeRequest.mockClear();
});

describe('ItemStorage', () => {
  it('asks only for this item', async () => {
    show();
    await screen.findByText('Not checked in yet.');
    const tables = makeRequest.mock.calls.map((c) => c[1]);
    expect(tables).toContain(`list_apothiki_items?uuid=eq.${BAG}`);
    expect(tables).toContain(`list_checkins?item=eq.${BAG}&order=checked_at.desc`);
  });

  it('names the crate and location of a present item, with who checked it', async () => {
    items = [presentRow];
    checkins = [{ uuid: 'k1', status: 'present', crate: CRATE, crate_identifier: '0007', checked_at: presentRow.checked_at }];
    show();
    expect(await screen.findByText('Crate 0007 — Obsidian A')).toBeInTheDocument();
    expect(screen.getByText('Room 1 › Stack 2')).toBeInTheDocument();
    expect(screen.getByText(/by A\. Person/)).toBeInTheDocument();
    expect(screen.getByText('Check-in history (1)')).toBeInTheDocument();
  });

  it('gives the reason and the last crate of an absent item', async () => {
    items = [{
      ...presentRow, checkin_status: 'absent', crate: null, crate_identifier: null, crate_title: null,
      location: null, location_path: null, checkin_reason_text: 'With specialist',
      checked_at: '2026-11-08T09:00:00Z',
    }];
    checkins = [
      { uuid: 'k2', status: 'absent', crate: null, checked_at: '2026-11-08T09:00:00Z' },
      { uuid: 'k1', status: 'present', crate: CRATE, crate_identifier: '0007', crate_title: 'Obsidian A', checked_at: '2026-11-07T15:00:00Z' },
    ];
    show();
    expect(await screen.findByText('Absent: With specialist')).toBeInTheDocument();
    expect(screen.getByText('Crate 0007 — Obsidian A')).toBeInTheDocument();
    expect(screen.queryByText('Room 1 › Stack 2')).toBeNull();
  });

  it('offers a new label, but will not print one with fields it cannot fill', async () => {
    show();
    await screen.findByText('Not checked in yet.');
    const button = screen.getByRole('button', { name: /print new label/i });
    expect(button).toBeDisabled();
    expect(screen.getByText(/the label is missing/i)).toBeInTheDocument();
  });

  it('prints a surface find with no context or ASU, but says that row is blank', async () => {
    store.state = {
      ...emptyStore(),
      trenches: [{ uuid: 't1', identifier: 'A', area: 'ar1' }],
      areas: [{ uuid: 'ar1', identifier: 'DK', title: 'Dhaskalio' }],
      terms: { bag_category: [{ value: 'pot', label: 'Pottery' }] },
    };
    render(
      <MemoryRouter>
        <ItemStorage
          kind="bag"
          currData={{ uuid: BAG, trench: 't1', asu: null, identifier: 12, bag_category: 'pot', date_collected: '2026-06-01' }}
        />
      </MemoryRouter>,
    );
    await screen.findByText('Not checked in yet.');
    expect(screen.getByRole('button', { name: /print new label/i })).toBeEnabled();
    expect(screen.getByText(/no context and ASU/)).toBeInTheDocument();
  });

  it("shows the wall the bag's stack stands on, with its crate lit, and no other wall", async () => {
    items = [presentRow];
    stacks = [
      { uuid: STACK, name: 'Stack 2', kind: 'stack', wall: 'N', wall_order: 2 },
      { uuid: 'other', name: 'Stack 9', kind: 'stack', wall: 'E', wall_order: 1 },
    ];
    crates = [
      { uuid: CRATE, identifier: '0007', location: STACK, level: 2 },
      { uuid: 'c-below', identifier: '0006', location: STACK, level: 1 },
      { uuid: 'c-east', identifier: '0010', location: 'other', level: 1 },
    ];
    show();
    expect(await screen.findByText('North wall')).toBeInTheDocument();
    expect(screen.queryByText('East wall')).toBeNull();
    expect(screen.queryByText('Stack 9')).toBeNull();
    const lit = screen.getByText('0007');
    expect(getComputedStyle(lit).backgroundColor).not.toBe(getComputedStyle(screen.getByText('0006')).backgroundColor);
    expect(makeRequest.mock.calls.map((c) => c[1])).toContain(`list_locations?parent=eq.${ROOM}&kind=eq.stack`);
  });

  it('shows no wall for a crate standing loose in the room', async () => {
    items = [{ ...presentRow, location: ROOM, location_path: 'Room 1' }];
    show();
    await screen.findByText('Crate 0007 — Obsidian A');
    expect(screen.queryByText(/wall$/)).toBeNull();
    expect(makeRequest.mock.calls.map((c) => c[1]).some((q) => q.startsWith('list_locations'))).toBe(false);
  });
});
