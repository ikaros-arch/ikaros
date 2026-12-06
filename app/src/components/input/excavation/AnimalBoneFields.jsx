import React from 'react';
import Grid from '@mui/material/Grid';

import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputText,
  InputPercent,
  JsonCommentsInput,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';

const PERCENT_FIELDS = [
  { name: 'bone_percent_pig', label: 'Pig %', tip: 'Approximate percentage of pig bones in the bag.' },
  { name: 'bone_percent_goatsheep', label: 'Goat / Sheep %', tip: 'Approximate percentage of goat or sheep bones in the bag.' },
  { name: 'bone_percent_dog', label: 'Dog %', tip: 'Approximate percentage of dog bones in the bag.' },
  { name: 'bone_percent_cattle', label: 'Cattle %', tip: 'Approximate percentage of cattle bones in the bag.' },
  { name: 'bone_percent_wild', label: 'Wild %', tip: 'Approximate percentage of wild-animal bones in the bag.' },
];

export function BagDetailFields({ currData, setCurrData }) {
  return (
    <DataSubEntry heading="Animal Bone Details" helpPage="Recording Guide/Finds and Samples Recording">
      {PERCENT_FIELDS.map(({ name, label, tip }) => (
        <Grid key={name} size={{ xs: 6, sm: 4 }}>
          <InputPercent
            name={name}
            label={label}
            value={currData?.[name]}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip={tip}
          />
        </Grid>
      ))}
      <Grid size={{ xs: 12, sm: 6 }}>
        <InputText
          name="bone_butchery"
          label="Butchery marks"
          value={currData?.bone_butchery}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Notes on butchery marks observed on the bones.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <InputText
          name="bone_burning"
          label="Burning"
          value={currData?.bone_burning}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Notes on burning observed on the bones.'
        />
      </Grid>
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
