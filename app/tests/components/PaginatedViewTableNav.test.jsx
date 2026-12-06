/**
 * Clicking a row in a table embedded in another record's page must land on
 * that row's own record (#60): a bag list on /Trench/<id> went to
 * /Trench/Pottery/<bag> and 404'd, because the row click navigated relative
 * to the current route.
 *
 * DataGrid is stubbed: its virtualisation renders no rows without layout,
 * and what matters here is PaginatedViewTable's onRowSelectionModelChange
 * handler and how the router resolves the path it builds.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const TRENCH = '11111111-1111-4111-8111-111111111111';
const BAG = 'fd804e77-6fd1-4e92-8e62-1534652422fe';

const store = vi.hoisted(() => ({ state: {} }));
vi.mock('@/stores/store', () => {
  const useStore = (select) => select(store.state);
  useStore.getState = () => store.state;
  return { useStore };
});

let rows = [];
vi.mock('services/query', () => ({
  makeRequest: vi.fn(async () => rows),
  makeRequestRaw: vi.fn(async () => ({
    data: rows,
    headers: { 'content-range': `0-${rows.length - 1}/${rows.length}` },
  })),
}));

vi.mock('@mui/x-data-grid', async (importOriginal) => {
  const actual = await importOriginal();
  const DataGrid = ({ rows: gridRows, getRowId, onRowSelectionModelChange }) => (
    <div>
      {gridRows.map((row) => (
        <button
          key={getRowId(row)}
          onClick={() => onRowSelectionModelChange({ type: 'include', ids: new Set([getRowId(row)]) })}
        >
          row {row.identifier}
        </button>
      ))}
    </div>
  );
  return { ...actual, DataGrid, useGridApiRef: () => ({ current: null }) };
});

import { BagList } from '../../src/components/sheets/excavation/bag/BagList';
import { PaginatedViewTable } from '../../src/components/layout/Table';

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;

const renderAt = (initialPath, routePath, element) => render(
  <MemoryRouter initialEntries={[initialPath]}>
    <Routes>
      <Route path={routePath} element={<>{element}<Where /></>} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>
);

beforeEach(() => {
  store.state = {
    tableViewSorts: {}, tableViewFilters: {}, selRow: null,
    setTableViewSort: () => {}, setTableViewFilter: () => {}, setTableViewPage: () => {},
    setSelRow: () => {}, setTableOpen: () => {},
  };
  rows = [{ uuid: BAG, identifier: 7, bag_category_text: 'Pottery' }];
});

describe('row click navigation', () => {
  it('opens a bag from the bag list on a trench page at /Bag/<category>/<uuid>', async () => {
    renderAt(`/Trench/${TRENCH}`, '/Trench/:id', <BagList currData={{ uuid: TRENCH }} parent="trench" />);
    fireEvent.click(await screen.findByText('row 7'));
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe(`/Bag/Pottery/${BAG}`));
  });

  it('keeps the relative path for a drawer on its own list page', async () => {
    renderAt('/Bag', '/Bag', (
      <PaginatedViewTable columns={[]} listTable="list_bags" subCol="bag_category_text" />
    ));
    fireEvent.click(await screen.findByText('row 7'));
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe(`/Bag/Pottery/${BAG}`));
  });
});
