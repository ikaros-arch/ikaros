import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import LaunchIcon from '@mui/icons-material/Launch';

import { useStore } from '@/stores/store';
import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputText,
  InputInteger,
  SingleSelect,
  MultiSelect,
  CheckInput,
  ToggleButtons,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';

export function InventoryFields({ currData, setCurrData }) {
  const navigate = useNavigate();
  const bags = useStore(state => state.bags);
  const terms = useStore(state => state.terms);

  return (
    <Grid container spacing={1} size={{ xs: 12 }} sx={{
      padding: 1
    }}>
      <Grid size={{ xs: 4, sm: 3 }}>
        <InputInteger
          name="identifier"
          label="Id"
          value={currData?.identifier}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip="Object number: a numeric (integer) sherd number within the bag."
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9 }} sx={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
        <ToggleButtons
          name="status"
          label="Status"
          currData={currData}
          setCurrData={setCurrData}
          options={terms?.find_status}
          optionLabel="label"
          optionValue="value"
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <SingleSelect
          name="parent"
          label="Parent Bag"
          currData={currData}
          setCurrData={setCurrData}
          options={bags}
          optionLabel="label"
          optionValue="value"
          endAdornment={(
            <InputAdornment position="end">
              <IconButton
                aria-label="Open bag"
                onClick={() => currData?.parent && navigate(`/Bag/Pottery/${currData.parent}`)}
                edge="end"
                disabled={!currData?.parent}
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
    </Grid>
  );
}

export function ObjectDetailFields({ currData, setCurrData }) {
  const actors = useStore(state => state.actors);
  const terms = useStore(state => state.terms);
  const activeActor = useStore(state => state.activeActor);

  const sortedActors = useMemo(() => {
    if (!activeActor?.uuid || !actors) return actors;
    const active = actors.find(a => a.uuid === activeActor.uuid);
    const others = actors.filter(a => a.uuid !== activeActor.uuid);
    return active ? [active, ...others] : actors;
  }, [actors, activeActor?.uuid]);

  return (
    <>
      <DataSubEntry heading="Classification" helpPage="Recording Guide/Finds and Samples Recording">
        <Grid size={{ xs: 12, sm: 6 }}>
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
        <Grid size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name="pot_fabric"
            label="Fabric"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_fabric || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Fabric class of the sherd."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name="pot_fabric_subtype"
            label="Fabric subtype"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_fabric_subtype || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Fabric subtype (where applicable)."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name="pot_shape_sherd"
            label="Shape (sherd)"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_shape_sherd || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Shape class of the sherd."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name="pot_shape_vessel"
            label="Shape (vessel)"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_shape_vessel || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Inferred vessel shape."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name="pot_wear"
            label="Wear"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_wear || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Degree of wear on the sherd."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name="pot_features"
            label="Features"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_features || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Notable surface or paste features."
          />
        </Grid>
      </DataSubEntry>

      <DataSubEntry heading="Surface treatment">
        <Grid size={{ xs: 12 }}>
          <MultiSelect
            name="pot_decoration"
            label="Decoration"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_decoration || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Decorative techniques present on the sherd (select all that apply)."
          />
        </Grid>
        <Grid size={{ xs: 12 }}>
          <MultiSelect
            name="pot_surface"
            label="Surface treatment"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.pot_surface || []}
            optionLabel="label"
            optionValue="value"
            toolTip="Surface treatments applied to the sherd (select all that apply)."
          />
        </Grid>
      </DataSubEntry>

      <DataSubEntry heading="Attributes">
        <Grid size={{ xs: 12, sm: 4 }}>
          <InputText
            name="size_sherd"
            label="Size"
            value={currData?.size_sherd}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip="Size of the sherd (e.g. small, medium, large)."
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 2 }}>
          <CheckInput
            name="wheelmade"
            label="Wheelmade"
            currData={currData}
            setCurrData={setCurrData}
            toolTip="Is the sherd wheel-made?"
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 2 }}>
          <CheckInput
            name="burning"
            label="Burning"
            currData={currData}
            setCurrData={setCurrData}
            toolTip="Evidence of burning or fire damage."
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 2 }}>
          <CheckInput
            name="kastri"
            label="Kastri"
            currData={currData}
            setCurrData={setCurrData}
            toolTip="Kastri ware."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <InputText
            name="impressions"
            label="Impressions"
            value={currData?.impressions}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip="Impressions on the sherd (cord, mat, etc.)."
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <InputText
            name="pottersmarks"
            label="Potter's marks"
            value={currData?.pottersmarks}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip="Potter's marks or graffiti."
          />
        </Grid>
      </DataSubEntry>

      <DataSubEntry heading="Notes">
        <Grid size={{ xs: 12 }}>
          <InputText
            name="description"
            label="Description"
            value={currData?.description}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            inputProps={{ multiline: true, rows: 3 }}
            toolTip="Free-text description of the sherd."
          />
        </Grid>
      </DataSubEntry>
    </>
  );
}
