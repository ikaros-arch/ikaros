import React from 'react';
import Grid from '@mui/material/Grid';
import {
  InputText,
  InputTextMulti,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { DataSubEntry } from 'components/layout/Sheets';

const AreaFields = ({ currData, setCurrData }) => {
  console.log("Render AreaFields");

  return (
    <DataSubEntry>
      <Grid size={{ xs: 4, sm: 3, md: 3 }}>
        <InputText
          name="identifier"
          label="Id"
          value={currData?.identifier}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Short alphanumeric identifier (e.g. "K", "DH").'
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9, md: 9 }}>
        <InputText
          name="title"
          label="Name"
          value={currData?.title}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Full name of the area (e.g. "Dhaskalio").'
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

export default AreaFields;
