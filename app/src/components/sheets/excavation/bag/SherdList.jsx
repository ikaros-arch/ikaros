import React, { useEffect, useState } from 'react';
import { ViewTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, linkColDef, standardColDef } from '@/helpers/renderers';

const listColumns = [
  colDef.uuid,
  linkColDef('uuid', 'object_category', '/Analysis/'),
  standardColDef('bag', 'Bag', 2),
  standardColDef('fabric', 'Fabric', 2),
  standardColDef('shape', 'Shape', 2),
  standardColDef('phase', 'Phase', 2),
  standardColDef('status', 'Status')
];

const SherdList = ({ currData, parent }) => {
  console.log("Render SherdList");
  console.log(currData?.uuid);

  const [query, setQuery] = useState(null);

  useEffect(() => {
    if (currData && currData.uuid) {
      switch (parent) {
        case 'context':
          setQuery(`list_object_pottery?context_uuid=eq.${currData.uuid}`);
          break;
        case 'trench':
          setQuery(`list_object_pottery?trench_uuid=eq.${currData.uuid}`);
          break;
        default:
          setQuery(`list_object_pottery?context_uuid=eq.${currData.uuid}`);
      }
    } else {
      setQuery('list_object_pottery');
    }
  }, [currData]);

  return (
    <ScrollSheet id="sherdlist" heading="Pottery" scrollable >
      <ViewTable
        columns={listColumns}
        listTable={query}
      />
    </ScrollSheet>
  );
};

export default SherdList;