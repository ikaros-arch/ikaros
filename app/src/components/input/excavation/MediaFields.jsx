import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import LaunchIcon from '@mui/icons-material/Launch';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import { useStore } from '@/stores/store';
import {
  InputText,
  SingleSelect,
  MultiSelect,
  InputTextMulti
} from 'components/input/InputFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';
import { TextEditor } from 'components/input/MarkDownEditor';
import { DataSubEntry } from 'components/layout/Sheets';

export const InventoryFields = ({ currData, setCurrData }) => {
  console.log("Render Media InventoryFields")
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
          toolTip='Media identifier: a unique media number.'
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9 }} >
        <InputText
          name="title"
          label="Title"
          value={currData?.title}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Media title: a descriptive title for the media.'
        />
      </Grid>
    </Grid>
  );
};

export const MediaFields = ({ currData, setCurrData, subtype }) => {
  console.log("Render Media Fields");
  const navigate = useNavigate();
  const ASUs = useStore(state => state.ASUs);
  const [ASUlist, setASUlist] = useState([]);
  const trenches = useStore(state => state.trenches);
  const finds = useStore(state => state.finds);
  const phases = useStore(state => state.phases);
  const terms = useStore(state => state.terms);
  const equipment = useStore(state => state.equipment);
  const actors = useStore(state => state.actors);
  const activeActor = useStore(state => state.activeActor);

  // Update ASUlist whenever formData.parent_trench or ASUs changes
  useEffect(() => {
    if (currData.parent_trench) {
      setASUlist(ASUs.filter(asu => asu.trench === currData.parent_trench));
    } else {
      setASUlist(ASUs); // Include all ASUs if no trench is selected
    }
  }, [currData.parent_trench, ASUs]);

  return (
    <DataSubEntry>
      {/*
        media_type is intentionally not editable here. It's set by the
        New menu when the record is created and must stay in sync with
        the table the row lives in (edit_photo_field, edit_raster, …)
        \u2014 changing it on a saved row would create a mismatch.
      */}
      <Grid size={{ xs: 12 }}>
        <InputText
          name="filename"
          label="Filename"
          value={currData?.filename}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='The original photo filename. Should be filled in automatically on upload.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="photographer"
          label="Photographer"
          currData={currData}
          setCurrData={setCurrData}
          options={actors}
          optionLabel="name"
          optionValue="uuid"
        />
      </Grid>
      {subtype === 'find' && (
        <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
          <SingleSelect
            name="camera"
            label="Camera"
            currData={currData}
            setCurrData={setCurrData}
            options={equipment}
            optionLabel="label"
            optionValue="value"
          />
        </Grid>
      )}
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="description"
          label="Description"
          value={currData?.description}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={3}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const DescriptionFields = ({ currData, setCurrData }) => {

  return (
    <DataSubEntry heading={"Description"} helpPage="Excavation Procedures/Photography">
      <Grid container spacing={1} size={{ xs: 12 }} sx={{
        padding: 1
      }}>
        <TextEditor
          id='description'
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const FieldPhotoFields = ({ currData, setCurrData }) => {
  console.log("Render Field Photo Fields");
  const navigate = useNavigate();
  const ASUs = useStore(state => state.ASUs);
  const [ASUlist, setASUlist] = useState([]);
  const trenches = useStore(state => state.trenches);
  const finds = useStore(state => state.finds);

  // Update ASUlist whenever formData.parent_trench or ASUs changes
  useEffect(() => {
    if (currData.parent_trench) {
      setASUlist(ASUs.filter(asu => asu.trench === currData.parent_trench));
    } else {
      setASUlist(ASUs); // Include all ASUs if no trench is selected
    }
  }, [currData.parent_trench, ASUs]);

  return (
    <DataSubEntry>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="parent_trench"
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
                onClick={() => currData?.parent_trench && navigate(`/Trench/${currData.parent_trench}`)}
                edge="end"
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <MultiSelect
          name="parent_asu"
          label="Context - ASU"
          currData={currData}
          setCurrData={setCurrData}
          options={ASUlist}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <MultiSelect
          name="parent_find"
          label="Find"
          currData={currData}
          setCurrData={setCurrData}
          options={finds}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
    </DataSubEntry>
  );
};

export const FindPhotoFields = ({ currData, setCurrData }) => {
  console.log("Render Find Photo Fields");
  const navigate = useNavigate();
  const finds = useStore(state => state.finds);

  return (
    <DataSubEntry>
      <Grid size={{ xs: 12 }}>
        <SingleSelect
          name="artefact"
          label="Find"
          currData={currData}
          setCurrData={setCurrData}
          options={finds}
          optionLabel="label"
          optionValue="value"
          endAdornment={(
            <InputAdornment position="end">
              <IconButton
                aria-label="Open"
                onClick={() => currData?.artefact && navigate(`/Find/${currData.artefact}`)}
                edge="end"
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
    </DataSubEntry>
  );
};
