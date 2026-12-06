import React from 'react';
import Grid from '@mui/material/Grid';

import { DataSubEntry } from 'components/layout/Sheets';
import {
  CheckInput,
  JsonCommentsInput,
} from 'components/input/InputFields';

const LABSAMPLE_FIELDS = [
  { name: 'labsample_dry', label: 'Dry sample', tip: 'A dry lab sample was taken.' },
  { name: 'labsample_wet', label: 'Wet sample', tip: 'A wet lab sample was taken.' },
  { name: 'labsample_soil', label: 'Soil sample', tip: 'A soil lab sample was taken.' },
  { name: 'labsample_lipid', label: 'Lipid sample', tip: 'A lipid lab sample was taken.' },
];

export function BagDetailFields({ currData, setCurrData }) {
  return (
    <DataSubEntry heading="Residue Bag Details" helpPage="Recording Guide/Finds and Samples Recording">
      {LABSAMPLE_FIELDS.map(({ name, label, tip }) => (
        <Grid key={name} size={{ xs: 6, sm: 3 }}>
          <CheckInput
            name={name}
            label={label}
            currData={currData}
            setCurrData={setCurrData}
            toolTip={tip}
          />
        </Grid>
      ))}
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
