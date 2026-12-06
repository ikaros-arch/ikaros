import React from 'react';
import Grid from '@mui/material/Grid';
import {
  InputText,
  SingleSelect,
} from 'components/input/InputFields';
import { useStore } from '@/stores/store';
import {
  handleInputChange,
} from 'helpers/buttonActions';
import { DataSubEntry, DataSubView } from 'components/layout/Sheets';
import {
  ViewText,
  ViewSingleSelect,
} from 'components/visualisations/ViewFields';

const VisFields = ({ currData, setCurrData }) => {
  console.log("Render VisualFields")
  const terms = useStore(state => state.terms);
  const heading = "Object description";

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewSingleSelect
          label="Visual Type"
          value={currData?.vis_type}
          options={terms?.vis_type}
          optionLabel="term_name"
          optionValue="uuid"
          link={`../Vocabulary/Term/${currData?.vis_type}`}
        />
        <ViewSingleSelect
          label="Material"
          value={currData?.vis_material}
          options={terms?.vis_material}
          optionLabel="term_name"
          optionValue="uuid"
          link={`../Vocabulary/Term/${currData?.vis_material}`}
        />
        <ViewText
          label="Size"
          value={currData?.vis_size}
        />
        <ViewText
          label="Provenance"
          value={currData?.vis_provenance}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12, sm: 12, md: 6, xl: 6 }}>
        <SingleSelect
          name="vis_type"
          label="Visual Type"
          currData={currData}
          setCurrData={setCurrData}
          options={terms?.vis_type}
          optionLabel="term_name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, md: 6, xl: 6 }}>
        <SingleSelect
          name="vis_material"
          label="Material"
          currData={currData}
          setCurrData={setCurrData}
          options={terms?.vis_material}
          optionLabel="term_name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 6, xl: 6 }} >
        <InputText
          label="Size"
          name="vis_size"
          value={currData?.vis_size}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 6, xl: 6 }} >
        <InputText
          label="Provenance"
          name="vis_provenance"
          value={currData?.vis_provenance}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
    </DataSubEntry>
  );
};

export default VisFields;