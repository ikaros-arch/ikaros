import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import LabelPreview from 'components/LabelPreview';
import { recordLabelFields } from 'helpers/label';
import { makeRequest } from 'services/query';
import { scopeDefaults } from 'services/scopeFilter';
import { useExcavationData } from 'hooks/getData';

import AddGeomMap from 'components/sheets/excavation/map/AddGeomMap';
import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';

import { 
  handleInputChange,
} from 'helpers/buttonActions';
import {
  InputText,
  InputInteger,
  SingleSelect,
  InputDate,
} from 'components/input/InputFields';
import DuplicateWarning from 'components/input/DuplicateWarning';
import SurfaceFindSwitch from 'components/input/SurfaceFindSwitch';
import { missingNewRecordFields } from 'helpers/newRecord';

const editTable = 'edit_find';

const NewFind = ({ parent, parentId }) => {
  const [ASUlist, setASUlist] = useState([]);
  const [isMissingInput, setIsMissingInput] = useState(true);
  // A surface find has no context: an explicit choice, so a forgotten ASU
  // is still caught (helpers/newRecord.js).
  const [surfaceFind, setSurfaceFind] = useState(false);
  const toggleSurfaceFind = (on) => {
    setSurfaceFind(on);
    if (on) setFormData((prev) => ({ ...prev, asu: null }));
  };
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const ASUs = useStore(state => state.ASUs);
  const trenches = useStore(state => state.trenches);
  const areas = useStore(state => state.areas);
  const terms = useStore(state => state.terms);
  const actors = useStore(state => state.actors);
  const activeActor = useStore(state => state.activeActor);
  // Re-fetch the global excavation cache after save so the new record
  // appears in dropdowns on other Add flows immediately.
  const refreshExcavationData = useExcavationData();  const navigate = useNavigate(); // Initialize useNavigate


  const [formData, setFormData] = useState(() => {
    // Prefill trench from the active Data scope when it picks out
    // exactly one trench.
    const sd = scopeDefaults();
    return {
      uuid: uuidv4(),
      artefact_category: null,
      trench: sd.trench || null,
      asu: null,
      identifier: null,
      date_collected: formatISO(new Date(), { representation: 'date' }),
      created_by: activeActor?.uuid || null,
    };
  });

  useEffect(() => {
    // Check if all required fields are filled
    setIsMissingInput(missingNewRecordFields(formData, 'artefact_category', { surfaceFind }).length > 0);
  }, [formData, surfaceFind]);

  // activeActor may load asynchronously after this form mounts — backfill
  // created_by once it becomes available so the field doesn't stay blank.
  useEffect(() => {
    if (activeActor?.uuid && !formData.created_by) {
      setFormData(prev => ({ ...prev, created_by: activeActor.uuid }));
    }
  }, [activeActor, formData.created_by]);


  // Update ASUlist whenever formData.trench or ASUs changes
  useEffect(() => {
    if (formData.trench) {
      setASUlist(ASUs.filter(asu => asu.trench === formData.trench));
    } else {
      setASUlist(ASUs); // Include all ASUs if no trench is selected
    }
  }, [formData.trench, ASUs]);

  useEffect(() => {
    console.log('ASUlist:', ASUlist);
    console.log('ASUs:', ASUs);
  }, [ASUlist]);


  const handleSave = async () => {
    console.log('Saving Find');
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
        // A find saved offline comes back as a provisional row (Phase I.2).
        "messageText": updatedRow[0]?._pending
          ? "Find saved on this device. It will be sent when you're back online."
          : "Find added."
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
      navigate(`/Find/${newUuid}`);
    } else {
      navigate('/');
    }
  };

  const handleCancel = () => {
    // Back to the field-entry home menu.
    navigate('/');
  };

  // One resolved set of label fields, used by BOTH the on-screen preview and
  // the printed label, so the two can't drift apart. helpers/label.js owns the
  // layout; "SF" is the small-find counterpart of a bag's "Bag" prefix.
  const labelFields = useMemo(
    () => recordLabelFields(formData, 'find', { trenches, areas, ASUs, terms, actors }),
    [formData, trenches, areas, ASUs, terms, actors],
  );

  const steps = [
    {
      label: 'Find Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Bag Information">
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="artefact_category"
                label="Category"
                currData={formData}
                setCurrData={setFormData}
                options={terms.artefact_category}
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
              <SurfaceFindSwitch checked={surfaceFind} onChange={toggleSurfaceFind} />
            </Grid>
            {!surfaceFind && (
              <Grid size={{ xs: 12 }}>
                <SingleSelect
                  name="asu"
                  label="Context - ASU"
                  currData={formData}
                  setCurrData={setFormData}
                  options={ASUlist}
                  optionLabel="label"
                  optionValue="value"
                />
              </Grid>
            )}
            <Grid size={{ xs: 12 }}>
              <InputText
                name="identifier"
                label="Find number"
                value={formData.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
                toolTip='Find number: alphanumeric identifier (letters and/or digits).'
              />
              <DuplicateWarning kind="find" record={formData} />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="origin"
                label="Find origin"
                currData={formData}
                setCurrData={setFormData}
                options={terms.bag_origin}
                optionLabel="label"
                optionValue="value"
                toolTip='How was the find retrieved?'
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputDate
                label="Date Collected"
                name="date_collected"
                currData={formData}
                setCurrData={setFormData}
                toolTip='Date collected: the date when the find was collected.'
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
          </NewDataEntry>
          <NewDataEntry heading="Label Preview">
            <Grid size={{ xs: 12 }} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }} >
              <LabelPreview fields={labelFields} isMissingInput={isMissingInput} />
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
          geomType="Point"
          mapName="new_find_map"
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

export default NewFind;