import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import LabelPreview from 'components/LabelPreview';
import { bagItemWording } from 'helpers/label';
import { makeRequest } from 'services/query';
import { useExcavationData } from 'hooks/getData';

import { EditMap } from 'components/sheets/excavation/Map';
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

const NewObject = ({ parent, parentId, bagObject, noGeom, setModalOpen }) => {
  const [editTable, setEditTable] = useState('edit_bag');
  const [isMissingInput, setIsMissingInput] = useState(true);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const terms = useStore(state => state.terms);
  const actors = useStore(state => state.actors);
  const activeActor = useStore(state => state.activeActor);
  // Re-fetch the global excavation cache after save so the new object
  // appears in dropdowns on other Add flows immediately.
  const refreshExcavationData = useExcavationData();  const navigate = useNavigate();


  const [formData, setFormData] = useState(() => {
    const base = {
      uuid: uuidv4(),
      object_category: null,
      identifier: null,
      created_at: formatISO(new Date(), { representation: 'date' }),
      created_by: activeActor?.uuid || null,
    };
    // If bagObject is supplied, merge/overwrite/add its keys
    return bagObject ? { ...base, ...bagObject } : base;
  });

  useEffect(() => {
    // Check if all required fields are filled
    const requiredFields = ['object_category', 'identifier', 'created_at'];
    const allFieldsFilled = requiredFields.every(field => formData[field] !== null && formData[field] !== '');
    setIsMissingInput(!allFieldsFilled);
    console.log('New Form Data:', formData);
  }, [formData]);

  // activeActor may load asynchronously after this form mounts — backfill
  // created_by once it becomes available so the field doesn't stay blank.
  useEffect(() => {
    if (activeActor?.uuid && !formData.created_by) {
      setFormData(prev => ({ ...prev, created_by: activeActor.uuid }));
    }
  }, [activeActor, formData.created_by]);

  // Update editTable whenever formData.object_category changes
  useEffect(() => {
    // get terms.bag_category.label where terms.bag_category.value === formData.object_category
    const selectedType = terms.bag_category.find(type => type.value === formData.object_category);
    if (selectedType) {
      setEditTable(`edit_object_${selectedType.text_value}`);
    }
  }, [formData.object_category]);


  const handleSave = async () => {
    console.log('Saving Object data:', formData);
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
        "messageText": "Object added."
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
    if (setModalOpen) {
      setModalOpen(false);
    } else if (!parent) {
      try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
      navigate(`/`);
    } else if (newUuid) {
      try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
      // Navigate to the new find page
      navigate(`/${parent}/${newUuid}`);
    } else {
      navigate(`/${parent}`);
    }
  };

  const handleCancel = () => {
    if (setModalOpen) {
      setModalOpen(false);
    } else {
      // Navigate to the previous page
      navigate(-1);
    }
  };


  // One resolved set of label fields, used by BOTH the on-screen preview and
  // the printed label, so the two can't drift apart. helpers/label.js owns the
  // layout.
  //
  // `withProvenance: false` because this form collects no trench or ASU — only
  // category, identifier and date. The preview this replaced was copied from
  // NewBag and still called getTrenchIdentifier()/getASUIdentifier(), which are
  // defined in neither this file nor anywhere else, so it threw a ReferenceError
  // as soon as the form was complete enough to render the label.
  const labelFields = useMemo(() => {
    const type = terms?.bag_category?.find(t => t.value === formData.object_category);
    const actor = actors.find(a => a.uuid === formData.created_by);
    return {
      withProvenance: false,
      itemNumber: formData.identifier ?? '',
      // The record's UUID, encoded as a QR so the bag can be scanned straight
      // back to its record. Generated at form init, so it's known before save.
      qrData: formData.uuid ?? '',
      ...bagItemWording(type?.label),
      category: type?.label ?? '',
      initials: actor?.initials ?? '',
      dateCollected: formData.created_at ?? '',
    };
  }, [formData, terms, actors]);

  const steps = [
    {
      label: 'Object Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Object Information">
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="object_category"
                label="Category"
                currData={formData}
                setCurrData={setFormData}
                options={terms.bag_category}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputInteger
                name="identifier"
                label="Bag number"
                value={formData.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
                min={0}
                toolTip='Object identifier.'
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="analysed_by"
                label="Analysed by"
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
    ...(!noGeom
      ? [
          {
            label: 'Location',
            content: () => (
              <EditMap
                currData={formData}
                setCurrData={setFormData}
                parent={'NewObject'}
                mapName={'new_bag_map'}
              />
            ),
            isNextDisabled: () => isMissingInput, // Disable Save if date is not filled
          },
        ]
      : []),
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

export default NewObject;