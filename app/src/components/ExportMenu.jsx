import React, { useState } from 'react';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import CircularProgress from '@mui/material/CircularProgress';
import DownloadIcon from '@mui/icons-material/Download';
import {
  gridFilteredSortedRowIdsSelector,
  gridVisibleColumnDefinitionsSelector,
  useGridApiContext,
} from '@mui/x-data-grid';
import {
  downloadCsv, downloadJson, downloadGeoJson, downloadXlsx, resolveColumns, hasGeometry,
} from 'helpers/export';

// Export control for the DataGrid toolbar. Reads the grid via
// useGridApiContext (so it works in every table variant) and exports the
// current filtered + sorted rows in the currently-visible column order.
//
// For client-side tables the grid holds every row, so we export straight from
// it. Server-paginated tables (PaginatedViewTable) only hold the current page,
// so they pass an async `getAllRows()` that re-fetches the whole filtered/sorted
// result set at export time; we use that when provided.
const ExportMenu = ({ filename = 'ikaros-export', getAllRows }) => {
  const apiRef = useGridApiContext();
  const [anchorEl, setAnchorEl] = useState(null);
  const [geo, setGeo] = useState(false);
  const [busy, setBusy] = useState(false);

  const getGridRows = () =>
    gridFilteredSortedRowIdsSelector(apiRef)
      .map((id) => apiRef.current.getRow(id))
      .filter(Boolean);
  const getCols = () => gridVisibleColumnDefinitionsSelector(apiRef);
  const resolveRows = async () => (getAllRows ? await getAllRows() : getGridRows());

  const openMenu = (e) => {
    setAnchorEl(e.currentTarget);
    // Cheap geometry probe off the loaded page — decides whether to offer
    // GeoJSON. The actual export still pulls the full set via resolveRows().
    try { setGeo(hasGeometry(getGridRows())); } catch { setGeo(false); }
  };
  const closeMenu = () => setAnchorEl(null);

  const run = async (fn) => {
    // Close the menu right away and show the spinner on the toolbar button, so
    // it's clear the (possibly slow, fetch-all) export is in progress.
    closeMenu();
    setBusy(true);
    try {
      const rows = await resolveRows();
      await fn(rows, resolveColumns(getCols(), rows));
    } catch (err) {
      console.error('Export failed', err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size="small"
        startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />}
        onClick={openMenu}
        disabled={busy}
      >
        {busy ? 'Exporting…' : 'Export'}
      </Button>
      <Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={closeMenu}>
        <MenuItem onClick={() => run((r, c) => downloadCsv(r, c, filename))}>CSV</MenuItem>
        <MenuItem onClick={() => run((r, c) => downloadXlsx(r, c, filename))}>Excel (.xlsx)</MenuItem>
        <MenuItem onClick={() => run((r) => downloadJson(r, filename))}>JSON</MenuItem>
        {geo && <MenuItem onClick={() => run((r) => downloadGeoJson(r, filename))}>GeoJSON</MenuItem>}
      </Menu>
    </>
  );
};

export default ExportMenu;
