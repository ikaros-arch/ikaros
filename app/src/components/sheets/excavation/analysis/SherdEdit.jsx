import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';

import Grid from '@mui/material/Grid';
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import CardActionArea from '@mui/material/CardActionArea';
import AddIcon from '@mui/icons-material/Add';
import Typography from '@mui/material/Typography';

import { useTableSave } from '@/hooks/useTableSave';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { EditTable } from 'components/layout/Table';
import { colDef, standardColDef, multiEditColDef } from '@/helpers/renderers';
import { ScrollSheet } from 'components/layout/Sheets';


export const SherdEditTable = () => {
  console.log("Render SherdEditTable");
  const currData = useStore(state => state.currBag);
  const terms = useStore(state => state.terms);
  const [query, setQuery] = useState(null);
  const { loadAllData } = useDataLoader();
  const activeActor = useStore(state => state.activeActor);
  const [sherdObjects, setSherdObjects] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);

  const navigate = useNavigate();
  const handleSave = useTableSave();

  const selectFields = [
    'uuid',
    'pot_fabric',
    'pot_fabric_subtype',
    'pot_shape_sherd',
    'pot_decoration',
    'pot_surface',
    'description',
    'updated_at',
    'updated_by',
    'parent',
  ];

  useEffect(() => {
    if (currData && currData.uuid) {
      const selectQuery = selectFields.join(',');
      setQuery(`edit_object_pottery?parent=eq.${currData.uuid}&select=${selectQuery}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setSherdObjects);
    }
  }, [query]);

  useEffect(() => {
    if (sherdObjects.length > 0) {
      const updateData = sherdObjects.map(row => {
        const { ...rest } = row;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          parent: currData.uuid,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [sherdObjects]);


  const columns = [
    colDef.uuid,
    {
      field: 'pot_fabric',
      headerName: 'Fabric',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.pot_fabric
    },
    {
      field: 'pot_fabric_subtype',
      headerName: 'Sub-Fabric',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.pot_fabric_subtype
    },
    {
      field: 'pot_shape_sherd',
      headerName: 'Shape',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.pot_shape_sherd
    },
    multiEditColDef('pot_decoration', terms?.pot_decoration, 'Decoration', 3),
    multiEditColDef('pot_surface', terms?.pot_surface, 'Surface Treatment', 3),
    standardColDef('description', 'Description', 3, true),
  ];

  return (
    <ScrollSheet id="table" heading={"Pottery Objects"} scrollable>
      <Grid container spacing={2} >
        <Grid size={{ xs: 12 }} >
          <Card>
            <CardActionArea>
              <CardContent onClick={() => navigate('/Analysis/Pottery/Bulk')}>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Bulk Analyse Pottery
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }} >
          <EditTable
            columns={columns}
            rows={sherdObjects}
            setRows={setSherdObjects}
            setRowsForDeletion={setRowsForDeletion}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: 'edit_object_pottery'
            })}
          />
        </Grid>
      </Grid>
    </ScrollSheet>
  );
};

export default SherdEditTable;