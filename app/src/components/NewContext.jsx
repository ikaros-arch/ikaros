import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO, format } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';

import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { createInitialAsu } from 'helpers/initialAsu';
import { scopeDefaults } from 'services/scopeFilter';
import { useExcavationData } from 'hooks/getData';

import AddGeomMap from 'components/sheets/excavation/map/AddGeomMap';
import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';

import {
  handleInputChange,
  handleDateRangeChange
} from 'helpers/buttonActions';
import {
  InputText,
  InputInteger,
  InputTextMulti,
  ToggleButtons,
  SingleSelect,
} from 'components/input/InputFields';
import {
  parsePostgresDateRange
} from 'helpers/transformers';
import DuplicateWarning from 'components/input/DuplicateWarning';

const NewContext = ({ parent, parentId }) => {
  const [editTable, setEditTable] = useState('edit_context');
  const [isMissingInput, setIsMissingInput] = useState(true);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const trenches = useStore(state => state.trenches);
  const terms = useStore(state => state.terms);
  const [dateRange, setDateRange] = useState([new Date(), null]);
  
  const actors = useStore(state => state.actors);
  const activeActor = useStore(state => state.activeActor);
  const navigate = useNavigate(); // Initialize useNavigate
  // Re-fetch the global excavation cache after save so newly created
  // records appear in dropdowns on other Add flows immediately.
  const refreshExcavationData = useExcavationData();


  const [formData, setFormData] = useState(() => {
    // Prefill trench from the active Data scope when it picks out
    // exactly one trench.
    const sd = scopeDefaults();
    return {
      uuid: uuidv4(),
      context_type: null,
      trench: sd.trench || null,
      identifier: null,
      title: null,
      description: null,
      status: null,
      created_by: activeActor?.uuid || null,
    };
  });

  useEffect(() => {
    // Required fields for creating a new context. (Previously this list
    // included keys not present in formData — 'context' and
    // 'date_collected' — which left isMissingInput permanently true and
    // disabled the Save button.)
    const requiredFields = ['context_type', 'trench', 'identifier'];
    const allFieldsFilled = requiredFields.every(field => formData[field] !== null && formData[field] !== '');
    setIsMissingInput(!allFieldsFilled);
  }, [formData]);

  // activeActor may load asynchronously after this form mounts — backfill
  // created_by once it becomes available so the field doesn't stay blank.
  useEffect(() => {
    if (activeActor?.uuid && !formData.created_by) {
      setFormData(prev => ({ ...prev, created_by: activeActor.uuid }));
    }
  }, [activeActor, formData.created_by]);

  useEffect(() => {
    setDateRange(parsePostgresDateRange(formData.excavation_period));
  }, [formData.excavation_period]);

  // Update editTable whenever formData.context_type changes
  // Most context_type terms map 1:1 to api.edit_context_<text_value>, but
  // some (e.g. Grave Fill) are sub-types that share a storage table with
  // another type. Override the auto-derivation here.
  const TABLE_OVERRIDE_BY_SLUG = {
    gravefill:   'edit_context_filldeposit',
    grave_fill:  'edit_context_filldeposit',
    grave:       'edit_context_filldeposit',
    fill:        'edit_context_filldeposit',
    deposit:     'edit_context_filldeposit',
  };
  useEffect(() => {
    // get terms.context_type.label where terms.context_type.value === formData.context_type
    const selectedType = terms.context_type.find(type => type.value === formData.context_type);
    if (selectedType) {
      const slug = selectedType.text_value;
      setEditTable(TABLE_OVERRIDE_BY_SLUG[slug] || `edit_context_${slug}`);
    }
  }, [formData.context_type]);


  const handleSave = async () => {
    console.log('Saving Context');
    let newUuid = null;

    try {
      const newData = {...formData, updated_at: formatISO(new Date()), updated_by: activeActor?.uuid || null};
      const updatedRow = await makeRequest(
        'POST',
        editTable,
        newData,
        { Prefer: "return=representation" }
      );
      console.log('Data saved: ', updatedRow);
      newUuid = updatedRow[0].uuid;

      // ASU 1, made by the app since migration 068 (helpers/initialAsu.js).
      // Offline it is queued right behind the context.
      let asuProblem = null;
      try {
        await createInitialAsu(makeRequest, editTable, updatedRow[0], { asuTypeTerms: terms?.asu_type });
      } catch (asuError) {
        console.warn('ASU 1 not created:', asuError);
        asuProblem = asuError.response?.data?.message ?? asuError.message;
      }

      setSnackbarData ({
        "actionType": "save",
        "messageType": asuProblem ? "warning" : "success",
        // A context saved offline comes back as a provisional row (Phase I.2).
        "messageText": (updatedRow[0]?._pending
          ? "Context saved on this device. It will be sent when you're back online."
          : "Context added.")
          + (asuProblem ? `\n\nIts ASU 1 could not be created: ${asuProblem}. Add it from the context page.` : "")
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
    if (newUuid) {
      // Refresh the global cache so the new context is in store.contexts
      // before we navigate (and before any other Add flow reads it).
      try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
      // Navigate to the new context page
      navigate(`/Context/${newUuid}`);
    } else {
      navigate('/');
    }    
  };

  const handleCancel = () => {
    // Back to the field-entry home menu.
    navigate('/');
  };

  const steps = [
    {
      label: 'Context Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Context Information">
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="context_type"
                label="Context Type"
                currData={formData}
                setCurrData={setFormData}
                options={terms.context_type}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="trench"
                label="Trench"
                currData={formData}
                setCurrData={setFormData}
                options={trenches}
                optionLabel="title"
                optionValue="uuid"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputInteger
                name="identifier"
                label="Context number"
                value={formData.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
                min={0}
                toolTip='Context number: a numeric (integer) bag number.'
              />
              <DuplicateWarning kind="context" record={formData} />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputText
                name="title"
                label="Context Name"
                value={formData.title}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <DatePicker
                label="Opening Date"
                value={dateRange[0]}
                onChange={(newValue) => 
                  handleDateRangeChange([newValue, dateRange[1]], "excavation_period", formData, setFormData)
                }
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="created_by"
                label="Created by"
                currData={formData}
                setCurrData={setFormData}
                options={actors}
                optionLabel="name"
                optionValue="uuid"
              />
            </Grid>
            <Grid
              size={{ xs:12 }}
              sx={{
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
              }}>
              <ToggleButtons
                name="status"
                label="Status"
                currData={formData}
                setCurrData={setFormData}
                options={terms.context_status}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
          </NewDataEntry>
        </Grid>
      ),
    },
    {
      label: 'Description',
      content: () => (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', p: { xs: 1, sm: 2 }, boxSizing: 'border-box' }}>
          <Paper
            elevation={1}
            sx={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              p: { xs: 1.5, sm: 2 },
              borderRadius: 1,
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 1, color: 'text.secondary' }}>
              Context Description
            </Typography>
            <TextField
              name="description"
              multiline
              fullWidth
              variant="outlined"
              placeholder="Describe the context…"
              defaultValue={formData.description ?? ''}
              onBlur={(e) =>
                setFormData(prev => ({ ...prev, description: e.target.value || null }))
              }
              // Stretch the textarea to fill the Paper.
              sx={{
                flex: 1,
                display: 'flex',
                '& .MuiInputBase-root': {
                  flex: 1,
                  alignItems: 'stretch',
                },
                "&.MuiInputBase-multiline > .MuiInputBase-input": {
                  height: '100% !important',
                  overflow: 'auto !important',
                },
              }}
            />
          </Paper>
        </Box>
      ),
    },
    {
      label: 'Location',
      content: () => (
        <AddGeomMap
          currData={formData}
          setCurrData={setFormData}
          geomType="Polygon"
          mapName="new_context_map"
        />
      ),
      isNextDisabled: () => isMissingInput, // Disable Save if date is not filled
    },
  ];

  return (
    <FullScreenStepper
      steps={steps}
      parent={parent}
      parentId={parentId}
      onSave={handleSave}
      onCancel={handleCancel}
    />
  );
};

export default NewContext;