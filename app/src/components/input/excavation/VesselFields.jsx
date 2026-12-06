import React from 'react';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import {
  InputText,
  ToggleButtons,
  SingleSelect,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { DataSubEntry } from 'components/layout/Sheets';

/**
 * Header row for a vessel: identifier + status toggle.
 */
export const VesselInventoryFields = ({ currData, setCurrData }) => {
  const terms = useStore(state => state.terms);

  return (
    <Grid container spacing={1} size={{ xs: 12 }} sx={{
      padding: 1
    }}>
      <Grid size={{ xs: 4, sm: 3, md: 3 }}>
        <InputText
          name="identifier"
          label="Vessel ID"
          value={currData?.identifier}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip="Vessel identifier — typically a unique number or code."
        />
      </Grid>
      <Grid
        size={{ xs: 8, sm: 9 }}
        sx={{
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
        }}
      >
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

/**
 * Generic vessel-level metadata: category, trench, phase, description.
 */
export const VesselFields = ({ currData, setCurrData }) => {
  const trenches = useStore(state => state.trenches);
  const phases = useStore(state => state.phases);
  const terms = useStore(state => state.terms);

  return (
    <DataSubEntry>
      <Grid size={{ xs: 12, sm: 6, md: 12, xl: 6 }}>
        <SingleSelect
          name="vessel_category"
          label="Vessel category"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.vessel_category}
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
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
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
      <Grid size={{ xs: 12 }}>
        <InputText
          name="description"
          label="Description"
          value={currData?.description}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          multiline
          minRows={2}
        />
      </Grid>
    </DataSubEntry>
  );
};

/**
 * Pottery-specific vessel attributes (analysed shape, fabric, decoration etc.).
 * Matches the fields exposed by api.edit_vessel_pottery.
 */
export const VesselPotteryFields = ({ currData, setCurrData }) => {
  const terms = useStore(state => state.terms);
  const actors = useStore(state => state.actors);

  return (
    <DataSubEntry>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="pot_fabric"
          label="Fabric"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.pot_fabric}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="pot_fabric_subtype"
          label="Sub-fabric"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.pot_fabric_subtype}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="pot_shape_vessel"
          label="Vessel shape"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.pot_shape_vessel}
          optionLabel="label"
          optionValue="value"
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
