import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

import { Button, TextField, Box, Typography } from '@mui/material';
import Grid from '@mui/material/Grid';
import Autocomplete from '@mui/material/Autocomplete';
import Divider from '@mui/material/Divider';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import IconButton from '@mui/material/IconButton';
import DeleteIcon from '@mui/icons-material/Delete';

import { v4 as uuidv4 } from 'uuid';

import { formatISO } from 'date-fns';
import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { EditTable } from 'components/layout/Table';
import { colDef, standardColDef, multiEditColDef } from '@/helpers/renderers';
import { SubHeading } from 'components/layout/Sheets'
import FullScreenStepper from 'components/FullScreenStepper';
import {
  InputText,
  InputInteger,
  SingleSelect,
} from 'components/input/InputFields';

export const BulkAnalysis = ({ parent, parentId }) => {
  console.log("Render AnalysisFields")
  const terms = useStore(state => state.terms);
  const currData = useStore(state => state.currBag);
  const setCurrData = useStore(state => state.setCurrBag);

  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);
  const navigate = useNavigate();

  // Use zustand store for pottery analysis states
  const potteryData = useStore(state => state.bulkPotteryData);
  const setPotteryData = useStore(state => state.setBulkPotteryData);
  const sherdObjects = useStore(state => state.bulkSherdObjects);
  const setSherdObjects = useStore(state => state.setBulkSherdObjects);
  const inputValues = useStore(state => state.bulkInputValues);
  const setInputValues = useStore(state => state.setBulkInputValues);

  // For tracking which fabric bulk is pending deletion
  const [pendingDeleteFabric, setPendingDeleteFabric] = useState(null);

  // Dialog state for custom warnings
  const [warningDialog, setWarningDialog] = useState({ open: false, message: '' });

  // Function to show a warning dialog instead of alert
  const showWarningDialog = (message) => {
    setWarningDialog({ open: true, message });
  };

