import React from 'react';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import {
  InputText,
  InputInteger,
  ToggleButtons,
  JsonCommentsInput
} from 'components/input/InputFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';
import { TextEditor } from 'components/input/MarkDownEditor'
import { DataSubEntry } from 'components/layout/Sheets';

// idAsText: render the identifier as a free-text input instead of an
// integer. Used for trenches, whose codes are alphanumeric (e.g. "K25A",
// "T3-N"), unlike contexts whose identifiers are sequential integers.
export const InventoryFields = ({ currData, setCurrData, idAsText = false }) => {
  console.log("Render CommonFields")
  const userRole = useStore(state => state.userRole);
  const terms = useStore(state => state.terms);

  return (
    <Grid container spacing={1} size={{ xs:12 }} sx={{
      padding: 1
    }}>
      <Grid
        size={{ xs:12 }}
        sx={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
        }}>
        <ToggleButtons
          name="status"
          label="Status"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.context_status}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 4, sm: 3, md: 3 }}>
        {idAsText ? (
          <InputText
            name="identifier"
            label="Id"
            value={currData?.identifier}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip='Trench code: alphanumeric identifier (e.g. "K25A", "T3-N").'
          />
        ) : (
          <InputInteger
            name="identifier"
            label="Id"
            value={currData?.identifier}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            min={0}
            toolTip='Context number: a numeric (integer) context number.'
          />
        )}
      </Grid>
      <Grid size={{ xs: 8, sm: 9, md: 9 }}>
        <InputText
          name="title"
          label="Name"
          value={currData?.title}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip={'A short, descriptive title for the context.'}
        />
      </Grid>
    </Grid>
  );
};

export const DescriptionFields = ({ currData, setCurrData }) => {

  return (
    <DataSubEntry heading={"Description"} helpPage="Recording Guide/Recording Guide">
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

export const InterpretationFields = ({ currData, setCurrData }) => {
  console.log("Render InterpretationFields")

  return (
    <DataSubEntry heading={"Interpretation"}>
      <Grid size={{ xs: 12 }}>
        <JsonCommentsInput
          name="interpretation"
          label="Add your interpretation"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
    </DataSubEntry>
  );
};