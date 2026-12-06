import React, { useEffect, useState } from 'react';
import { formatISO } from 'date-fns';
import Typography from '@mui/material/Typography'; 
import TextField from '@mui/material/TextField';
import Autocomplete from '@mui/material/Autocomplete';
import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { useTableSave } from '@/hooks/useTableSave';
import { EditTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import RelationshipGraph from 'components/visualisations/excavation/RelationshipGraph';

export const EditRelationships = ({ currData, parent: relationship_type }) => {
  console.log("Render Relationships");
  console.log(currData?.uuid);
  const contexts = useStore(state => state.contexts);
  const relations = useStore(state => state.relations);
  const activeActor = useStore(state => state.activeActor);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [rels, setRels] = useState([]);
  const [loading, setLoading] = useState(false);

  const handleSave = useTableSave();

  var getReq = '';

  switch (relationship_type) {
    case 'trench':
      getReq = `list_relationships?trench_uuid=eq.${currData?.uuid}`;
      break;
    case 'context':
      getReq = `list_relationships?or=(parent_uuid.eq.${currData?.uuid},child_uuid.eq.${currData?.uuid})`;
      break;
    default:
      getReq = 'list_relationships';
  }

  useEffect(() => {
    if (rels.length > 0) {
      const updateData = rels.map(rel => {
        const {
          parent,
          parent_type,
          child,
          child_type,
          label_active,
          label_passive,
          trench,
          trench_uuid,
          created_at,
          ...rest } = rel;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          relationship_type: relationship_type,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [rels]);

  useEffect(() => {
    if (currData){
      const getData = async () => {
        setLoading(true);
        const data = await makeRequest('get', getReq, {}, {});
        setRels(data);
        setLoading(false);
      };
      getData();
      console.log("Relationships loaded.");
    }
  }, [currData]);

  const columns = [
    {
      field: 'parent_uuid',
      headerName: 'Parent',
      flex: 1,
      editable: true,
      renderCell: (params) => {
        const match = contexts.find(option => option.value === params.value);
        return match ? match.label : params.value;
      },
      renderEditCell: (params) => {
        return (
          <Autocomplete
            style={{ flex: 1 }}
            id='parent_uuid'
            options={contexts}
            getOptionLabel={(option) => option.label}
            isOptionEqualToValue={(option, value) => option.value === value.value}
            value={contexts.find(option => option.value === params.value) || null}
            onChange={(event, newValue) => {
              params.api.setEditCellValue({ id: params.id, field: params.field, value: newValue?.value || null });
            }}
            renderInput={(params) => <TextField {...params} />}
            renderOption={(props, option) => <li {...props} key={option.value}>{option.label}</li>}

          />
        );
      },
    },
    {
      field: 'child_uuid',
      headerName: 'Child',
      flex: 1, 
      editable: true,
      renderCell: (params) => {
        const match = contexts.find(option => option.value === params.value);
        return match ? match.label : params.value;
      },
      renderEditCell: (params) => {
        return (
          <Autocomplete
            style={{ flex: 1 }}
            options={contexts}
            getOptionLabel={(option) => option.label || ''}
            isOptionEqualToValue={(option, value) => option.value === value.value}
            value={contexts.find(option => option.value === params.value) || null}
            onChange={(event, newValue) => {
              params.api.setEditCellValue({ id: params.id, field: params.field, value: newValue?.value || null });
            }}
            renderInput={(params) => <TextField {...params} />}
            renderOption={(props, option) => <li {...props} key={option.value}>{option.label}</li>}
          />
        );
      },
    },
    {
      field: 'relation_uuid',
      headerName: 'Relationship',
      flex: 1, 
      editable: true,
      renderCell: (params) => {
        const match = relations.find(option => option.value === params.value);
        return match ? match.label : params.value;
      },
      renderEditCell: (params) => {
        return (
          <Autocomplete
            style={{ flex: 1 }}
            options={relations}
            getOptionLabel={(option) => option.label || ''}
            isOptionEqualToValue={(option, value) => option.value === value.value}
            value={relations.find(option => option.value === params.value) || null}
            onChange={(event, newValue) => {
              params.api.setEditCellValue({ id: params.id, field: params.field, value: newValue?.value || null });
            }}
            renderInput={(params) => <TextField {...params} />}
            renderOption={(props, option) => <li {...props} key={option.value}>{option.label}</li>}
          />
        );
      },
    }
  ];

  if (!currData) {
    return (
      <ScrollSheet id="rel">
        <Typography variant="h6" component="div" sx={{ textAlign: 'center', padding: 2 }}>
          No entry loaded.
        </Typography>
      </ScrollSheet>
    );
  }

  return (
    <>
     <div className="thirtyheight" id="rel">
      <RelationshipGraph rels={rels} currUUID={currData?.uuid || ''} />
     </div>
     <div className="halfheight" id="reltable" style={{overflow:"auto"}}>
      <EditTable
        columns={columns}
        rows={rels}
        setRows={setRels}
        setRowsForDeletion={setRowsForDeletion}
        handleSave={() => handleSave({
          rowsForUpdate,
          setRowsForDeletion,
          rowsForDeletion,
          endpoint: 'edit_relationships'
        })}
      />
     </div>
    </>
  );
};

export const ViewRelationships = ({ currData, parent: relationship_type }) => {
  console.log("Render View Relationship Sheet");
  console.log(currData?.uuid)
  const [rels, setRels] = useState([]);
  const [loading, setLoading] = useState(false);

  // Resolve which uuid to scope the relationship query to. For bags and
  // finds we follow the link to the parent ASU/context — relationships
  // are recorded between contexts (incl. ASUs), not between bags or
  // finds directly. If that link is missing, we deliberately skip the
  // request rather than fall back to fetching every relationship.
  let getReq = null;
  let scopeUuid = null;
  switch (relationship_type) {
    case 'trench':
      scopeUuid = currData?.uuid;
      if (scopeUuid) getReq = `list_relationships?trench_uuid=eq.${scopeUuid}`;
      break;
    case 'context':
      scopeUuid = currData?.uuid;
      if (scopeUuid) getReq = `list_relationships?or=(parent_uuid.eq.${scopeUuid},child_uuid.eq.${scopeUuid})`;
      break;
    case 'bag':
      scopeUuid = currData?.asu || currData?.context;
      if (scopeUuid) getReq = `list_relationships?or=(parent_uuid.eq.${scopeUuid},child_uuid.eq.${scopeUuid})`;
      break;
    case 'find':
      scopeUuid = currData?.asu || currData?.context_uuid || currData?.context;
      if (scopeUuid) getReq = `list_relationships?or=(parent_uuid.eq.${scopeUuid},child_uuid.eq.${scopeUuid})`;
      break;
    default:
      getReq = null;
  }

  useEffect(() => {
    if (!currData || !getReq) {
      setRels([]);
      return;
    }
    const getData = async () => {
      setLoading(true);
      const data = await makeRequest('get', getReq, {}, {});
      setRels(data);
      setLoading(false);
    };
    getData();
    console.log("Relationships loaded.");
  }, [currData, getReq]);

  if (!currData) {
    return (
      <ScrollSheet id="rel">
        <Typography variant="h6" component="div" sx={{ textAlign: 'center', padding: 2 }}>
          No entry loaded.
        </Typography>
      </ScrollSheet>
    );
  }

  if (!scopeUuid) {
    return (
      <ScrollSheet id="rel">
        <Typography variant="h6" component="div" sx={{ textAlign: 'center', padding: 2 }}>
          No linked context — no relationships to show.
        </Typography>
      </ScrollSheet>
    );
  }

  return (
    <ScrollSheet id="rel" scrollable>
      <RelationshipGraph rels={rels} currUUID={scopeUuid} />
    </ScrollSheet>
  );
};