//  useEffect(() => {
//    setSnackbarData ({
//      "actionType": "save",
//      "messageType": "warning",
//      "messageText": "Update 15 May: \n\n Total bag count is no longer needed. \n Add fabrics instead to create sherds."
//    });
//
//    setSnackbarOpen(true)
//  }, []);

  // Handler to trigger delete confirmation for a fabric bulk
  const handleDeleteFabricBulk = (fabricValue) => {
    setPendingDeleteFabric(fabricValue);
  };

  // Confirm and apply deletion of a fabric bulk
  const handleConfirmDeleteFabricBulk = () => {
    if (!pendingDeleteFabric) return;
    // Remove potteryData entry for this fabric
    setPotteryData(potteryData.filter(f => f.fabric !== pendingDeleteFabric));
    // Remove sherdObjects for this fabric
    setSherdObjects(prev =>
      prev.filter(sherd => sherd.pot_fabric !== pendingDeleteFabric)
    );
    setPendingDeleteFabric(null);
  };

  useEffect(() => {
    console.log('Input values changed:', inputValues);
  }, [inputValues]);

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
    console.log('Input values:', inputValues);
  
    if (parentKey) {
      const tempValues = {
        ...inputValues,
        [parentKey]: {
          ...inputValues[parentKey],
          [key]: Array.isArray(newValue) ? newValue : [newValue],
        },
      }
      console.log('Temp values:', tempValues);

      setInputValues(tempValues);
    } else {
      const tempValues = {
        ...inputValues,
        [key]: Array.isArray(newValue) ? newValue : [newValue], // Ensure it's an array
      };
      setInputValues(tempValues);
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
  
    if (!currentValue || !currentCount || currentCount < 1) {
      showWarningDialog(`Please select a ${type} and enter a valid count.`);
      return;
    }

    if (type === 'fabric') {
      // Instead of just updating potteryData, also create sherd records
      // Add potteryData entry as before
      setPotteryData([
        ...potteryData,
        { fabric: currentValue, count: currentCount, subFabrics: [] },
      ]);
      // Add sherdObjects with pre-populated fabric
      setSherdObjects(prevSherds => [
        ...prevSherds,
        ...Array.from({ length: currentCount }, () => ({
          uuid: uuidv4(),
          pot_fabric: currentValue,
          pot_fabric_subtype: null,
          pot_shape_sherd: null,
          pot_decoration: null,
          pot_surface: null,
          description: null,
        }))
      ]);
    } else if (type === 'sub-fabric') {
      const fabricData = potteryData.find(f => f.fabric === fabric);
      const totalSubFabrics = fabricData.subFabrics?.reduce((sum, subFabric) => sum + subFabric.count, 0) || 0;
      if (totalSubFabrics + currentCount > fabricData.count) {
        showWarningDialog('Total number of sub-fabrics exceeds the number of sherds for this fabric.');
        return;
      }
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
      // Assign sub-fabric to sherds with matching fabric and no sub-fabric
      let remainingSherdCount = currentCount;
      const updatedSherds = sherdObjects.map(sherd => {
        if (
          sherd.pot_fabric === fabric &&
          !sherd.pot_fabric_subtype &&
          remainingSherdCount > 0
        ) {
          sherd.pot_fabric_subtype = currentValue;
          remainingSherdCount--;
        }
        return sherd;
      });
      setSherdObjects(updatedSherds);
    } else if (type === 'shape') {
      const fabricData = potteryData.find(f => f.fabric === fabric);
      const subFabricData = fabricData.subFabrics?.find(sf => sf.subFabric === subFabric);
      const totalShapes = subFabricData?.shapes.reduce((sum, shape) => sum + shape.count, 0) || 0;

      if (totalShapes + currentCount > subFabricData.count) {
        showWarningDialog('Total number of shapes exceeds the number of sherds for this sub-fabric.');
        return;
      }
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
      // Assign shape to sherds with matching fabric and sub-fabric and no shape
      let remainingSherdCount = currentCount;
      const updatedSherds = sherdObjects.map(sherd => {
        if (
          sherd.pot_fabric === fabric &&
          sherd.pot_fabric_subtype === subFabric &&
          !sherd.pot_shape_sherd &&
          remainingSherdCount > 0
        ) {
          sherd.pot_shape_sherd = currentValue;
          remainingSherdCount--;
        }
        return sherd;
      });
      setSherdObjects(updatedSherds);
    } else if (type === 'decoration') {
      const fabricData = potteryData.find(f => f.fabric === fabric);
      const subFabricData = fabricData.subFabrics?.find(sf => sf.subFabric === subFabric);
      const shapeData = subFabricData?.shapes.find(s => s.shape === shape);
      const totalDecorations = shapeData?.decorations.reduce((sum, decoration) => sum + decoration.count, 0) || 0;
      if (totalDecorations + currentCount > shapeData.count) {
        showWarningDialog('Total number of decorations exceeds the number of sherds for this shape.');
        return;
      }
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
      // Assign decoration to sherds with matching fabric, sub-fabric, shape and no decoration
      let remainingSherdCount = currentCount;
      const updatedSherds = sherdObjects.map(sherd => {
        if (
          sherd.pot_fabric === fabric &&
          sherd.pot_fabric_subtype === subFabric &&
          sherd.pot_shape_sherd === shape &&
          !sherd.pot_decoration &&
          remainingSherdCount > 0
        ) {
          sherd.pot_decoration = currentValue;
          remainingSherdCount--;
        }
        return sherd;
      });
      setSherdObjects(updatedSherds);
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
      // Clear the count field rather than resetting to 0, so the user has to
      // deliberately enter a number for the next entry. A literal 0 should
      // only ever appear because someone typed it.
      sherdCount: { ...inputValues.sherdCount, [key]: '' },
    });
  };

  const handleCancel = async () => {
      console.log('Cancelling bulk analysis');
      setPotteryData([]);
      setSherdObjects([]);
      setInputValues({
        currentFabric: '',
        currentSubFabric: {},
        currentShape: {},
        currentDecoration: {},
        sherdCount: {},
      });
    if (currData && currData.uuid) {
      navigate(`/Bag/Pottery/${currData.uuid}`);
    } else {
      navigate('/Bag');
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
  ];

  const handleSave = async () => {
    console.log('Saving Objects');

    try {
      if (!currData.uuid) {
        throw new Error('No bag selected. Cannot add sherds without bag-ID.');
      }
      // Replace empty string values with null in updateData
      const updateData = sherdObjects.map(sherd => {
        const { ...rest } = sherd;
        const cleaned = {};
        Object.entries(rest).forEach(([key, value]) => {
          cleaned[key] = value === '' ? null : value;
        });
        return {
          ...cleaned,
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
    setPotteryData([]);
    setSherdObjects([]);
    setInputValues({
      currentFabric: '',
      currentSubFabric: {},
      currentShape: {},
      currentDecoration: {},
      sherdCount: {},
    });
    navigate(`/Bag/Pottery/${currData.uuid}`);
  };

  const steps = [
    {
      label: 'Pottery Sorting',
      content: () => (
        <React.Fragment>
          <Grid
            container
            size={{ xs: 12, }}
            sx={{
              alignItems: "flex-start",
            }}
          >
            <SubHeading heading={`Bulk Pottery Sorting for bag ${currData?.identifier}`}/>
    
          {currData && (
            <Grid
              container
              size={{ xs: 12 }}
              sx={{
                padding: 1,
                alignItems: "flex-start"
              }}>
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
                  {sherdObjects.length} sherds created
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
                <Grid size={{ xs: 12 }}>
                  <Divider sx={{ margin: 2 }} />
                </Grid>
                <Grid
                  container
                  size={{ xs: 12 }}
                  sx={{
                    alignItems: "flex-start",
                  }}
                >
                  <Grid
                    size={{ xs: 12, lg: 4 }}
                    sx={{
                      display: "flex",
                      alignItems: "center"
                    }}>
                    <Typography variant="body1">
                      Fabric: {terms.pot_fabric.find(option => option.value === fabric?.fabric)?.label || fabric.fabric} ({assignedSubFabricsForFabric} of {fabric.count})
                    </Typography>
                    <IconButton
                      aria-label="delete"
                      color="error"
                      size="small"
                      onClick={() => handleDeleteFabricBulk(fabric.fabric)}
                      sx={{ ml: 1 }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Grid>
                  <Grid container size={{ xs: 12, lg: 8 }} sx={{
                    padding: 1
                  }} >
                    <Grid size={{ xs: 12 }} >
                      <Autocomplete
                        style={{ flex: 1 }}
                        id={"currentSubFabric" + index}
                        options={terms.pot_fabric_subtype}
                        getOptionLabel={(option) => option["label"] || ""}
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
                      <Grid container size={{ xs: 12 }} key={subFabricIndex} sx={{ backgroundColor: '#e0e0e0', padding: 2, borderRadius: 1 }}>
                        <Grid container size={{ xs: 12 }} sx={{
                          alignItems: "flex-start"
                        }} >
                          <Grid size={{ xs: 12, lg: 4 }} >
                            <Typography variant="body1">
                              Sub-Fabric: {terms.pot_fabric_subtype.find(option => option.value === subFabric.subFabric)?.label || subFabric.subFabric} ({assignedShapesForSubFabric} of {subFabric.count})
                            </Typography>
                          </Grid>
                          <Grid
                            container
                            size={{ xs: 12, lg: 8 }}
                            sx={{
                              padding: 1,
                              marginLeft: -1
                            }}>
                            <Grid size={{ xs: 12 }}>
                              <Autocomplete
                                style={{ flex: 1 }}
                                id={"currentShape" + subFabricIndex}
                                options={terms.pot_shape_sherd}
                                getOptionLabel={(option) => option["label"] || ""}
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
                        <Grid container size={{ xs: 12 }} sx={{ backgroundColor: '#f5f5f5', padding: 2, borderRadius: 1 }} >
                          {subFabric.shapes.map((shape, shapeIndex) => {
                            // Calculate the number of assigned decorations for this shape
                            const assignedDecorationsForShape = shape.decorations.reduce((sum, decoration) => sum + decoration.count, 0);
                            return (
                              <Grid container size={{ xs: 12 }} key={shapeIndex}>
                                <Grid container size={{ xs: 12 }} sx={{
                                  alignItems: "flex-start"
                                }}>
                                  <Grid size={{ xs: 12, lg: 4 }}>
                                    <Typography variant="body1">
                                      Shape: {terms.pot_shape_sherd.find(option => option.value === shape.shape)?.label || shape.shape} ({assignedDecorationsForShape} of {shape.count})
                                    </Typography>
                                  </Grid>
                                  <Grid
                                    container
                                    size={{ xs: 12, lg: 8 }}
                                    sx={{
                                      padding: 1,
                                      marginLeft: -2
                                    }}>
                                    <Grid size={{ xs: 12 }}>
                                      <Autocomplete
                                        multiple
                                        style={{ flex: 1 }}
                                        id={"currentDecoration" + shapeIndex}
                                        options={terms.pot_decoration}
                                        getOptionLabel={(option) => option["label"] || ""}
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
                                            Array.isArray(decoration?.decoration)
                                              ? decoration.decoration
                                                  .map(value => terms.pot_decoration.find(option => option.value === value)?.label || value)
                                                  .join(', ')
                                              : ''
                                          }
                                          secondary={
                                            typeof decoration?.count === 'number'
                                              ? `${decoration.count} sherd(s)`
                                              : ''
                                          }
                                        />
                                      </ListItem>
                                    ))}
                                  </List>
                                </Grid>
                              </Grid>
                            );
                          })}
                        </Grid>
                      </Grid>
                    );
                  })}
                </Grid>
              </React.Fragment>
            );
          })}
          </Grid>
        </React.Fragment>
      ),
    },
    {
      label: 'Sherd Details',
      content: () => (
        <EditTable 
          columns={columns}
          rows={sherdObjects}
          setRows={setSherdObjects}
        />
      )
    },
  ];

  return (
    <>
      <FullScreenStepper
        steps={steps}
        parent={parent}
        parentId={parentId}
        onSave={handleSave}
        onCancel={handleCancel}
      />

      <Dialog open={!!pendingDeleteFabric} onClose={() => setPendingDeleteFabric(null)}>
        <DialogTitle>Bulk Delete Fabric?</DialogTitle>
        <DialogContent>
          This will remove all sherds and data for the selected fabric. Are you sure you want to continue?
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setPendingDeleteFabric(null); }} color="primary">
            Cancel
          </Button>
          <Button onClick={handleConfirmDeleteFabricBulk} color="error" autoFocus>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={warningDialog.open} onClose={() => setWarningDialog({ open: false, message: '' })}>
        <DialogTitle>Warning</DialogTitle>
        <DialogContent>
          {warningDialog.message}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setWarningDialog({ open: false, message: '' })} color="primary" autoFocus>
            OK
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default BulkAnalysis;