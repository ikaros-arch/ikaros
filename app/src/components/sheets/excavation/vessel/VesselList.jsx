import React, { useEffect, useState } from 'react';
import { ViewTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, linkColDef, standardColDef, dateColDef } from '@/helpers/renderers';

const listColumns = [
  colDef.uuid,
  linkColDef('uuid', 'vessel_category_text', '/Vessel/'),
  standardColDef('identifier', 'Vessel ID'),
  standardColDef('vessel_category_text', 'Category', 2),
  standardColDef('trench_text', 'Trench', 2),
  standardColDef('phase_text', 'Phase', 2),
  standardColDef('member_count', 'Members'),
  standardColDef('certain_count', 'Certain'),
  standardColDef('possible_count', 'Possible'),
  dateColDef('updated_at', 'Updated', 'dateTime'),
  standardColDef('status_text', 'Status'),
];

/**
 * Overview list of vessels. If `currData` is provided, restricts to vessels
 * tied to the current trench/context. Otherwise uses `listTable` (which may
 * already include category filters).
 */
export const VesselList = ({ currData, parent, listTable }) => {
  const [query, setQuery] = useState(null);

  useEffect(() => {
    if (currData?.uuid) {
      switch (parent) {
        case 'trench':
          setQuery(`list_vessels?trench=eq.${currData.uuid}`);
          break;
        default:
          setQuery(listTable || 'list_vessels');
      }
    } else if (listTable) {
      setQuery(listTable);
    } else {
      setQuery('list_vessels');
    }
  }, [currData, listTable]);

  return (
    <ScrollSheet id="vessellist" heading="Vessels" scrollable>
      <ViewTable columns={listColumns} listTable={query} />
    </ScrollSheet>
  );
};

export default VesselList;
