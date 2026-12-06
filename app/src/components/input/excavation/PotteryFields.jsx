import React, { useState, useEffect } from 'react';
import { Button, TextField, Box, Typography } from '@mui/material';
import Grid from '@mui/material/Grid';
import Autocomplete from '@mui/material/Autocomplete';
import Divider from '@mui/material/Divider';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import { v4 as uuidv4 } from 'uuid';


import { formatISO } from 'date-fns';
import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { EditTable } from 'components/layout/Table';
import { colDef, standardColDef, multiEditColDef } from '@/helpers/renderers';


import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputText,
  InputInteger,
  InputDecimal,
  SingleSelect,
} from 'components/input/InputFields';
import { 
  handleInputChange,
} from 'helpers/buttonActions';

export const AnalysisFields = ({ currData, setCurrData }) => {
  console.log("Render AnalysisFields")
  const terms = useStore(state => state.terms);
  const [currentObjects, setCurrentObjects] = useState(null);
  const [analysisLevel, setAnalysisLevel] = useState('');
  const [query, setQuery] = useState(null);
  const { loadAllData } = useDataLoader();

  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [loading, setLoading] = useState(false);


  const [potteryData, setPotteryData] = useState([]);
  const [sherdObjects, setSherdObjects] = useState([]);
  const [inputValues, setInputValues] = useState({
    currentFabric: '',
    currentSubFabric: {},
    currentShape: {},
    currentDecoration: {},
    sherdCount: {},
  });

  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`edit_object_pottery?parent=eq.${currData.uuid}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setSherdObjects);
    }
  }, [query]);

  useEffect(() => {
    console.log('InputValues:', inputValues);
    console.log('Pottery data:', potteryData);
    console.log('Sherd objects:', sherdObjects);
  }, [potteryData, sherdObjects]);

  useEffect(() => {
    if (currData?.object_count) {
      // Create sherdObjects for the total number of object_count
      const initialSherdObjects = Array.from({ length: currData.object_count }, () => ({
        uuid: uuidv4(), // Generate a unique ID for each sherd
        pot_fabric: null,
        pot_fabric_subtype: null,
        pot_shape_sherd: null,
        pot_decoration: null,
        pot_surface: null,
        size_sherd: null,
        description: null,
        status: null,
      }));
      setSherdObjects(initialSherdObjects);
      console.log('Initialized sherdObjects:', initialSherdObjects);
    }
  }, [currData?.object_count]);

  const handleLocalInputChange = (e, key, parentKey = null) => {
    if (parentKey) {
      setInputValues({
        ...inputValues,
        [parentKey]: {
          ...inputValues[parentKey],
          [key]: e.target.value,
        },
      });
    } else {
      setInputValues({
        ...inputValues,
        [key]: e.target.value,
      });
    }
  };
  const handleLocalInputChangeSingle = (newValue, key, parentKey = null) => {
    console.log('New value:', newValue);
    console.log('Key:', key);
    console.log('Parent key:', parentKey);
    if (parentKey) {
      setInputValues({
        ...inputValues,
        [parentKey]: {
          ...inputValues[parentKey],
          [key]: newValue,
        },
      });
    } else {
      setInputValues({
        ...inputValues,
        [key]: newValue,
      });
    }
  };

  const handleLocalInputChangeMultiple = (newValue, key, parentKey = null) => {
    console.log('New value:', newValue);
    console.log('Key:', key);
    console.log('Parent key:', parentKey);
  
    if (parentKey) {
      setInputValues((prevState) => ({
        ...prevState,
        [parentKey]: {
          ...prevState[parentKey],
          [key]: Array.isArray(newValue) ? newValue : [newValue], // Ensure it's an array
        },
      }));
    } else {
      setInputValues((prevState) => ({
        ...prevState,
        [key]: Array.isArray(newValue) ? newValue : [newValue], // Ensure it's an array
      }));
    }
  };

  const handleAddItem = (type, fabric, subFabric = null, shape = null) => {
    const key =
      type === 'fabric'
        ? 'fabric'
        : type === 'sub-fabric'
        ? `${fabric}`
        : type === 'shape'
        ? `${fabric}-${subFabric}`
        : `${fabric}-${subFabric}-${shape}`;
    const currentValue =
      type === 'fabric'
        ? inputValues.currentFabric
        : type === 'sub-fabric'
        ? inputValues.currentSubFabric[fabric]
        : type === 'shape'
        ? inputValues.currentShape[`${fabric}-${subFabric}`]
        : inputValues.currentDecoration[key];
    const currentCount = parseInt(inputValues.sherdCount[key], 10);
  
    if (type === 'fabric') {
      const totalFabrics = potteryData.reduce((sum, fabric) => sum + fabric.count, 0);
      if (totalFabrics + currentCount > currData.object_count) {
        alert('Total number of fabrics exceeds the total count of the bag.');
        return;
      }
    } else if (type === 'sub-fabric') {
      const fabricData = potteryData.find(f => f.fabric === fabric);
      const totalSubFabrics = fabricData.subFabrics?.reduce((sum, subFabric) => sum + subFabric.count, 0) || 0;
      if (totalSubFabrics + currentCount > fabricData.count) {
        alert('Total number of sub-fabrics exceeds the number of sherds for this fabric.');
        return;
      }
    } else if (type === 'shape') {
      const fabricData = potteryData.find(f => f.fabric === fabric);
      const subFabricData = fabricData.subFabrics?.find(sf => sf.subFabric === subFabric);
      const totalShapes = subFabricData?.shapes.reduce((sum, shape) => sum + shape.count, 0) || 0;
      if (totalShapes + currentCount > subFabricData.count) {
        alert('Total number of shapes exceeds the number of sherds for this sub-fabric.');
        return;
      }
    } else if (type === 'decoration') {
      const fabricData = potteryData.find(f => f.fabric === fabric);
      const subFabricData = fabricData.subFabrics?.find(sf => sf.subFabric === subFabric);
      const shapeData = subFabricData?.shapes.find(s => s.shape === shape);
      const totalDecorations = shapeData?.decorations.reduce((sum, decoration) => sum + decoration.count, 0) || 0;
      if (totalDecorations + currentCount > shapeData.count) {
        alert('Total number of decorations exceeds the number of sherds for this shape.');
        return;
      }
    }
  
    let remainingSherdCount = currentCount;
    const updatedSherds = sherdObjects.map(sherd => {
      if (
        (type === 'fabric' && !sherd.pot_fabric && remainingSherdCount > 0) ||
        (type === 'sub-fabric' && sherd.pot_fabric === fabric && !sherd.pot_fabric_subtype && remainingSherdCount > 0) ||
        (type === 'shape' && sherd.pot_fabric === fabric && sherd.pot_fabric_subtype === subFabric && !sherd.pot_shape_sherd && remainingSherdCount > 0) ||
        (type === 'decoration' && sherd.pot_fabric === fabric && sherd.pot_fabric_subtype === subFabric && sherd.pot_shape_sherd === shape && !sherd.pot_decoration && remainingSherdCount > 0)
      ) {
        if (type === 'fabric') sherd.pot_fabric = currentValue;
        if (type === 'sub-fabric') sherd.pot_fabric_subtype = currentValue;
        if (type === 'shape') sherd.pot_shape_sherd = currentValue;
        if (type === 'decoration') sherd.pot_decoration = currentValue;
        remainingSherdCount--;
      }
      return sherd;
    });
  
    setSherdObjects(updatedSherds);
  
    if (type === 'fabric') {
      setPotteryData([
        ...potteryData,
        { fabric: currentValue, count: currentCount, subFabrics: [] },
      ]);
    } else if (type === 'sub-fabric') {
      setPotteryData(potteryData.map(f => {
        if (f.fabric === fabric) {
          return {
            ...f,
            subFabrics: [
              ...(f.subFabrics || []),
              { subFabric: currentValue, count: currentCount, shapes: [] },
            ],
          };
        }
        return f;
      }));
    } else if (type === 'shape') {
      setPotteryData(potteryData.map(f => {
        if (f.fabric === fabric) {
          return {
            ...f,
            subFabrics: f.subFabrics.map(sf => {
              if (sf.subFabric === subFabric) {
                return {
                  ...sf,
                  shapes: [...sf.shapes, { shape: currentValue, count: currentCount, decorations: [] }],
                };
              }
              return sf;
            }),
          };
        }
        return f;
      }));
    } else if (type === 'decoration') {
      setPotteryData(potteryData.map(f => {
        if (f.fabric === fabric) {
          return {
            ...f,
            subFabrics: f.subFabrics.map(sf => {
              if (sf.subFabric === subFabric) {
                return {
                  ...sf,
                  shapes: sf.shapes.map(s => {
                    if (s.shape === shape) {
                      return {
                        ...s,
                        decorations: [...s.decorations, { decoration: currentValue, count: currentCount }],
                      };
                    }
                    return s;
                  }),
                };
              }
              return sf;
            }),
          };
        }
        return f;
      }));
    }
  
    setInputValues({
      ...inputValues,
      [type === 'fabric'
        ? 'currentFabric'
        : type === 'sub-fabric'
        ? 'currentSubFabric'
        : type === 'shape'
        ? 'currentShape'
        : 'currentDecoration']: {
        ...inputValues[
          type === 'fabric'
            ? 'currentFabric'
            : type === 'sub-fabric'
            ? 'currentSubFabric'
            : type === 'shape'
            ? 'currentShape'
            : 'currentDecoration'
        ],
        [key]: '',
      },
      sherdCount: { ...inputValues.sherdCount, [key]: 0 },
    });
  };

  const handleSubmit = async () => {
    try {
      console.log('Pottery data:', potteryData);
      console.log('Sherd objects:', sherdObjects);

      alert('Data submitted successfully');
    } catch (error) {
      console.error('Error submitting data:', error);
      alert('Error submitting data');
    }
  };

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
    {
      field: 'status',
      headerName: 'Status',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.find_status
    },
  ];

    const handleSave = async () => {
      console.log('Saving Objects');
      try {
        const updateData = sherdObjects.map(sherd => {
          const {  ...rest } = sherd;
          return {
            ...rest,
            parent: currData.uuid,
            updated_at: formatISO(new Date()),
            updated_by: activeActor?.uuid || null
          };
        });
  
        const updatedRow = await makeRequest(
          'POST', 
          `edit_object_pottery?on_conflict=uuid`,
          updateData, 
          "Prefer: resolution=merge-duplicates,return=representation"
        );
        console.log('Data updated: ', updatedRow);
        if (rowsForDeletion && rowsForDeletion.length > 0) {
          console.log(`Rows for deletion: ${rowsForDeletion}`);
          let numberDeletions = rowsForDeletion.length;
          const deletedRows = await makeRequest('DELETE', `edit_object_pottery?uuid=eq(any).{${rowsForDeletion}}&limit=${numberDeletions}&order=uuid`, '{}', { Prefer: "return=representation" });
          console.log(`${numberDeletions} row(s) deleted: ${deletedRows}`);
          setRowsForDeletion([]);
        }
        setSnackbarData ({
          "actionType": "save",
          "messageType": "success",
          "messageText": "Objects updated."
        });
      } catch (error) {
        console.log('Error saving data: ', error);
        setSnackbarData ({
          "actionType": "save",
          "messageType": "error",
          "messageText": "Save failed: \n\n" + error.message + " \n " + error.response?.data.message
        });
      }
      setSnackbarOpen(true)
    };

  return (
    <DataSubEntry heading={"Pottery Sorting"} helpPage="Recording Guide/Finds and Samples Recording">
      <Grid
        container
        size={{ xs: 12, }}
        sx={{
          alignItems: "flex-start",
        }}
      >
        <Grid size={{ xs: 12, lg: 4 }}>
          <InputInteger
            name="object_count"
            label="Total sherds in bag"
            value={currData?.object_count}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            min={0}
            toolTip='The total number of sherds in the bag.'
          />
        </Grid>

      {currData && currData.object_count && (
        <Grid
          container
          size={{ xs: 12, lg: 8 }}
          sx={{
            alignItems: "flex-start",
          }}
        >
          <Grid size={{ xs: 12 }}>
            <SingleSelect
              name="currentFabric"
              label="Fabric"
              currData={inputValues}
              setCurrData={setInputValues}
              options={terms.pot_fabric}
              optionLabel="label"
              optionValue="value"
            />
          </Grid>
          <Grid size={{ xs: 12 }}>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 2
              }}>
              <InputInteger
                name="sherdCount"
                label="Sherd Count"
                value={inputValues.sherdCount['fabric']}
                onBlur={(data) => handleLocalInputChange(data, 'fabric', 'sherdCount')}
                min={0}
                toolTip={`The number of sherds in the selected fabric.`}
              />
              <Button onClick={() => handleAddItem('fabric')}>Add Fabric</Button>
            </Box>
          </Grid>
          <Grid size={{ xs: 12 }}>
            <Typography variant="body1">
              {sherdObjects.filter(sherd => sherd.pot_fabric !== null).length} assigned of {sherdObjects.length} total sherds
            </Typography>
          </Grid>
        </Grid>
      )}
      </Grid>
      <Grid container 
        size={{ xs: 12 }}
        sx={{
          alignItems: "flex-start",
        }}
      >
      {potteryData.map((fabric, index) => {
        // Calculate the number of assigned sub-fabrics for this fabric
        const assignedSubFabricsForFabric = fabric.subFabrics?.reduce((sum, subFabric) => sum + subFabric.count, 0) || 0;

        return (
          <React.Fragment key={index}>
            <Grid
              container
              size={{ xs: 12 }}
              sx={{
                alignItems: "flex-start",
              }}
            >
              <Grid size={{ xs: 12, lg: 4 }}>
                <Typography variant="body1">
                  {terms.pot_fabric.find(option => option.value === fabric?.fabric)?.label || fabric.fabric} ({assignedSubFabricsForFabric} of {fabric.count})
                </Typography>
              </Grid>
              <Grid container size={{ xs: 12, lg: 8 }}>
                <Grid size={{ xs: 12 }}>
                  <Autocomplete
                    style={{ flex: 1 }}
                    id={"currentSubFabric" + index}
                    options={terms.pot_fabric_subtype}
                    getOptionLabel={(option) => option["label"]}
                    isOptionEqualToValue={(option, value) => option["value"] === value["value"]}
                    value={inputValues.currentSubFabric[fabric.fabric]}
                    onChange={(event, newValue) =>
                      handleLocalInputChangeSingle(newValue.value, fabric.fabric, 'currentSubFabric')
                    }
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Sub-Fabric"
                      />
                    )}
                    renderOption={(props, option) => (
                      <li {...props} key={option["value"]}>
                        {option["label"]}
                      </li>
                    )}
                  />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 2
                    }}>
                    <InputInteger
                      name="sherdCount"
                      label="Sherd Count"
                      value={inputValues.sherdCount[fabric.fabric]}
                      onBlur={(data) => handleLocalInputChange(data, fabric.fabric, 'sherdCount')}
                      min={0}
                      toolTip="The number of sherds in the selected sub-fabric."
                    />
                    <Button onClick={() => handleAddItem('sub-fabric', fabric.fabric)}>Add Sub-Fabric</Button>
                  </Box>
                </Grid>
              </Grid>
            </Grid>
            <Grid container size={{ xs: 12 }}>
              {fabric.subFabrics?.map((subFabric, subFabricIndex) => {
                // Calculate the number of assigned shapes for this sub-fabric
                const assignedShapesForSubFabric = subFabric.shapes.reduce((sum, shape) => sum + shape.count, 0);

                return (
                  <Grid container size={{ xs: 12 }} key={subFabricIndex}>
                    <Grid container size={{ xs: 12 }} sx={{
                      alignItems: "flex-start"
                    }} >
                    <Grid size={{ xs: 12, lg: 1 }}>
                      </Grid>                      
                      <Grid size={{ xs: 12, lg: 4 }}>
                        <Typography variant="body1">
                          {terms.pot_fabric_subtype.find(option => option.value === subFabric.subFabric)?.label || subFabric.subFabric} ({assignedShapesForSubFabric} of {subFabric.count})
                        </Typography>
                      </Grid>
                      <Grid container size={{ xs: 12, lg: 7 }}>
                        <Grid size={{ xs: 12 }}>
                          <Autocomplete
                            style={{ flex: 1 }}
                            id={"currentShape" + subFabricIndex}
                            options={terms.pot_shape_sherd}
                            getOptionLabel={(option) => option["label"]}
                            isOptionEqualToValue={(option, value) => option["value"] === value["value"]}
                            value={inputValues.currentShape[`${fabric.fabric}-${subFabric.subFabric}`]}
                            onChange={(event, newValue) =>
                              handleLocalInputChangeSingle(newValue.value, `${fabric.fabric}-${subFabric.subFabric}`, 'currentShape')
                            }
                            renderInput={(params) => (
                              <TextField
                                {...params}
                                label="Shape"
                              />
                            )}
                            renderOption={(props, option) => (
                              <li {...props} key={option["value"]}>
                                {option["label"]}
                              </li>
                            )}
                          />
                        </Grid>
                        <Grid size={{ xs: 12 }}>
                          <Box
                            sx={{
                              display: "flex",
                              alignItems: "center",
                              gap: 2
                            }}>
                            <InputInteger
                              name="sherdCount"
                              label="Sherd Count"
                              value={inputValues.sherdCount[`${fabric.fabric}-${subFabric.subFabric}`]}
                              onBlur={(data) => handleLocalInputChange(data, `${fabric.fabric}-${subFabric.subFabric}`, 'sherdCount')}
                              min={0}
                              toolTip="The number of sherds in the selected shape."
                            />
                            <Button onClick={() => handleAddItem('shape', fabric.fabric, subFabric.subFabric)}>Add Shape</Button>
                          </Box>
                        </Grid>
                      </Grid>
                    </Grid>
                    <Grid container size={{ xs: 12 }} >
                      <List disablePadding>
                      {subFabric.shapes.map((shape, shapeIndex) => {
                        // Calculate the number of assigned decorations for this shape
                        const assignedDecorationsForShape = shape.decorations.reduce((sum, decoration) => sum + decoration.count, 0);

                        return (
                          <Grid container size={{ xs: 12 }} key={shapeIndex}>
                            <Grid container size={{ xs: 12 }} sx={{
                              alignItems: "flex-start"
                            }}>
                              <Grid size={{ xs: 12, lg: 2 }}>
                              </Grid>
                              <Grid size={{ xs: 12, lg: 4 }}>
                                <Typography variant="body1">
                                  {terms.pot_shape_sherd.find(option => option.value === shape.shape)?.label || shape.shape} ({assignedDecorationsForShape} of {shape.count})
                                </Typography>
                              </Grid>
                              <Grid container size={{ xs: 12, lg: 6 }}>
                                <Grid size={{ xs: 12 }}>
                                  <Autocomplete
                                    multiple
                                    style={{ flex: 1 }}
                                    id={"currentDecoration" + shapeIndex}
                                    options={terms.pot_decoration}
                                    getOptionLabel={(option) => option["label"]}
                                    isOptionEqualToValue={(option, value) => option["value"] === value["value"]}
                                    value={
                                      inputValues.currentDecoration[`${fabric.fabric}-${subFabric.subFabric}-${shape.shape}`]
                                        ? terms.pot_decoration.filter(option =>
                                            inputValues.currentDecoration[`${fabric.fabric}-${subFabric.subFabric}-${shape.shape}`].includes(option["value"])
                                          )
                                        : []
                                    }
                                    onChange={(event, newValue) =>
                                      handleLocalInputChangeMultiple(
                                        newValue.map(option => option.value),
                                        `${fabric.fabric}-${subFabric.subFabric}-${shape.shape}`,
                                        'currentDecoration'
                                      )
                                    }
                                    renderInput={(params) => (
                                      <TextField
                                        {...params}
                                        label="Decoration"
                                      />
                                    )}
                                    renderOption={(props, option) => (
                                      <li {...props} key={option["value"]}>
                                        {option["label"]}
                                      </li>
                                    )}
                                  />
                                </Grid>
                                <Grid size={{ xs: 12 }}>
                                  <Box
                                    sx={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 2
                                    }}>
                                    <InputInteger
                                      name="sherdCount"
                                      label="Sherd Count"
                                      value={inputValues.sherdCount[`${fabric.fabric}-${subFabric.subFabric}-${shape.shape}`]}
                                      onBlur={(data) =>
                                        handleLocalInputChange(data, `${fabric.fabric}-${subFabric.subFabric}-${shape.shape}`, 'sherdCount')
                                      }
                                      min={0}
                                      toolTip="The number of sherds with the selected decoration."
                                    />
                                    <Button onClick={() => handleAddItem('decoration', fabric.fabric, subFabric.subFabric, shape.shape)}>
                                      Add Decoration
                                    </Button>
                                  </Box>
                                </Grid>
                              </Grid>
                            </Grid>
                            <Grid container size={{ xs: 12 }}>
                              <List disablePadding>
                                {shape.decorations.map((decoration, decorationIndex) => (
                                  <ListItem key={decorationIndex} >
                                    <ListItemText
                                      primary={
                                        decoration.decoration
                                          .map(value => terms.pot_decoration.find(option => option.value === value)?.label || value)
                                          .join(', ') // Join the labels with a comma
                                      }
                                      secondary={`${decoration.count} sherd(s)`}
                                    />
                                  </ListItem>
                                ))}
                              </List>
                            </Grid>
                          </Grid>
                        );
                      })}
                      </List>
                    </Grid>
                  </Grid>
                );
              })}
            </Grid>
            <Grid size={{ xs: 12 }}>
              <Divider sx={{ margin: 2 }} />
            </Grid>
          </React.Fragment>
        );
      })}
    </Grid>
      <Grid size={{ xs: 12, xl: 12 }}>
        <h6>Current Objects</h6>
        <EditTable 
          columns={columns}
          rows={sherdObjects}
          setRows={setSherdObjects}
          setRowsForDeletion={setRowsForDeletion}
          handleSave={handleSave}
        />
      </Grid>
    </DataSubEntry>
  );
};

export function BagdetailFields({ currData, setCurrData }) {
  const [totalWeight, setTotalWeight] = useState(0);

  useEffect(() => {
    if (currData.weight) {
      const calcTotal = Object.values(currData.weight).reduce((acc, weight) => acc + (weight || 0), 0);
      setTotalWeight(calcTotal);
    } else {
      setTotalWeight(0);
    }
  }, [currData.weight]);

  return (
    <DataSubEntry heading="Pottery Bag Details">
      <Grid size={{ xs: 12 }}>
        <InputInteger
          name="object_count"
          label="Total sherds in bag"
          value={currData?.object_count}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip='The total number of sherds in the bag.'
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <InputDecimal
          name="weight.fine"
          label="Weight, fine"
          value={currData?.weight?.fine || ''}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="g"
          toolTip="Weight of fine pottery (grams)."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <InputDecimal
          name="weight.medium"
          label="Weight, medium"
          value={currData?.weight?.medium || ''}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="g"
          toolTip="Weight of medium pottery (grams)."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4}}>
        <InputDecimal
          name="weight.coarse"
          label="Weight, coarse"
          value={currData?.weight?.coarse || ''}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="g"
          toolTip="Weight of coarse pottery (grams)."
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <Typography variant="body1">
          Total Weight: {totalWeight} g
        </Typography>
      </Grid>
    </DataSubEntry>
  );
};

export function ObjectDetailFields({ currData, setCurrData }) {
  const [totalWeight, setTotalWeight] = useState(0);

  useEffect(() => {
    if (currData.weight) {
      const calcTotal = Object.values(currData.weight).reduce((acc, weight) => acc + (weight || 0), 0);
      setTotalWeight(calcTotal);
    }
  }, [currData.weight]);

  return (
    <DataSubEntry heading="Pottery Bag Details">
      <Grid size={{ xs: 12 }}>
        <InputInteger
          name="object_count"
          label="Total sherds in bag"
          value={currData?.object_count}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip='The total number of sherds in the bag.'
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <InputDecimal
          name="weight.fine"
          label="Weight, fine"
          value={currData?.weight?.fine || ''}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="g"
          toolTip="Weight of fine pottery (grams)."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <InputDecimal
          name="weight.medium"
          label="Weight, medium"
          value={currData?.weight?.medium || ''}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="g"
          toolTip="Weight of medium pottery (grams)."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 4}}>
        <InputDecimal
          name="weight.coarse"
          label="Weight, coarse"
          value={currData?.weight?.coarse || ''}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="g"
          toolTip="Weight of coarse pottery (grams)."
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <Typography variant="body1">
          Total Weight: {totalWeight} g
        </Typography>
      </Grid>
    </DataSubEntry>
  );
};
