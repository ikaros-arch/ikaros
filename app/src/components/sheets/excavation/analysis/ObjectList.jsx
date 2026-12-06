import React, { useEffect, useState } from 'react';
import { formatISO } from 'date-fns';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useTableSave } from '@/hooks/useTableSave';
import { EditTable, PaginatedViewTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, linkColDef, standardColDef } from '@/helpers/renderers';

const listColumns = [
  colDef.uuid,
  linkColDef('uuid', 'object_category', '/Analysis/'),
  standardColDef('identifier', 'Object #'),
  standardColDef('object_category', 'Category', 2),
  standardColDef('context', 'Context', 2),
  standardColDef('phase', 'Phase', 2),
];

const DEFAULT_SORT = [{ field: 'created_at', sort: 'desc' }];

export const ObjectList = ({ currData, parent }) => {
  console.log("Render Objectlist");
  console.log(currData?.uuid);

  // For the page-level overview (no context selected) we paginate
  // against list_objects on the server; when a context is selected
  // we narrow with a staticQuery so the same paginated view scopes
  // to that context's objects.
  const staticQuery = currData?.uuid ? `context_uuid=eq.${currData.uuid}` : undefined;

  return (
    <ScrollSheet id="objectlist" heading="Objects" >
      <PaginatedViewTable
        columns={listColumns}
        listTable="list_objects"
        staticQuery={staticQuery}
        subCol="object_category"
        recordPath="/Analysis"
        initialSort={DEFAULT_SORT}
      />
    </ScrollSheet>
  );
};

export const EditObjectList = ({ currData, apiTable, parent }) => {
  console.log("Render Objectlist");
  console.log(currData?.uuid);
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);
  const ASUs = useStore(state => state.ASUs);
  const trenches = useStore(state => state.trenches);
  const phases = useStore(state => state.phases);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [objects, setObjects] = useState([]);
  const [query, setQuery] = useState(api);
  const { loadAllData } = useDataLoader();

  const handleSave = useTableSave();
  
  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`${apiTable}?context=eq.${currData.uuid}`);
    }
  }, [currData]);

  useEffect(() => {
    loadAllData(query, setObjects);
  }, [query]);
  
  useEffect(() => {
    if (objects.length > 0) {
      const updateData = objects.map(row => {
        const {  trench_text, context_text, context, object_category_text, object_origin_text, phase_text, status, ...rest } = row;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [objects]);

  const listColumns = [
    colDef.uuid,
    linkColDef('uuid', 'object_category', '/Analysis/'),
    standardColDef('identifier', 'Object #'),
    {
      field: 'object_category',
      headerName: 'Category',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.object_category
    },
    {
      field: 'trench',
      headerName: 'Trench',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      getOptionValue: (value) => value.uuid,
      getOptionLabel: (value) => value.identifier,
      valueOptions: trenches
    },
    {
      field: 'asu',
      headerName: 'Context/ASU',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: ASUs
    },
    {
      field: 'phase',
      headerName: 'Phase',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: phases
    },
  ];

  return (
    <ScrollSheet id="objectlist" heading="Objects" >
      <EditTable
        columns={listColumns}
        rows={objects}
        setRows={setObjects}
        setRowsForDeletion={setRowsForDeletion}
        handleSave={() => handleSave({
          rowsForUpdate,
          setRowsForDeletion,
          rowsForDeletion,
          endpoint: 'edit_object'
        })}
      />
    </ScrollSheet>
  );
};
