import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { isMobile } from 'react-device-detect';
import { useEditMode } from '@/contexts/EditModeContext';

import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import CircularProgress from '@mui/material/CircularProgress';
import SearchIcon from '@mui/icons-material/Search';
import {
  DataGrid, 
  GridToolbarContainer,
  GridToolbarColumnsButton,
  GridToolbarFilterButton,
  GridToolbarDensitySelector,
  GridToolbarQuickFilter,
  gridFilteredSortedRowEntriesSelector,
  useGridApiRef
} from '@mui/x-data-grid';
import ExportMenu from '@/components/ExportMenu';
import { v4 as uuidv4 } from 'uuid';
import Button from '@mui/material/Button';
import AddIcon from '@mui/icons-material/Add';
import SaveIcon from '@mui/icons-material/Save';
import DeleteIcon from '@mui/icons-material/Delete';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import { useStore } from '@/stores/store';
import { makeRequest, makeRequestRaw } from 'services/query';
import { hasActiveScope } from 'services/scopeFilter';
import { rowNavPath } from 'helpers/rowNav';
import { buildFilterClauses } from 'helpers/tableQuery';
import { PENDING_FIELD } from '@/offline/provisional';

/**
 * Rows recorded on this device and not yet synced (Phase I.2, WP6) carry
 * `_pending`: shown in italics on a light tint, with a bar at the start, so
 * they stand out in every list without a column of their own.
 */
const PENDING_ROW_PROPS = {
  getRowClassName: (params) => (params.row?.[PENDING_FIELD] ? 'row-pending' : ''),
  sx: {
    '& .row-pending': {
      fontStyle: 'italic',
      backgroundColor: 'rgba(21, 101, 192, 0.06)',
      boxShadow: 'inset 3px 0 0 #1565c0',
    },
  },
};

// Shown when a DataGrid has zero rows. If the global Data scope
// filter is active, surface that as the likely cause so users know
// to adjust it in Settings rather than concluding the DB is empty.
const ScopeAwareNoRowsOverlay = () => {
  const scopeActive = hasActiveScope();
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        p: 2,
        textAlign: 'center',
        color: 'text.secondary',
      }}
    >
      <Box sx={{ fontWeight: 500, mb: scopeActive ? 0.5 : 0 }}>
        No rows
      </Box>
      {scopeActive && (
        <Box sx={{ fontSize: '0.85rem' }}>
          Your Data scope filter is active — adjust it in Settings to see more.
        </Box>
      )}
    </Box>
  );
};

// Custom toolbar component
const CustomToolbar = ({ getAllRows, filename }) => {
  const userRole = useStore(state => state.userRole);
  return (
    <div>
      <GridToolbarContainer>
        <GridToolbarColumnsButton />
        <GridToolbarFilterButton />
        <GridToolbarDensitySelector />
        { !isMobile && (
        <Box sx={{ flexGrow: 1 }} >
          <GridToolbarQuickFilter />
        </Box>
        )}
        {(userRole === 'admin' || userRole === 'read_write') &&
          <ExportMenu getAllRows={getAllRows} filename={filename} />
        }
        { isMobile && (
        <Box sx={{ flexGrow: 1 }} >
          <GridToolbarQuickFilter />
        </Box>
        )}
      </GridToolbarContainer>
    </div>
  );
};

// Stable default filter/sort model references (module scope, not
// recreated every render) for tables that haven't had a filter/sort
// applied yet this session — avoids handing MUI DataGrid a new object
// identity on every render, which would otherwise reset its internal
// filtering/sorting pipeline needlessly.
const DEFAULT_FILTER_MODEL = { items: [], quickFilterExcludeHiddenColumns: true };
const DEFAULT_SORT_MODEL = [];

