import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const STACKS = [
  { uuid: 's2', name: 'Stack 2', kind: 'stack', wall: 'N', wall_order: 2 },
  { uuid: 's1', name: 'Stack 1', kind: 'stack', wall: 'N', wall_order: 1 },
  { uuid: 'e1', name: 'Stack E', kind: 'stack', wall: 'E', wall_order: 1 },
];
const CRATES = [
  { uuid: 'c1', identifier: '0001', location: 's1', level: 1 },
  { uuid: 'c2', identifier: '0002', location: 's1', level: 2 },
  { uuid: 'c3', identifier: '0003', location: 's2', level: 1 },
];

vi.mock('services/query', () => ({
  makeRequest: vi.fn(async (method, table) => (table.startsWith('list_locations') ? STACKS : CRATES)),
}));

import RoomWalls from '../../../src/components/sheets/excavation/apothiki/RoomWalls';

const renderWalls = (props) => render(
  <MemoryRouter><RoomWalls roomUuid="room" {...props} /></MemoryRouter>,
);

describe('RoomWalls', () => {
  it('draws each stack bottom-up: level 1 below level 2', async () => {
    renderWalls({});
    const top = await screen.findByText('0002');
    const bottom = screen.getByText('0001');
    // Later in document order = lower on screen in a top-down column.
    expect(top.compareDocumentPosition(bottom) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows only the asked-for wall', async () => {
    renderWalls({ onlyWall: 'E' });
    expect(await screen.findByText('Stack E')).toBeInTheDocument();
    expect(screen.queryByText('Stack 1')).toBeNull();
  });

  it('orders stacks along the wall by their order', async () => {
    renderWalls({ onlyWall: 'N' });
    const first = await screen.findByText('Stack 1');
    const second = screen.getByText('Stack 2');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lights up the crate being looked for, and only that one', async () => {
    renderWalls({ highlightCrate: 'c2' });
    const lit = await screen.findByText('0002');
    const other = screen.getByText('0001');
    expect(getComputedStyle(lit).backgroundColor).not.toBe(getComputedStyle(other).backgroundColor);
  });
});
