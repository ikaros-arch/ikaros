import React from 'react';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import { InputTextMulti, CheckInput } from 'components/input/InputFields';
import {
  ViewText,
  ViewCheck
} from 'components/visualisations/ViewFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';
import { DataSubEntry, DataSubView } from 'components/layout/Sheets';

const ArchFields = ({ currData, setCurrData }) => {
  console.log("Render ArchaeologicalFields")
  const userRole = useStore(state => state.userRole);
  const heading = "Field data";

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewText
          label="Excavations"
          value={currData?.arch_excavations}
        />
        {false && (
          <ViewCheck
            label="Visited"
            value={currData?.arch_visited}
          />
        )}
      </DataSubView>
    );
  }
  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12 }} >
        <InputTextMulti
          name="arch_excavations"
          label="Excavations"
          value={currData?.arch_excavations}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={3}
        />
      </Grid>
      {false && (
      <Grid size={{ xs: 3 }} >
        <CheckInput
          name="arch_visited"
          label="Visited"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
        )}
    </DataSubEntry>
  );
};

export default ArchFields;