const SelectTable = ({ columns, listTable, loading, setLoading, idCol, subCol, recordPath }) => {
  const setTableOpen = useStore(state => state.setTableOpen);
  const tableFilterModel = useStore(state => state.tableViewFilters[listTable]) || DEFAULT_FILTER_MODEL;
  const setTableViewFilter = useStore(state => state.setTableViewFilter);
  const tableSortModel = useStore(state => state.tableViewSorts[listTable]) || DEFAULT_SORT_MODEL;
  const setTableViewSort = useStore(state => state.setTableViewSort);
  const setTableViewOrder = useStore(state => state.setTableViewOrder);

  const [rows, setRows] = useState([]);
  const apiRef = useGridApiRef();
  const rowCountRef = useRef();

  let idField = 'uuid';
  //if (idCol) {
  //  idField = idCol;
  //}

  const navigate = useNavigate();
  const { type, id } = useParams();

  useEffect(() => {
    const getData = async () => {
      setLoading(true);
      try {
        const data = await makeRequest('get', listTable, {}, {});
        setRows(data);
      } catch (error) {
        // Handle error
      } finally {
        setLoading(false);
      }
    };
    if(listTable){
      getData();
      // console.log("listTable has changed:", listTable)
    }
  }, [listTable]);

  // Publish the currently filtered/sorted row order for this listTable
  // so useRecordNav can serve Prev/Next instantly (no request) once the
  // drawer has been opened this session.
  useEffect(() => {
    const handleStateChange = (state) => {
      if (state.pagination.rowCount !== rowCountRef.current) {
        rowCountRef.current = state.pagination.rowCount;
        const filteredSortedRowsAndIds = gridFilteredSortedRowEntriesSelector(apiRef);
        setTableViewOrder(listTable, filteredSortedRowsAndIds.map((entry) => entry.model[idField]));
      }
    };

    const unsubscribe = apiRef.current.subscribeEvent('stateChange', handleStateChange);
    return () => unsubscribe();
  }, [apiRef, listTable, setTableViewOrder]);

  const handleRowSelected = async (selectionModel) => {
    console.log("Row change detected")
    let navId;
    const selectedIds = [...selectionModel.ids];
    const selectedRowsData = rows.filter(row =>
      selectionModel.ids.has(row[idField])
    );
    // console.log("Selected rows data:", selectedRowsData);
    if (idCol) {
      // console.log("ID column:", idCol);
      if (selectedRowsData[0][idCol]) {
        navId = selectedRowsData[0][idCol];
      } else {
        console.warn("No ID found for selected row");
        return;
      }
    } else {
      navId = selectedIds[0];
    }
    const navString = rowNavPath({
      id: navId,
      sub: subCol ? selectedRowsData[0]?.[subCol] : undefined,
      type,
      recordPath,
    });
    if (!navString) return;
    navigate(navString);
    setTableOpen(false);
  };

  return (
    <DataGrid
      rows={rows}
      columns={columns}
      apiRef={apiRef}
      showToolbar
      getRowId={(row) => row[idField]}
      {...PENDING_ROW_PROPS}
      onRowSelectionModelChange={handleRowSelected}
      filterModel={tableFilterModel}
      onFilterModelChange={(model) => setTableViewFilter(listTable, model)}
      sortModel={tableSortModel}
      onSortModelChange={(model) => setTableViewSort(listTable, model)}
      slots={{
        toolbar: CustomToolbar,
        noRowsOverlay: ScopeAwareNoRowsOverlay,
      }}
      slotProps={{
        toolbar: { 
          apiRef: apiRef,
        },
      }}
      loading={loading}
      initialState={{
        filter: {
          filterModel: tableFilterModel || {
            items: [],
            quickFilterExcludeHiddenColumns: true,
          },
        },
        sorting: {
          sortModel: tableSortModel || [],
        },
        columns: {
          columnVisibilityModel: {
            // Hide column uuid, the other columns will remain visible
            uuid: false,
          },
        },
      }}
    />
  );
}

