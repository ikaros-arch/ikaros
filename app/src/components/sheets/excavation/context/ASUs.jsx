import React, { useEffect, useState } from 'react';

import { formatISO } from 'date-fns';
import Typography from '@mui/material/Typography';
import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useTableSave } from '@/hooks/useTableSave';
import { useExcavationData } from 'hooks/getData';
import { EditTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, standardColDef } from '@/helpers/renderers';
import { parentColumnForContextType } from '@/helpers/asuParent';


export const EditASUs = ({ currData, parent, readOnly }) => {
  console.log("Render ASUs");
  console.log(currData?.uuid);

  //const currASU = useStore(state => state.currASU);
  //const setCurrASU = useStore(state => state.setCurrASU);
  const [currASU, setCurrASU] = useState([]);
  const [query, setQuery] = useState(null);
  const { loadAllData } = useDataLoader();
  const terms = useStore(state => state.terms);

  const activeActor = useStore(state => state.activeActor);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  
  const handleSave = useTableSave();
  // The ASU picker in the bag/find forms reads the store, which only the
  // create forms reloaded — so an ASU added here stayed out of it until some
  // other save (seen offline in the Phase I.2 WP4 device test, 2026-10-11).
  const refreshExcavationData = useExcavationData();

  const parentColumn = parentColumnForContextType(currData?.context_type, terms?.context_type);

  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`edit_context_asu?${parentColumn}=eq.${currData.uuid}`);
    }
  }, [currData, parentColumn]);

  useEffect(() => {
    loadAllData(query, setCurrASU);
  }, [query]);

  useEffect(() => {
    if (currASU.length > 0) {
      const updateData = currASU.map(row => {
        const { geom, created_at, ...rest } = row;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          parent_filldeposit: parentColumn === 'parent_filldeposit' ? currData.uuid : null,
          parent_surface:     parentColumn === 'parent_surface'     ? currData.uuid : null,
          parent_section:     parentColumn === 'parent_section'     ? currData.uuid : null,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
          created_by: activeActor?.uuid || null
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [currASU]);

  const columns = [
    colDef.uuid,
    standardColDef('identifier', 'Id', 1, true),
    {
      field: 'type',
      headerName: 'Type',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.asu_type
    },
    standardColDef('title', 'Title', 2, true),
    standardColDef('comment', 'Comment', 3, true),
    {
      field: 'status',
      headerName: 'Status',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.context_status
    },
  ];

  if (!currData || !currASU) {
    return (
       <ScrollSheet id="asu">
        <Typography variant="h6" component="div" sx={{ textAlign: 'center', padding: 2 }}>
          No data loaded.
        </Typography>
      </ScrollSheet>
    );
  }

  return (
    <ScrollSheet id="asu" scrollable >
      <EditTable
        columns={columns}
        rows={currASU}
        setRows={setCurrASU}
        setRowsForDeletion={setRowsForDeletion}
        handleSave={readOnly ? undefined : () => handleSave({
          rowsForUpdate,
          setRowsForDeletion,
          rowsForDeletion,
          endpoint: 'edit_context_asu',
          onSaved: () => refreshExcavationData({ live: true }),
        })}
        readOnly={readOnly}
      />
    </ScrollSheet>
  );
};
