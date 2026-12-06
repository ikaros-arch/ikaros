import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import LaunchIcon from '@mui/icons-material/Launch';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import { useStore } from '@/stores/store';
import {
  InputText,
  InputInteger,
  ToggleButtons,
  SingleSelect,
} from 'components/input/InputFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';
import { TextEditor } from 'components/input/MarkDownEditor';
import { DataSubEntry } from 'components/layout/Sheets';
import { recordPath } from 'helpers/recordRoutes';

export const InventoryFields = ({ currData, setCurrData }) => {
  console.log("Render Bag InventoryFields")
  const userRole = useStore(state => state.userRole);
  const terms = useStore(state => state.terms);

  return (
    <Grid container spacing={1} size={{ xs: 12 }} sx={{
      padding: 1
    }}>
      <Grid size={{ xs: 4, sm: 3, md: 3 }} >
        <InputText
          name="identifier"
          label="Id"
          value={currData?.identifier}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Bag identifier: a unique bag number.'
        />
      </Grid>
      <Grid 
        size={{ xs: 8, sm: 9 }}
        sx={{ 
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
        }}>
        <ToggleButtons
          name="status"
          label="Status"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.find_status}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
    </Grid>
  );
};

export const BagFields = ({ currData, setCurrData }) => {  
  console.log("Render BagFields");
  const navigate = useNavigate();
  const ASUs = useStore(state => state.ASUs);
  const [ASUlist, setASUlist] = useState([]);
  const trenches = useStore(state => state.trenches);
  const phases = useStore(state => state.phases);
  const terms = useStore(state => state.terms);
  const actors = useStore(state => state.actors);

  // Update ASUlist whenever formData.trench or ASUs changes
  useEffect(() => {
    if (currData.trench) {
      setASUlist(ASUs.filter(asu => asu.trench === currData.trench));
    } else {
      setASUlist(ASUs); // Include all ASUs if no trench is selected
    }
  }, [currData.trench, ASUs]);

  return (
    <DataSubEntry>
      <Grid size={{ xs: 12, sm: 6, md: 12, xl: 6 }}>
        <SingleSelect
          name="bag_category"
          label="Category"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.bag_category}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="trench"
          label="Trench"
          currData={currData}
          setCurrData={setCurrData}
          options={trenches}
          optionLabel="title"
          optionValue="uuid"
          endAdornment={(
            <InputAdornment position="end">
              <IconButton
                aria-label="Open"
                onClick={() => currData?.trench && navigate(`/Trench/${currData.trench}`)}
                edge="end"
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="asu"
          label="Context - ASU"
          currData={currData}
          setCurrData={setCurrData}
          options={ASUlist}
          optionLabel="label"
          optionValue="value"
          endAdornment={(
            <InputAdornment position="end">
              <IconButton
                aria-label="Open"
                onClick={() => {
                  const selectedASU = ASUs.find(asu => asu.value === currData.asu);
                  const path = recordPath('Context', selectedASU?.context_type, selectedASU?.context);
                  if (path) navigate(path);
                }}
                edge="end"
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 3, md: 6, xl: 6 }}>
        <SingleSelect
          name="phase"
          label="Phase"
          currData={currData}
          setCurrData={setCurrData}
          options={phases}
          optionLabel="label" 
          optionValue="uuid" 
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 3, md: 6, xl: 6 }}>
        <InputInteger
          name="object_count"
          label="Object Count"
          value={currData?.object_count}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip='This is a temporary placeholder.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="bag_origin"
          label="Bag origin"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.bag_origin}
          optionLabel="label"
          optionValue="value"
          toolTip='How were the bag contents retrieved?'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="created_by"
          label="Created by"
          currData={currData}
          setCurrData={setCurrData}
          options={actors}
          optionLabel="name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="analysed_by"
          label="Analysed by"
          currData={currData}
          setCurrData={setCurrData}
          options={actors}
          optionLabel="name"
          optionValue="uuid"
        />
      </Grid>
    </DataSubEntry>
  );
};
