import React, { useEffect, useState } from 'react';
import { formatISO } from 'date-fns';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useTableSave } from '@/hooks/useTableSave';
import { EditTable, PaginatedViewTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, dateColDef, linkColDef, standardColDef } from '@/helpers/renderers';

const listColumns = [
  colDef.uuid,
  linkColDef('uuid', 'bag_category_text', '/Bag/'),
  standardColDef('identifier', 'Bag #'),
  standardColDef('bag_category_text', 'Category', 2),
  standardColDef('bag_origin_text', 'Origin', 2),
  standardColDef('context_text', 'Context', 2),
  standardColDef('phase_text', 'Phase', 2),
  dateColDef('date_collected', 'Collected'),
];

const DEFAULT_SORT = [{ field: 'created_at', sort: 'desc' }];

export const BagList = ({ currData, parent, listTable, parentId }) => {
  console.log("Render Baglist");

  // Resolve the (base table, staticQuery) pair so PaginatedViewTable
  // can paginate/sort/filter on the server. listTable may already
  // carry an embedded `?` filter (e.g. the per-category bag pages),
  // which PaginatedViewTable merges into its query string.
  let baseTable = 'list_bags';
  let staticQuery;

  if (currData?.uuid) {
    if (parent === 'trench') staticQuery = `trench=eq.${currData.uuid}`;
    else staticQuery = `context=eq.${currData.uuid}`;
  } else if (listTable) {
    baseTable = listTable;
  } else if (parentId) {
    staticQuery = `parent_bag=eq.${parentId}`;
  }

  return (
    <ScrollSheet id="baglist" heading="Bags" scrollable >
      <PaginatedViewTable
        columns={listColumns}
        listTable={baseTable}
        staticQuery={staticQuery}
        subCol="bag_category_text"
        recordPath="/Bag"
        initialSort={DEFAULT_SORT}
      />
    </ScrollSheet>
  );
};

export const EditBagList = ({ currData, apiTable, parent }) => {
  console.log("Render Baglist");
  console.log(currData?.uuid);
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);
  const ASUs = useStore(state => state.ASUs);
  const trenches = useStore(state => state.trenches);
  const phases = useStore(state => state.phases);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [bags, setBags] = useState([]);
  const [query, setQuery] = useState(api);
  const { loadAllData } = useDataLoader();

  const handleSave = useTableSave();
  
  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`${apiTable}?context=eq.${currData.uuid}`);
    }
  }, [currData]);

  useEffect(() => {
    loadAllData(query, setBags);
  }, [query]);
  
  useEffect(() => {
    if (bags.length > 0) {
      const updateData = bags.map(row => {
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
  }, [bags]);

  const listColumns = [
    colDef.uuid,
    linkColDef('uuid', 'bag_category_text', '/Bag/'),
    standardColDef('identifier', 'Bag #'),
    {
      field: 'bag_category',
      headerName: 'Category',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.bag_category
    },
    {
      field: 'bag_origin',
      headerName: 'Origin',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.bag_origin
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
    <ScrollSheet id="baglist" heading="Bags" scrollable >
      <EditTable
        columns={listColumns}
        rows={bags}
        setRows={setBags}
        setRowsForDeletion={setRowsForDeletion}
        addToVessel={parent === 'Pottery'}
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
