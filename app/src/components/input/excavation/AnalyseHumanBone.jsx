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
} from 'components/input/excavation/HumanBoneFields';


const NewHumanBoneObject = ({ parent, parentId, bagObject, setModalOpen }) => {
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
    return bagObject ? { ...base, ...bagObject } : base;
  });

  const handleSave = async () => {
    let newUuid = null;
    try {
      const newData = {
        ...formData,
        updated_at: formatISO(new Date()),
        updated_by: activeActor?.uuid || null,
      };
      const updatedRow = await makeRequest(
        'POST',
        `edit_object_bone_human`,
        newData,
        { Prefer: "return=representation" }
      );
      newUuid = updatedRow[0].uuid;
      setSnackbarData({
        actionType: "save",
        messageType: "success",
        messageText: "Bone object added.",
      });
    } catch (error) {
      setSnackbarData({
        actionType: "save",
        messageType: "error",
        messageText: "Save failed: \n\n" + error.message + " \n " + error.response?.data.message,
      });
    }
    setSnackbarOpen(true);
    if (setModalOpen) {
      setModalOpen(false);
    } else if (!parent) {
      navigate(`/`);
    } else if (newUuid) {
      navigate(`/${parent}/${newUuid}`);
    } else {
      navigate(`/${parent}`);
    }
  };

  const handleCancel = () => {
    if (setModalOpen) {
      setModalOpen(false);
    } else {
      navigate(-1);
    }
  };

  const steps = [
    {
      label: 'Bone Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Bone Information" helpPage="Recording Guide/Finds and Samples Recording">
            <InventoryFields currData={formData} setCurrData={setFormData} />
            <ObjectDetailFields currData={formData} setCurrData={setFormData} />
          </NewDataEntry>
        </Grid>
      ),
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

export default NewHumanBoneObject;
