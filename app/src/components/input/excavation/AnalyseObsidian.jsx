import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';

import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';
import {
  InventoryFields,
  ObjectDetailFields,
  DimensionsFields,
  RetouchFields,
  InterpretationFields
} from 'components/input/excavation/ObsidianFields';


const NewObsidianObject = ({ parent, parentId, bagObject, setModalOpen }) => {
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);
  const navigate = useNavigate();


  const [formData, setFormData] = useState(() => {
    const base = {
      uuid: uuidv4(),
      identifier: null,
      created_at: formatISO(new Date(), { representation: 'date' }),
      created_by: activeActor?.uuid || null,
    };
    // If bagObject is supplied, merge/overwrite/add its keys
    return bagObject ? { ...base, ...bagObject } : base;
  });


  const handleSave = async () => {
    console.log('Saving Object data:', formData);
    let newUuid = null;
    try {
      const newData = {...formData, updated_at: formatISO(new Date()), updated_by: activeActor?.uuid || null};
      const updatedRow = await makeRequest(
        'POST',
        `edit_object_obsidian`,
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
      navigate(`/`);
    } else if (newUuid) {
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

  const steps = [
    {
      label: 'Object Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Object Information" helpPage="Recording Guide/Finds and Samples Recording">
            <InventoryFields currData={formData} setCurrData={setFormData} />
            <ObjectDetailFields currData={formData} setCurrData={setFormData} />
          </NewDataEntry>
          <NewDataEntry heading="Physical description" >
            <DimensionsFields currData={formData} setCurrData={setFormData} />
          </NewDataEntry>
          <NewDataEntry heading="Specialist description" >
            <RetouchFields currData={formData} setCurrData={setFormData} />
          </NewDataEntry>
          <NewDataEntry heading="Interpretation" >
            <InterpretationFields currData={formData} setCurrData={setFormData} />
          </NewDataEntry>
        </Grid>
      ),
    }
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

export default NewObsidianObject;