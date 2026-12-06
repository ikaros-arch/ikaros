import React from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import LaunchIcon from '@mui/icons-material/Launch';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import { useStore } from '@/stores/store';
import {
  InputText,
  InputTextMulti,
  SingleSelect,
  MultiSelect,
  DateRange,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { DataSubEntry } from 'components/layout/Sheets';

const ProjectFields = ({ currData, setCurrData }) => {
  console.log("Render ProjectFields");
  const navigate = useNavigate();
  const projects = useStore(state => state.projects);
  const actors = useStore(state => state.actors);

  // Exclude the current record from the parent picker (a project can't be
  // its own parent).
  const parentOptions = (projects || []).filter(p => p.uuid !== currData?.uuid);

  // Organisations are actors flagged with `organisation = true`.
  const organisationOptions = (actors || []).filter(a => a.organisation === true);

  return (
    <DataSubEntry>
      <Grid size={{ xs: 12 }}>
        <InputText
          name="title"
          label="Title"
          value={currData?.title}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Full project title.'
        />
      </Grid>
      <Grid size={{ xs: 6 }}>
        <InputText
          name="project_type"
          label="Type"
          value={currData?.project_type}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='E.g. "excavation", "survey", "study season".'
        />
      </Grid>
      <Grid size={{ xs: 6 }}>
        <SingleSelect
          name="parent"
          label="Parent project"
          currData={currData}
          setCurrData={setCurrData}
          options={parentOptions}
          optionLabel="title"
          optionValue="uuid"
          endAdornment={(
            <InputAdornment position="end">
              <IconButton
                aria-label="Open"
                onClick={() => currData?.parent && navigate(`/Project/${currData.parent}`)}
                edge="end"
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <DateRange
          name="fieldwork_period"
          startLabel="Fieldwork start"
          endLabel="Fieldwork end"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <MultiSelect
          name="directors"
          label="Directors"
          currData={currData}
          setCurrData={setCurrData}
          options={actors}
          optionLabel="name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <MultiSelect
          name="organisation"
          label="Organisational affiliation"
          currData={currData}
          setCurrData={setCurrData}
          options={organisationOptions}
          optionLabel="name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="description"
          label="Description"
          value={currData?.description}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={4}
        />
      </Grid>
    </DataSubEntry>
  );
};

export default ProjectFields;
