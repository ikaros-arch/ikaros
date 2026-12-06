import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';

import Typography from '@mui/material/Typography';
import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';
import {
  InputInteger,
} from 'components/input/InputFields';
import {
  ObjectDetailFields,
} from 'components/input/excavation/ShellFields';
import { handleInputChange } from 'helpers/buttonActions';


const NewShellObject = ({ parent, parentId, bagObject, setModalOpen }) => {
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);
  const navigate = useNavigate();

  const [formData, setFormData] = useState(() => {
    const base = {
      uuid: uuidv4(),
      identifier: null,
      created_at: formatISO(new Date(), { representation: 'date' }),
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
        `edit_object_shell`,
        newData,
        { Prefer: "return=representation" }
      );
      newUuid = updatedRow[0].uuid;
      setSnackbarData({
        actionType: "save",
        messageType: "success",
        messageText: "Shell object added.",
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

  const bags = useStore(state => state.bags);
  const bagLabel = bags?.find(b => b.value === formData?.parent)?.label || formData?.parent || '—';

  const steps = [
    {
      label: 'Shell Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Shell Information" helpPage="Recording Guide/Finds and Samples Recording">
            <Grid size={{ xs: 12, sm: 6 }}>
              <Typography variant="body2" sx={{
                color: "text.secondary"
              }}>Parent bag</Typography>
              <Typography variant="body1">{bagLabel}</Typography>
            </Grid>
            <Grid size={{ xs: 12, sm: 3 }}>
              <InputInteger
                name="identifier"
                label="Id"
                value={formData?.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
                min={0}
                toolTip='Shell number within the bag.'
              />
            </Grid>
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

export default NewShellObject;
