import React from 'react';
import { ScrollSheet } from 'components/layout/Sheets';
import { ViewTable } from 'components/layout/Table';
import { standardColDef, linkColDef, dateColDef, colDef } from '@/helpers/renderers';

const trenchColumns = [
  colDef.uuid,
  linkColDef('uuid', undefined, '/Trench'),
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Name', 2),
  standardColDef('area_text', 'Area'),
  standardColDef('project', 'Project'),
  dateColDef('opened', 'Opened'),
  dateColDef('closed', 'Closed'),
  standardColDef('status', 'Status'),
];

/**
 * Right-pane sheet listing trenches that belong to a parent (area or project).
 *
 * - For an Area record, filters list_trenches by `area=eq.<uuid>`.
 * - For a Project record, filters by `project_uuid=eq.<uuid>` (added in
 *   migration 021).
 */
const TrenchList = ({ currData, parent }) => {
  let listTable = '';
  if (currData?.uuid) {
    if (parent === 'area') {
      listTable = `list_trenches?area=eq.${currData.uuid}`;
    } else if (parent === 'project') {
      listTable = `list_trenches?project_uuid=eq.${currData.uuid}`;
    }
  }

  return (
    <ScrollSheet id="trenchlist" heading="Trenches">
      <ViewTable columns={trenchColumns} listTable={listTable} />
    </ScrollSheet>
  );
};

export default TrenchList;