const ViewTable = ({ columns, listTable, idCol }) => {
  console.log("Render ViewTable");

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectionModel, setSelectionModel] = useState({ type: 'include', ids: new Set() });
  const apiRef = useGridApiRef();
  const setFilteredRows = useStore(state => state.setFilteredRows);
  const selRow = useStore(state => state.selRow);
  const setSelRow = useStore(state => state.setSelRow);
  const rowCountRef = useRef();


  let idField = 'uuid';
  if (idCol) {
    idField = idCol
  };

  useEffect(() => {
    const getData = async () => {
      setLoading(true);
      try {
        const data = await makeRequest('get', listTable, {}, {});
        setRows(data);
        setFilteredRows(data);
      } catch (error) {
        // Handle error
      } finally {
        setLoading(false);
      };
    };
    if (listTable) {
      getData();
      console.log("listTable has changed:", listTable);
    }
  }, [listTable]);

  // useEffect(() => {
  //   console.log("Rows: ", rows);
  // }, [rows]);

  useEffect(() => {
    if (selRow) {
      setSelectionModel({ type: 'include', ids: new Set([selRow[idField]]) });
    }
  }, [selRow, idField]);

  // useEffect(() => {
  //   console.log("New selection model:", selectionModel);
  // }, [selectionModel]);

  const handleRowSelected = (newSelectionModel) => {
    setSelectionModel(newSelectionModel);
    if (newSelectionModel.ids.size === 0) {
      console.log("Row change detected");
    } else {
      console.log("Row change detected");
      const selectedId = [...newSelectionModel.ids][0];
      const selectedRow = rows.find(row => row[idField] === selectedId);
      setSelRow(selectedRow);
    }
  };

  useEffect(() => {
    const handleStateChange = (state) => {
      if (state.pagination.rowCount !== rowCountRef.current) {
        rowCountRef.current = state.pagination.rowCount;
        console.log("Filter model change detected");
        const filteredSortedRowsAndIds = gridFilteredSortedRowEntriesSelector(apiRef);
        const filteredRows = filteredSortedRowsAndIds.map(entry => entry.model);
        setFilteredRows(filteredRows);
        // console.log("Filtered rows and ids");
        // console.log(filteredSortedRowsAndIds);
      }
    };

    const unsubscribe = apiRef.current.subscribeEvent('stateChange', handleStateChange);
    return () => unsubscribe();
  }, [apiRef, setFilteredRows]);

  return (
    <DataGrid
      rows={rows}
      columns={columns}
      apiRef={apiRef}
      showToolbar
      getRowId={(row) => row[idField]}
      {...PENDING_ROW_PROPS}
      onRowSelectionModelChange={handleRowSelected}
      rowSelectionModel={selectionModel}
      slots={{
        toolbar: CustomToolbar,
        noRowsOverlay: ScopeAwareNoRowsOverlay,
      }}
      slotProps={{ toolbar: { showQuickFilter: true } }}
      loading={loading}
      initialState={{
        filter: {
          filterModel: {
            items: [],
            quickFilterExcludeHiddenColumns: true,
          },
        },
        columns: {
          columnVisibilityModel: {
            // Hide column uuid, the other columns will remain visible
            uuid: false,
          },
        },
      }}
      style={{ height: '100%', width: '100%' }}
    />
  );
};

/**
 * Server-paginated read-only table. Designed for very large
 * resources (audit log, etc.) where loading the entire dataset into
 * the browser is infeasible.
 *
 * Issues PostgREST requests with a `Range` header and
 * `Prefer: count=<estimated|exact>` to drive MUI DataGrid's
 * server-side pagination, sorting AND filtering. The DataGrid's
 * filter panel and quick-filter input are translated to PostgREST
 * query clauses so that what the user sees as "filter / sort" really
 * operates over the whole dataset rather than just the current page.
 *
 * Props:
 *   columns      MUI DataGrid column defs.
 *   listTable    PostgREST resource path WITHOUT a query string,
 *                e.g. 'list_audit'.
 *   staticQuery  Optional query-string fragment appended to every
 *                request (e.g. 'action=eq.D'). No leading '?'.
 *   idCol        Field to use as the DataGrid row id. Default 'uuid'.
 *   initialSort  Optional initial `sortModel`,
 *                e.g. [{ field: 'action_tstamp_tx', sort: 'desc' }].
 *   pageSize     Initial page size. Default 50.
 *   pageSizeOptions  Default [25, 50, 100, 250].
 *   countMode    'estimated' (default, cheap) or 'exact' (slower but
 *                gives a precise total — useful for small tables).
 *   quickFilterFields  Optional explicit list of column fields to
 *                search when the user types in the quick-filter box.
 *                Defaults to all string-typed columns.
 */

// PostgREST query-building helpers (filter/quick-filter translation)
// live in helpers/tableQuery.js, shared with the record Prev/Next
// keyset lookup in hooks/useRecordNav.js.

// Stable default (module scope) for callers that don't pass initialSort,
// and for the filterModel fallback below — avoids a fresh [] / {} object
// identity on every render.
const DEFAULT_PAGINATED_SORT = [];
const DEFAULT_PAGINATED_FILTER = { items: [], quickFilterValues: [] };

