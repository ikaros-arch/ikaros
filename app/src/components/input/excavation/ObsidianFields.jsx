import React, { useMemo } from 'react';
import Grid from '@mui/material/Grid';
import ToggleButtons from '@mui/material/ToggleButtonGroup';
import { useStore } from '@/stores/store';
import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputText,
  InputInteger,
  InputPercent,
  InputDecimal,
  SingleSelect,
  MultiSelect,
  CheckInput,
  JsonCommentsInput,
} from 'components/input/InputFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';


export function BagDetailFields({ currData, setCurrData }) {


  return (
    <DataSubEntry heading="Obsidian Bag Details" helpPage="Recording Guide/Finds and Samples Recording">
      <Grid size={{ xs: 12 }}>
        <InputInteger
          name="object_count"
          label="Total lithics in bag"
          value={currData?.object_count}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip='The total number of lithic objects in the bag.'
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
};

export const InventoryFields = ({ currData, setCurrData }) => {
  console.log("Render Obsidian Object InventoryFields")
  const finds = useStore(state => state.finds);
  const bags = useStore(state => state.bags);
  const userRole = useStore(state => state.userRole);
  const terms = useStore(state => state.terms);

  return (
    <Grid container spacing={1} size={{ xs: 12 }} sx={{
      padding: 1
    }}>
      <Grid size={{ xs: 4, sm: 3, md: 3 }} >
        <InputInteger
          name="identifier"
          label="Id"
          value={currData?.identifier}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip='Object number: a numeric (integer) find number.'
        />
      </Grid>
      { currData?.special_find ? (
      <Grid size={{ xs: 12, sm: 9, md: 6, xl: 6 }} sx={{
        order: { xs: 3, sm: 2 }
      }}>
        <SingleSelect
          name="artefact_parent"
          label="Special Find ID"
          currData={currData}
          setCurrData={setCurrData}
          options={finds}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      ) : (
      <Grid size={{ xs: 12, sm: 9, md: 6, xl: 6 }} sx={{
        order: { xs: 3, sm: 2 }
      }}>
        <SingleSelect
          name="parent"
          label="Parent Bag"
          currData={currData}
          setCurrData={setCurrData}
          options={bags}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      )}
      <Grid
        size={{ xs: 12, sm: 12, md: 6, xl: 3 }}
        sx={{
          order: { xs: 2, sm: 3 },
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center'
        }}>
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

export function ObjectDetailFields({ currData, setCurrData }) {
  const actors = useStore(state => state.actors);
  const terms = useStore(state => state.terms);
  const activeActor = useStore(state => state.activeActor);

  // Sort actors to show active actor at the top
  const sortedActors = useMemo(() => {
    if (!activeActor?.uuid || !actors) return actors;
    
    const activeActorEntry = actors.find(actor => actor.uuid === activeActor.uuid);
    const otherActors = actors.filter(actor => actor.uuid !== activeActor.uuid);
    
    return activeActorEntry ? [activeActorEntry, ...otherActors] : actors;
  }, [actors, activeActor?.uuid]);

  return (
    <DataSubEntry heading="Lithic Details">
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="analysed_by"
          label="Analysed by"
          currData={currData}
          setCurrData={setCurrData}
          options={sortedActors}
          optionLabel="name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <CheckInput
          name="special_find"
          label="Special Find"
          currData={currData}
          setCurrData={setCurrData}
          toolTip='Is this recorded as a Special Find?'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="obsidian_raw_material"
          label="Raw Material"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.obsidian_raw_material}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="obsidian_blank"
          label="Blank Type"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.obsidian_blank}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="obsidian_portion_represented"
          label="Portion Represented"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.obsidian_portion_represented}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <InputPercent
          name="obsidian_cortex_represented"
          label="Cortex represented"
          value={currData?.obsidian_cortex_represented}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Percent of cortex represented.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="obsidian_platform"
          label="Platform"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.obsidian_platform}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <MultiSelect
          name="obsidian_distal"
          label="Distal"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.obsidian_distal}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <CheckInput
          name="obsidian_use"
          label="Use traces"
          currData={currData}
          setCurrData={setCurrData}
          toolTip='Traces of use.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <SingleSelect
          name="obsidian_condition"
          label="Condition"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.obsidian_condition}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <InputInteger
          name="obsidian_scar_number"
          label="Number of scars"
          value={currData?.obsidian_scar_number}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip='Count of dorsal scars (removals) visible on the artefact.'
        />
      </Grid>
    </DataSubEntry>
  );
};

