/**
 * DataGrid column sets for the Apothiki pages (#55), one per api view.
 */
import React from 'react';
import { standardColDef, dateColDef, linkColDef, colDef, RenderInternalLink } from '@/helpers/renderers';
import { itemRecordPath } from 'helpers/apothiki';

/**
 * Link to a bag's or find's record. The rows of list_apothiki_items mix the
 * two, which live at different paths, so linkColDef's single path won't do.
 */
const itemLinkColDef = {
  field: 'link',
  headerName: '',
  width: 50,
  sortable: false,
  filterable: false,
  disableColumnMenu: true,
  renderCell: (params) => {
    const path = itemRecordPath(params.row);
    return path ? <RenderInternalLink value={params.row.uuid} path={path} /> : null;
  },
};

/** api.list_apothiki_items — bags and finds with where they are now. */
export const itemColumns = [
  colDef.uuid,
  itemLinkColDef,
  standardColDef('kind', 'Kind'),
  standardColDef('identifier', 'No.'),
  standardColDef('category_text', 'Category', 2),
  standardColDef('context_text', 'Context', 2),
  dateColDef('date_collected', 'Collected'),
  dateColDef('checked_at', 'Checked in', 'dateTime', 2),
  standardColDef('checked_by_text', 'By', 2),
];

/** api.list_checkins — the history of check-ins into one crate. */
export const checkinColumns = [
  colDef.uuid,
  dateColDef('checked_at', 'When', 'dateTime', 2),
  standardColDef('status', 'Status'),
  standardColDef('kind', 'Kind'),
  standardColDef('item_identifier', 'No.'),
  standardColDef('context_text', 'Context', 2),
  standardColDef('reason_text', 'Reason', 2),
  standardColDef('comment', 'Comment', 2),
  standardColDef('method', 'Method'),
  standardColDef('checked_by_text', 'By', 2),
];

/**
 * api.list_checkins — one bag's or find's history (the Storage tab on its
 * record). The link opens the crate; absent check-ins have none.
 */
export const itemHistoryColumns = [
  colDef.uuid,
  {
    ...itemLinkColDef,
    renderCell: (params) => (params.row.crate
      ? <RenderInternalLink value={params.row.crate} path="/Apothiki/Crate" />
      : null),
  },
  // Minimum widths: on an iPad the sheet is narrow, and flex alone squeezed
  // status and crate down to "pr…" and "C". The grid scrolls sideways instead.
  { ...dateColDef('checked_at', 'When', 'dateTime', 2), minWidth: 150 },
  { ...standardColDef('status', 'Status'), minWidth: 80 },
  { ...standardColDef('crate_identifier', 'Crate'), minWidth: 70 },
  { ...standardColDef('crate_title', 'Crate title', 2), minWidth: 120 },
  { ...standardColDef('reason_text', 'Reason', 2), minWidth: 110 },
  { ...standardColDef('comment', 'Comment', 2), minWidth: 120 },
  { ...standardColDef('method', 'Method'), minWidth: 75 },
  { ...standardColDef('checked_by_text', 'By', 2), minWidth: 120 },
];

/** api.list_crates — the drawer and overview list. */
export const crateColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Crate'),
  standardColDef('title', 'Title', 2),
  standardColDef('location_path', 'Location', 3),
  standardColDef('level', 'Level'),
  standardColDef('bag_count', 'Bags'),
  standardColDef('find_count', 'Finds'),
  standardColDef('year', 'Year'),
  standardColDef('project_text', 'Project', 2),
  dateColDef('last_checkin_at', 'Last check-in', 'dateTime', 2),
];

/** Overview variant of crateColumns, with a link to each crate. */
export const crateOverviewColumns = [
  colDef.uuid,
  linkColDef('uuid', null, '/Apothiki/Crate'),
  ...crateColumns.slice(1),
];

/** api.list_locations — the drawer and overview list. */
export const locationColumns = [
  colDef.uuid,
  standardColDef('path', 'Location', 3),
  standardColDef('kind', 'Kind'),
  standardColDef('wall', 'Wall'),
  standardColDef('wall_order', 'Order'),
  standardColDef('crate_count', 'Crates'),
  standardColDef('comment', 'Comment', 2),
];

/** Overview variant of locationColumns, with a link to each location. */
export const locationOverviewColumns = [
  colDef.uuid,
  linkColDef('uuid', null, '/Apothiki/Location'),
  ...locationColumns.slice(1),
];