const PaginatedViewTable = ({
  columns,
  listTable,
  staticQuery,
  idCol = 'uuid',
  subCol,
  // Absolute route (e.g. "/Bag") for tables embedded in another
  // record's page; without it row clicks navigate relative to the
  // current route. See helpers/rowNav.js.
  recordPath,
  initialSort = DEFAULT_PAGINATED_SORT,
  pageSize: initialPageSize = 50,
  pageSizeOptions = [25, 50, 100, 250],
  countMode = 'estimated',
  quickFilterFields,
}) => {
  const [rows, setRows] = useState([]);
  const [rowCount, setRowCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [paginationModel, setPaginationModel] = useState({
    page: 0,
    pageSize: initialPageSize,
  });
  // Filter/sort state is keyed by listTable in the store (not local
  // useState) so it survives the drawer being closed/reopened, and so
  // useRecordNav can read the same effective sort the user is seeing.
  const sortModel = useStore((s) => s.tableViewSorts[listTable]) || initialSort;
  const setTableViewSort = useStore((s) => s.setTableViewSort);
  const filterModel = useStore((s) => s.tableViewFilters[listTable]) || DEFAULT_PAGINATED_FILTER;
  const setTableViewFilter = useStore((s) => s.setTableViewFilter);
  const setTableViewPage = useStore((s) => s.setTableViewPage);
  const [selectionModel, setSelectionModel] = useState({ type: 'include', ids: new Set() });
  const apiRef = useGridApiRef();
  const selRow = useStore((s) => s.selRow);
  const setSelRow = useStore((s) => s.setSelRow);
  const setTableOpen = useStore((s) => s.setTableOpen);
  const navigate = useNavigate();
  const { type } = useParams();

  const sortKey = JSON.stringify(sortModel);
  const filterKey = JSON.stringify(filterModel);

  // Default the quick-filter search to every text-like column. We
  // exclude id/link/numeric/date/boolean columns; everything else
  // (including our `type: 'text'` standardColDef and untyped columns)
  // is searched with ilike.
  const NON_TEXT_TYPES = new Set(['number', 'date', 'dateTime', 'boolean', 'actions', 'singleSelect']);
  const defaultQuickFields = columns
    .filter((c) => c.field
      && c.field !== idCol
      && c.field !== 'link'
      && !NON_TEXT_TYPES.has(c.type))
    .map((c) => c.field);
  const qfFields = quickFilterFields || defaultQuickFields;

  // Build the PostgREST path + query string (order / filters / quick-filter,
  // plus any embedded or static query) for the current view. Shared by the
  // paged fetch and the export-all fetch so they always agree.
  const buildQuery = () => {
    const orderClause = sortModel.length
      ? 'order=' + sortModel.map((s) => `${s.field}.${s.sort || 'asc'}`).join(',')
      : '';
    const filterClauses = buildFilterClauses({ filterModel, columns, qfFields });
    const [basePath, embeddedQuery] = String(listTable).split('?', 2);
    const qsParts = [embeddedQuery, staticQuery, orderClause, ...filterClauses].filter(Boolean);
    return { basePath, qs: qsParts.length ? '?' + qsParts.join('&') : '' };
  };

  // Fetch the ENTIRE current filtered/sorted result set (not just the visible
  // page) in chunks, for export. Bounded by a safety cap. Passed to the toolbar
  // as `getAllRows` so ExportMenu can export the whole set, not just one page.
  const fetchAllRows = async () => {
    const { basePath, qs } = buildQuery();
    const CHUNK = 1000;
    const SAFETY_CAP = 200000;
    const all = [];
    let from = 0;
    while (from < SAFETY_CAP) {
      const to = from + CHUNK - 1;
      const resp = await makeRequestRaw(
        'get',
        `${basePath}${qs}`,
        {},
        { 'Range-Unit': 'items', 'Range': `${from}-${to}`, 'Prefer': 'count=none' },
      );
      const data = Array.isArray(resp.data) ? resp.data : [];
      all.push(...data);
      if (data.length < CHUNK) break; // short page → last chunk
      from += CHUNK;
    }
    return all;
  };

  // Reset to page 0 whenever sort/filter changes so we don't request
  // an out-of-range page against the new result set.
  useEffect(() => {
    setPaginationModel((m) => ({ ...m, page: 0 }));
  }, [sortKey, filterKey, listTable, staticQuery]);

  useEffect(() => {
    let cancelled = false;
    const fetchPage = async () => {
      setLoading(true);
      const { page, pageSize } = paginationModel;
      const from = page * pageSize;
      const to = from + pageSize - 1;

      // Path + query for the current sort/filter/quick-filter — supports bare
      // resources, an embedded query string, and the optional staticQuery.
      // Shared with the export-all fetch via buildQuery().
      const { basePath, qs } = buildQuery();

      try {
        const resp = await makeRequestRaw(
          'get',
          `${basePath}${qs}`,
          {},
          {
            'Range-Unit': 'items',
            'Range': `${from}-${to}`,
            'Prefer': `count=${countMode}`,
          },
        );
        if (cancelled) return;
        const pageRows = Array.isArray(resp.data) ? resp.data : [];
        setRows(pageRows);
        const cr = resp.headers?.['content-range'] || '';
        const total = parseInt(String(cr).split('/')[1], 10);
        setRowCount(Number.isFinite(total) ? total : 0);
        // Publish this page's ordered ids so useRecordNav can serve
        // Prev/Next for a same-page neighbour without another request,
        // and fetch a page-edge neighbour by offset from the same query.
        setTableViewPage(listTable, {
          ids: pageRows.map((r) => r[idCol]),
          page,
          pageSize,
          rowCount: Number.isFinite(total) ? total : 0,
          query: `${basePath}${qs}`,
        });
      } catch (e) {
        if (!cancelled) {
          console.error('PaginatedViewTable fetch failed', e);
          setRows([]);
          setRowCount(0);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (listTable) fetchPage();
    return () => { cancelled = true; };
  }, [listTable, staticQuery, paginationModel.page, paginationModel.pageSize, sortKey, filterKey, countMode, idCol, setTableViewPage]);

  useEffect(() => {
    if (selRow) {
      setSelectionModel({ type: 'include', ids: new Set([selRow[idCol]]) });
    }
  }, [selRow, idCol]);

  const handleRowSelected = (newSelectionModel) => {
    setSelectionModel(newSelectionModel);
    if (newSelectionModel.ids.size === 0) return;
    const selectedId = [...newSelectionModel.ids][0];
    const selected = rows.find((r) => r[idCol] === selectedId);
    if (!selected) return;
    setSelRow(selected);

    // Mirror SelectTable's click-to-navigate behaviour so paginated
    // drawers (Audit, Analysis, ...) load the record when a row is
    // clicked. The link icon button (linkColDef) keeps working too.
    const navId = selected[idCol];
    if (!navId) return;
    const navString = rowNavPath({
      id: navId,
      sub: subCol ? selected[subCol] : undefined,
      type,
      recordPath,
    });
    navigate(navString);
    setTableOpen(false);
  };

  return (
    <DataGrid
      rows={rows}
      columns={columns}
      apiRef={apiRef}
      showToolbar
      getRowId={(row) => row[idCol]}
      {...PENDING_ROW_PROPS}
      onRowSelectionModelChange={handleRowSelected}
      rowSelectionModel={selectionModel}
      paginationMode="server"
      sortingMode="server"
      filterMode="server"
      rowCount={rowCount}
      paginationModel={paginationModel}
      onPaginationModelChange={setPaginationModel}
      sortModel={sortModel}
      onSortModelChange={(model) => setTableViewSort(listTable, model)}
      filterModel={filterModel}
      onFilterModelChange={(model) => setTableViewFilter(listTable, model)}
      pageSizeOptions={pageSizeOptions}
      slots={{
        toolbar: CustomToolbar,
        noRowsOverlay: ScopeAwareNoRowsOverlay,
      }}
      slotProps={{ toolbar: { showQuickFilter: true, getAllRows: fetchAllRows, filename: String(listTable).split('?', 2)[0] } }}
      loading={loading}
      initialState={{
        columns: {
          columnVisibilityModel: {
            uuid: false,
          },
        },
      }}
      style={{ height: '100%', width: '100%' }}
    />
  );
};


const createEmptyRow = (columns) => {
  const newRow = {};
  columns.forEach((column) => {
    // 'uuid' is generated below; 'link' is a synthetic column added by
    // linkColDef() with no backing DB field — including it on a new row
    // would cause PostgREST to reject the bulk POST with
    // "All object keys must match" (existing rows have no `link` key).
    if (column.field !== 'uuid' && column.field !== 'link') {
      newRow[column.field] = column.default || '';
    };
  });
  // The createId function is responsible for providing a unique ID
  newRow.uuid = uuidv4();
  return newRow;
};

function EditToolbar(props) {
  const {
    setRows,
    rowSelectionModel,
    setRowSelectionModel,
    columns,
    handleSave,
    setRowsForDeletion,
    addToVessel,
    onAddToVessel,
    hideAdd,
  } = props;
  const userRole = useStore(state => state.userRole);
  const canAddToVessel =
    addToVessel && (userRole === 'admin' || userRole === 'read_write');
  console.log("Render EditToolbar");
  console.log("addToVessel:", addToVessel);
  console.log("canAddToVessel:", canAddToVessel);

  const handleAdd = () => {
    const addRow = createEmptyRow(columns);
    console.log("Adding row");
    console.log(addRow);
    setRows((oldRows) => [...oldRows, addRow]);
  };
  
  const handleDelete = () => {
    const selectedIds = [...rowSelectionModel.ids];
    setRows(prevRows => prevRows.filter(row => !rowSelectionModel.ids.has(row.uuid)));
    if (setRowsForDeletion) {
      setRowsForDeletion((oldRows) => [...oldRows, ...selectedIds]);
    }
    setRowSelectionModel({ type: 'include', ids: new Set() });
  };

  const handleAddToVessel = () => {
    const selectedIds = [...rowSelectionModel.ids];
    if (onAddToVessel) {
      onAddToVessel(selectedIds);
    } else {
      // Placeholder until the vessel dialog is wired up
      console.log("Add to vessel clicked. Selected uuids:", selectedIds);
    }
  };


  return (
    <GridToolbarContainer>
      {!hideAdd && (
        <Button color="secondary" startIcon={<AddIcon />} onClick={handleAdd}>
          Add record
        </Button>
      )}
      <Button color="secondary" startIcon={<DeleteIcon />} onClick={handleDelete}>
        Remove selected
      </Button>
      {canAddToVessel && (
        <Button
          color="secondary"
          startIcon={<Inventory2Icon />}
          disabled={!rowSelectionModel.ids.size}
          onClick={handleAddToVessel}
        >
          Add to vessel{rowSelectionModel.ids.size ? ` (${rowSelectionModel.ids.size})` : ''}
        </Button>
      )}
      {handleSave && (
        <Button color="primary" startIcon={<SaveIcon />} onClick={handleSave}>
          Save changes
        </Button>
      )}
    </GridToolbarContainer>
  );
};

const EditTable = ({ columns, rows, setRows, handleSave, setRowsForDeletion, addToVessel, onAddToVessel, hideAdd, readOnly }) => {
  console.log("Render EditTable");
  // Fall back to the surrounding EditModeContext (e.g. provided by
  // LeftStack / RightStack in view mode) when no explicit readOnly
  // prop is given.
  const editMode = useEditMode();
  const effectiveReadOnly = readOnly ?? !editMode;
  // console.log("Rows: ", rows);
  //const [rows, setRows] = useState([]);
  //const [rowModesModel, setRowModesModel] = useState({});
  const [rowSelectionModel, setRowSelectionModel] = useState({ type: 'include', ids: new Set() });
  const [loading, setLoading] = useState(false);

//  useEffect(() => {
//    const getData = async () => {
//      setLoading(true);
//      try {
//        const data = await makeRequest('get', listTable, {}, {});
//        setRows(data);
//      } catch (error) {
//        // Handle error
//      } finally {
//        setLoading(false);
//      }
//    };
//
//    getData();
//    console.log("listTable has changed:", listTable);
//  }, [listTable]);

  const processRowUpdate = async (updatedRow) => {
    console.log("Row change detected");
    const updatedRows = rows.map((row) => (row.uuid === updatedRow.uuid ? updatedRow : row));
    setRows(updatedRows);
    return updatedRow;
  };

  const handleProcessRowUpdateError = (error) => {
    // Do something with the error (e.g. display an error message to the user)
    console.error(error);
  };

  // In read-only mode, strip per-column `editable` flags so cells
  // can't be edited even if the column definition opts in. The
  // EditToolbar (add/delete/save) is also replaced by the standard
  // CustomToolbar (filter/columns/export only).
  const displayColumns = effectiveReadOnly
    ? columns.map(col => ({ ...col, editable: false }))
    : columns;

  return (
    <DataGrid
      rows={rows}
      columns={displayColumns}
      getRowId={(row) => row['uuid']}
      {...PENDING_ROW_PROPS}
      loading={loading}
      showToolbar
      disableRowSelectionExcludeModel
      //editMode="row"
      //rowModesModel={rowModesModel}
      //onRowModesModelChange={handleRowModesModelChange}
      //onRowEditStop={handleRowEditStop}
      checkboxSelection={!effectiveReadOnly}
      onRowSelectionModelChange={(newRowSelectionModel) => {
        setRowSelectionModel(newRowSelectionModel);
      }}
      rowSelectionModel={rowSelectionModel}
      processRowUpdate={effectiveReadOnly ? undefined : ((updatedRow, originalRow) => processRowUpdate(updatedRow))}
      onProcessRowUpdateError={effectiveReadOnly ? undefined : handleProcessRowUpdateError}
      slots={{
        toolbar: effectiveReadOnly ? CustomToolbar : EditToolbar,
        noRowsOverlay: ScopeAwareNoRowsOverlay,
      }}
      slotProps={{
        toolbar: effectiveReadOnly
          ? { showQuickFilter: true }
          : { setRows, rowSelectionModel, setRowSelectionModel, columns, handleSave, setRowsForDeletion, addToVessel, onAddToVessel, hideAdd },
      }}
      initialState={{
        filter: {
          filterModel: {
            items: [],
            quickFilterExcludeHiddenColumns: true,
          },
        },
        columns: {
          columnVisibilityModel: {
            // Hide column uuid, the other columns will remain visible
            uuid: false,
          },
        },
      }}
    />
  );
};


const SearchTable = ({ listData, searchCol, listCol, columns, apiTable }) => {
  console.log("Render SearchTable");
  const [loading, setLoading] = useState(false);
  const [listTable, setListTable] = useState("");
  const [typeFilter, setTypeFilter] = useState(null);
  const [searchFilter, setSearchFilter] = useState(null);
  const [selValue, setSelValue] = useState(null);

  function handleTypeChange(event, newValue) {
    if(newValue){
      setTypeFilter(`${listCol}=eq.${newValue}`);
    } else {
      setTypeFilter(null);
    };
    setSelValue(newValue);
  };

  function handleSearchChange(data) {
    // console.log(data.target.value);
    if(data.target.value){
      setSearchFilter(`${searchCol}=ilike.%${data.target.value}%`);
    } else {
      setSearchFilter(null);
    };
  };

  useEffect(() => {
    let queryStringParts = [];
    if (typeFilter) {
      queryStringParts.push(typeFilter);
    };
    if (searchFilter) {
      queryStringParts.push(searchFilter);
    };
    let queryString = `${apiTable}${queryStringParts.length > 0 ? '?' : ''}${queryStringParts.join('&')}`;
    setListTable(queryString);
  }, [typeFilter, searchFilter, apiTable]);

  return (
    <Grid container spacing={1} sx={{
      padding: 1
    }} >
      <Grid size={{ xs: 12, sm: 6, md: 6 }} sx={{
        order: { xs: 6 }
      }}>
          <TextField
            label="Search"
            variant="outlined"
            id="search_term"
            name="search"
            fullWidth
            onChange={(data) => handleSearchChange(data)}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    {loading ? <CircularProgress color="inherit" size={20} /> : null}
                  </InputAdornment>
                ),
              }
            }}
          />
      </Grid>
      { listCol &&
      <Grid size={{ xs: 12, sm: 6 }} sx={{
        order: { xs: 6 }
      }}>
        <Autocomplete
          id="select_type"
          options={listData}
          value={selValue}
          onChange={(event, newValue) => handleTypeChange(event, newValue)}
          renderInput={(params) => <TextField {...params} label="Select type" />}
          renderOption={(props, option) => <li {...props}>{option}</li>} 
        />
      </Grid>
      }
      <Grid size={{ xs: 12 }} sx={{
        order: { xs: 6 }
      }}>
        <SelectTable
          columns={columns}
          listTable={listTable}
          loading={loading}
          setLoading={setLoading}
        />
      </Grid>
    </Grid>
  );
};

export { SelectTable, ViewTable, PaginatedViewTable, EditTable, SearchTable };
