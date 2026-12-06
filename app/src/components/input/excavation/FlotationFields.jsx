import React from 'react';
import Typography from '@mui/material/Typography';
import Grid from '@mui/material/Grid';

import { Checkbox, FormGroup, FormControlLabel, Tooltip } from '@mui/material';

import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputText,
  InputDecimal,
} from 'components/input/InputFields';
import { 
  handleInputChange,
} from 'helpers/buttonActions';

export function BagDetailFields({ currData, setCurrData }) {

  // Flotation Heavy Residue schema fields
  const heavyResidueFields = [
    { field: "shell", label: "Shell", tip: "Were shells retrieved from the heavy residue?" },
    { field: "fish", label: "Fish", tip: "Were fish bones, teeth or otoliths retrieved from the heavy residue?" },
    { field: "bone", label: "Bone", tip: "Were any animal or human bones ot teeth retrieved from the heavy residue?" },
    { field: "charcoal", label: "Charcoal", tip: "Was charcoal or carbon retrieved from the heavy residue?" },
    { field: "seeds", label: "Seeds", tip: "Were seeds retrieved from the heavy residue?" },
    { field: "obsidian", label: "Obsidian", tip: "Was obsidian retrieved from the heavy residue?" },
    { field: "pottery", label: "Pottery", tip: "Was pottery retrieved from the heavy residue?" },
    { field: "metal", label: "Metal", tip: "Was metal retrieved from the heavy residue?" },
    { field: "minerals", label: "Minerals", tip: "Were minerals retrieved from the heavy residue?" },
    { field: "special", label: "Special", tip: "Were there any Special Finds in the heavy residue?" },
  ];

  // Flotation Fine Flot schema fields
  const fineFlotFields = [
    { field: "charcoal", label: "Charcoal", tip: "Was charcoal or carbon retrieved from the fine flot?" },
    { field: "seeds", label: "Seeds", tip: "Were seeds retrieved from the fine flot?" },
  ];

  // Handler for checkboxes
  const handleFlotationChange = (field, type) => (event) => {
    setCurrData({
      ...currData,
      [type]: {
        ...(currData[type] || {}),
        [field]: {
          status: event.target.checked,
          description: currData?.[type]?.[field]?.description || '',
        },
      },
    });
  };

  // Handler for description input
  const handleDescriptionChange = (field, type) => (event) => {
    setCurrData({
      ...currData,
      [type]: {
        ...(currData[type] || {}),
        [field]: {
          status: currData?.[type]?.[field]?.status || false,
          description: event.target.value,
        },
      },
    });
  };

  return (
    <DataSubEntry heading="Flotation Bag Details" helpPage="Recording Guide/Finds and Samples Recording">
      <Grid size={{ xs: 12 }}>
        <InputDecimal
          name="flotation_volume"
          label="Total flotation volume"
          value={currData?.flotation_volume}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="l"
          toolTip='The total volume of the soil sample in liters.'
        />
      </Grid>
      <Grid size={{ xs: 12, lg: 6 }} sx={{ mt: 2 }}>
        <Typography variant="subtitle1" >
          Heavy Residue
        </Typography>
        <FormGroup>
          <Grid container spacing={2}>
            {heavyResidueFields.map(({ field, label, tip }) => (
              <Grid size={{ xs: 12 }} key={field}>
                <Tooltip title={tip || label}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={!!currData?.heavyresidue?.[field]?.status}
                        onChange={handleFlotationChange(field, 'heavyresidue')}
                        color="primary"
                      />
                    }
                    label={label}
                  />
                </Tooltip>
                {currData?.heavyresidue?.[field]?.status && (
                  <InputText
                    name={`heavyresidue.${field}.description`}
                    label={`${label} Description`}
                    value={currData?.heavyresidue?.[field]?.description || ''}
                    onBlur={handleDescriptionChange(field, 'heavyresidue')}
                    inputProps={{ type: 'text' }}
                    toolTip={`Describe the ${label.toLowerCase()} find (optional).`}
                  />
                )}
              </Grid>
            ))}
          </Grid>
        </FormGroup>
      </Grid>
      <Grid size={{ xs: 12, lg: 6 }} sx={{ mt: 2 }}>
        <Typography variant="subtitle1" >
          Fine Flot
        </Typography>
        <FormGroup>
          <Grid container spacing={2}>
            {fineFlotFields.map(({ field, label, tip }) => (
              <Grid size={{ xs: 12 }} key={field}>
                <Tooltip title={tip || label}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={!!currData?.fineflot_seeds?.[field]?.status}
                        onChange={handleFlotationChange(field, 'fineflot_seeds')}
                        color="primary"
                      />
                    }
                    label={label}
                  />
                </Tooltip>
                {currData?.fineflot_seeds?.[field]?.status && (
                  <InputText
                    name={`fineflot_seeds.${field}.description`}
                    label={`${label} Description`}
                    value={currData?.fineflot_seeds?.[field]?.description || ''}
                    onBlur={handleDescriptionChange(field, 'fineflot_seeds')}
                    inputProps={{ type: 'text' }}
                    toolTip={`Describe the ${label.toLowerCase()} find (optional).`}
                  />
                )}
              </Grid>
            ))}
          </Grid>
        </FormGroup>
      </Grid>
    </DataSubEntry>
  );
};
