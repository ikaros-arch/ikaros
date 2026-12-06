import React, { useEffect, useState } from 'react';
import { ViewTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, linkColDef, standardColDef } from '@/helpers/renderers';

const listColumns = [
  colDef.uuid,
  linkColDef('uuid', null, '/Find/'),
  standardColDef('identifier', 'Find #'),
  standardColDef('artefact_category', 'Category', 2),
  standardColDef('context', 'Context', 2),
  standardColDef('trench', 'Trench', 2),
  standardColDef('phase', 'Phase', 2),
  standardColDef('status', 'Status')
];

const FindList = ({ currData, parent }) => {
  console.log("Render Findlist");
  console.log(currData?.uuid);

  const [query, setQuery] = useState(null);

  useEffect(() => {
    if (currData && currData.uuid) {
      switch (parent) {
        case 'context':
          setQuery(`list_finds?context_uuid=eq.${currData.uuid}`);
          break;
        case 'trench':
          setQuery(`list_finds?trench_uuid=eq.${currData.uuid}`);
          break;
        default:
          setQuery(`list_finds?context_uuid=eq.${currData.uuid}`);
      }
    } else {
      setQuery('list_finds');
    }
  }, [currData]);

  return (
    <ScrollSheet id="findlist" heading="Finds" scrollable>
      <ViewTable
        columns={listColumns}
        listTable={query}
      />
    </ScrollSheet>
  );
};

export default FindList;