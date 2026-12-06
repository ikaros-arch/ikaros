import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import ToggleButtons from '@mui/material/ToggleButtonGroup';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import LaunchIcon from '@mui/icons-material/Launch';

import { useStore } from '@/stores/store';
import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputText,
  InputInteger,
  InputDecimal,
  SingleSelect,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';

const VOCAB_FIELDS = [
  { name: 'bone_name', label: 'Bone', tip: 'Anatomical name of the bone.' },
  { name: 'body_side', label: 'Body side', tip: 'Side of the body the bone is from.' },
  { name: 'bone_quantity', label: 'Quantity', tip: 'Quantity / completeness category.' },
  { name: 'bone_position_plane', label: 'Position plane', tip: 'Anatomical plane / position.' },
  { name: 'bone_appearance_side', label: 'Appearance side', tip: 'Side of the bone that is presenting.' },
];

const MEASUREMENT_FIELDS = [
  { name: 'bone_length', label: 'Length', unit: 'mm', tip: 'Maximum length of the bone.' },
  { name: 'bone_circumference_midshaft', label: 'Circumference (midshaft)', unit: 'mm', tip: 'Circumference at midshaft.' },
  { name: 'bone_width_epicondylar', label: 'Epicondylar width', unit: 'mm', tip: 'Width across the epicondyles.' },
  { name: 'bone_length_glenoid', label: 'Glenoid length', unit: 'mm', tip: 'Length of the glenoid cavity.' },
];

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
          toolTip='Object number: a numeric (integer) bone number within the bag.'
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }} sx={{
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
          endAdornment={(
            <InputAdornment position="end">
              <IconButton
                aria-label="Open bag"
                onClick={() => currData?.parent && navigate(`/Bag/HumanBone/${currData.parent}`)}
                edge="end"
                disabled={!currData?.parent}
              >
                <LaunchIcon />
              </IconButton>
            </InputAdornment>
          )}
        />
      </Grid>
      <Grid
        size={{ xs: 12, sm: 3 }}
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
          options={terms?.find_status}
          optionLabel="label"
          optionValue="value"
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
    <DataSubEntry heading="Human Bone Details" helpPage="Recording Guide/Finds and Samples Recording">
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
        <InputText
          name="bone_orientation"
          label="Orientation"
          value={currData?.bone_orientation}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip='Anatomical orientation of the bone (free text).'
        />
      </Grid>
      {VOCAB_FIELDS.map(({ name, label, tip }) => (
        <Grid key={name} size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name={name}
            label={label}
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.[name] || []}
            optionLabel="label"
            optionValue="value"
            toolTip={tip}
          />
        </Grid>
      ))}
      {MEASUREMENT_FIELDS.map(({ name, label, unit, tip }) => (
        <Grid key={name} size={{ xs: 6, sm: 3 }}>
          <InputDecimal
            name={name}
            label={label}
            value={currData?.[name]}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            min={0}
            step={0.01}
            unit={unit}
            toolTip={tip}
          />
        </Grid>
      ))}
      <Grid size={{ xs: 12 }}>
        <InputText
          name="specialist_comment"
          label="Specialist Comments"
          value={currData?.specialist_comment}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          inputProps={{ multiline: true, rows: 3 }}
          toolTip="Per-bone specialist notes."
        />
      </Grid>
    </DataSubEntry>
  );
}
