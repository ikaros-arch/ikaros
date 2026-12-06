import React, { useEffect, useState } from 'react';
import { formatISO } from 'date-fns';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useTableSave } from '@/hooks/useTableSave';
import { EditTable, ViewTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, linkColDef, standardColDef, dateColDef, boolColDef  } from '@/helpers/renderers';

const listColumns = [
  colDef.uuid,
  linkColDef('uuid', 'media_type_text', '/Media/'),
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('media_type_text', 'Type'),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status')
];

const photogrammetryListColumns = [
  colDef.uuid,
  linkColDef('uuid', 'media_type_text', '/Media/'),
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('media_type_text', 'Type'),
  dateColDef('recorded_at', 'Captured', 'dateTime'),
  boolColDef('is_complete', 'Complete'),
];

export const MediaList = ({ currData, parent, listTable, parentId }) => {
  console.log("Render Medialist");
  console.log(currData?.uuid);

  const [query, setQuery] = useState(null);

  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`list_media_parent?context=eq.${currData.uuid}`);
    } else if (listTable) {
      setQuery(listTable);
    } else if (parentId) {
      setQuery(`list_media_parent?parent_bag=eq.${parentId}`);
    }
  }, [currData, listTable, parentId]);

  useEffect(() => {
    console.log("Query for MediaList:", query);
  }, [query]);

  return (
    <ScrollSheet id="medialist" scrollable >
      <ViewTable
        columns={parent === 'photogrammetry' ? photogrammetryListColumns : listColumns}
        listTable={query}
      />
    </ScrollSheet>
  );
};

export const EditMediaList = ({ currData, apiTable, parent }) => {
  console.log("Render Medialist");
  console.log(currData?.uuid);
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);
  const ASUs = useStore(state => state.ASUs);
  const trenches = useStore(state => state.trenches);
  const phases = useStore(state => state.phases);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [media, setMedia] = useState([]);
  const [query, setQuery] = useState(api);
  const { loadAllData } = useDataLoader();

  const handleSave = useTableSave();
  
  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`${apiTable}?context=eq.${currData.uuid}`);
    }
  }, [currData]);

  useEffect(() => {
    loadAllData(query, setMedia);
  }, [query]);
  
  useEffect(() => {
    if (media.length > 0) {
      const updateData = media.map(row => {
        const {  trench_text, context_text, context, bag_category_text, bag_origin_text, phase_text, status, ...rest } = row;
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
  }, [media]);

  const listColumns = [
    colDef.uuid,
    linkColDef('uuid', 'media_type_text', '/Media/'),
    standardColDef('identifier', 'Id'),
    {
      field: 'media_type',
      headerName: 'Type',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.media_type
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
    <ScrollSheet id="medialist" scrollable >
      <EditTable
        columns={listColumns}
        rows={media}
        setRows={setMedias}
        setRowsForDeletion={setRowsForDeletion}
        handleSave={() => handleSave({
          rowsForUpdate,
          setRowsForDeletion,
          rowsForDeletion,
          endpoint: 'edit_bag'
        })}
      />
    </ScrollSheet>
  );
};
