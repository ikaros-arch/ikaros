import React from 'react';
import Grid from '@mui/material/Grid';

import { DataSubEntry } from 'components/layout/Sheets';
import { JsonCommentsInput } from 'components/input/InputFields';

export function BagDetailFields({ currData, setCurrData }) {
  return (
    <DataSubEntry heading="Specialist Notes" helpPage="Recording Guide/Finds and Samples Recording">
      <Grid size={{ xs: 12 }}>
        <JsonCommentsInput
          name="specialist_comment"
          label="Specialist Comments"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="Enter specialist comments here."
        />
      </Grid>
    </DataSubEntry>
  );
}