export const DimensionsFields = ({ currData, setCurrData }) => {
  console.log("Render DimensionsFields")
  return (
    <DataSubEntry heading={"Dimensions"}>
      <Grid size={{ xs: 4 }}>
        <InputDecimal
          name="obsidian_length"
          label="Length"
          value={currData?.obsidian_length}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="mm"
          toolTip='Length in millimetres.'
        />
      </Grid>
      <Grid size={{ xs: 4 }}>
        <InputDecimal
          name="obsidian_width"
          label="Width"
          value={currData?.obsidian_width}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="mm"
          toolTip='Width in millimetres.'
        />
      </Grid>
      <Grid size={{ xs: 4 }}>
        <InputDecimal
          name="obsidian_thickness"
          label="Thickness"
          value={currData?.obsidian_thickness}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          unit="mm"
          toolTip='Thickness in millimetres.'
        />
      </Grid>
    </DataSubEntry>
  );
};

export const RetouchFields = ({ currData, setCurrData }) => {
  console.log("Render RetouchFields")
  const terms = useStore(state => state.terms);
  
  return (
    <DataSubEntry heading={"Retouch data"}>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
        <CheckInput
          name="obsidian_retouch"
          label="Retouch"
          currData={currData}
          setCurrData={setCurrData}
          toolTip='Traces of retouching.'
        />
      </Grid>

      { currData?.obsidian_retouch && (
        <Grid container size={{ xs: 12, sm: 6, md: 6, xl: 6 }}>
          <Grid size={{ xs: 12 }}>
            <MultiSelect
              name="obsidian_retouch_implements"
              label="Retouch implements"
              currData={currData}
              setCurrData={setCurrData}
              options={terms.obsidian_retouch}
              optionLabel="label"
              optionValue="value"
            />
          </Grid>
          <Grid size={{ xs: 12 }}>
            <MultiSelect
              name="obsidian_retouch_notch"
              label="Retouch notch"
              currData={currData}
              setCurrData={setCurrData}
              options={terms.obsidian_retouch}
              optionLabel="label"
              optionValue="value"
            />
          </Grid>
          <Grid size={{ xs: 12 }}>
            <MultiSelect
              name="obsidian_retouch_point"
              label="Retouch point"
              currData={currData}
              setCurrData={setCurrData}
              options={terms.obsidian_retouch}
              optionLabel="label"
              optionValue="value"
            />
          </Grid>
        </Grid>
      )}

    </DataSubEntry>
  );
};

export const InterpretationFields = ({ currData, setCurrData }) => {
  console.log("Render InterpretationFields")
  return (
    <DataSubEntry heading={"Interpretation"}>
      <Grid size={{ xs: 12, sm: 6, lg: 9, xl: 9 }}>
        <InputText
          name="obsidian_interpret_cat"
          label="Interpretative Category"
          value={currData?.obsidian_interpret_cat}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Interpretative category for the object.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, lg: 3, xl: 3 }}>
        <CheckInput
          name="obsidian_drawing"
          label="Drawing"
          currData={currData}
          setCurrData={setCurrData}
          toolTip='The object is selected for drawing.'
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <JsonCommentsInput
            name="obsidian_comment"
            label="Comments"
            currData={currData}
            setCurrData={setCurrData}
          />
      </Grid>
    </DataSubEntry>
  );
};