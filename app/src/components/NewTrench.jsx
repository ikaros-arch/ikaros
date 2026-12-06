import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO, format } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Grid from '@mui/material/Grid';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';

import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { scopeDefaults } from 'services/scopeFilter';
import { useExcavationData } from 'hooks/getData';
import { defaultTrenchProject } from 'helpers/newRecord';

import AddGeomMap from 'components/sheets/excavation/map/AddGeomMap';
import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';

import {
  handleInputChange,
  handleDateRangeChange
} from 'helpers/buttonActions';
import {
  InputText,
  SingleSelect,
  ToggleButtons,
} from 'components/input/InputFields';
import {
  parsePostgresDateRange
} from 'helpers/transformers';

const editTable = 'edit_trench';
const NewTrench = ({ parent, parentId }) => {
  const [isMissingInput, setIsMissingInput] = useState(true);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const areas = useStore(state => state.areas);
  const projects = useStore(state => state.projects);
  const terms = useStore(state => state.terms);
  const [dateRange, setDateRange] = useState([new Date(), null]);
  const actors = useStore(state => state.actors);
  const activeActor = useStore(state => state.activeActor);
  const navigate = useNavigate(); // Initialize useNavigate
  // Re-fetch the global excavation cache after save so newly created
  // records show up in dropdowns on other Add flows immediately.
  const refreshExcavationData = useExcavationData();

  const [formData, setFormData] = useState(() => {
    // Prefill area/project from the active Data scope when each
    // picks out exactly one value; a lone project in the database also
    // counts. Otherwise the user picks (helpers/newRecord.js, #118).
    const sd = scopeDefaults();
    return {
      uuid: uuidv4(),
      area: sd.area || null,
      project: defaultTrenchProject(sd.project, projects),
      identifier: null,
      title: null,
      excavation_period: null,
      status: null,
      created_by: activeActor?.uuid || null,
    };
  });

  useEffect(() => {
    // Check if all required fields are filled
    const requiredFields = ['area', 'project', 'identifier', 'title', 'excavation_period', 'status'];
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

  // Projects may also load after mount: fill in the default once they do,
  // unless the user has already picked one.
  useEffect(() => {
    if (formData.project) return;
    const project = defaultTrenchProject(scopeDefaults().project, projects);
    if (project) setFormData(prev => (prev.project ? prev : { ...prev, project }));
  }, [projects, formData.project]);

  useEffect(() => {
    setDateRange(parsePostgresDateRange(formData.excavation_period));
  }, [formData.excavation_period]);

  const handleSave = async () => {
    console.log('Saving Trench');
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
      setSnackbarData ({
        "actionType": "save",
        "messageType": "success",
        "messageText": "Trench added."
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
      try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
      // Navigate to the new find page
      navigate(`/Trench/${newUuid}`);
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
      label: 'Trench Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Trench Information">
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="area"
                label="Area"
                currData={formData}
                setCurrData={setFormData}
                options={areas}
                optionLabel="title"
                optionValue="uuid"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="project"
                label="Project"
                currData={formData}
                setCurrData={setFormData}
                options={projects}
                optionLabel="title"
                optionValue="uuid"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputText
                name="identifier"
                label="Trench Code"
                value={formData.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputText
                name="title"
                label="Trench Name"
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
      label: 'Location',
      content: () => (
        <AddGeomMap
          currData={formData}
          setCurrData={setFormData}
          geomType="Polygon"
          mapName="new_trench_map"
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

export default NewTrench;