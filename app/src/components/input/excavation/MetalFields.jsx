import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import Switch from '@mui/material/Switch';
import FormControlLabel from '@mui/material/FormControlLabel';
import LaunchIcon from '@mui/icons-material/Launch';
import ToggleButtons from '@mui/material/ToggleButtonGroup';

import { useStore } from '@/stores/store';
import { DataSubEntry } from 'components/layout/Sheets';
import {
  InputInteger,
  InputText,
  SingleSelect,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';

// Mapping of object_metal column -> vocab.terms.type used by the
// metal vocab seed (056_metal_vocab_seed.sql).
const METAL_FIELDS = [
  { name: 'metal_type',    termType: 'metal_type',    label: 'Type',    tip: 'Type of metal find (spill, slag, ore, ...).' },
  { name: 'metal_phase',   termType: 'metal_phase',   label: 'Phase',   tip: 'Stratigraphic phase.' },
  { name: 'metal_process', termType: 'metal_process', label: 'Process', tip: 'Metal composition class.' },
];

export function InventoryFields({ currData, setCurrData }) {
  const navigate = useNavigate();
  const bags = useStore(state => state.bags);
  const finds = useStore(state => state.finds);
  const terms = useStore(state => state.terms);

  // Local UI toggle — not a DB column.
  // Sync with currData so it is correct once async data arrives.
  const [isFind, setIsFind] = useState(false);
  useEffect(() => {
    setIsFind(!!currData?.artefact_parent);
  }, [currData?.artefact_parent]);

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
          toolTip='Object number: a numeric (integer) metal object number within the bag.'
        />
      </Grid>
      {isFind ? (
        <Grid size={{ xs: 12, sm: 6 }} sx={{
          order: { xs: 3, sm: 2 }
        }}>
          <SingleSelect
            name="artefact_parent"
            label="Special Find"
            currData={currData}
            setCurrData={setCurrData}
            options={finds}
            optionLabel="label"
            optionValue="value"
            endAdornment={(
              <InputAdornment position="end">
                <IconButton
                  aria-label="Open find"
                  onClick={() => currData?.artefact_parent && navigate(`/Find/${currData.artefact_parent}`)}
                  edge="end"
                  disabled={!currData?.artefact_parent}
                >
                  <LaunchIcon />
                </IconButton>
              </InputAdornment>
            )}
          />
        </Grid>
      ) : (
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
                  onClick={() => currData?.parent && navigate(`/Bag/Metal/${currData.parent}`)}
                  edge="end"
                  disabled={!currData?.parent}
                >
                  <LaunchIcon />
                </IconButton>
              </InputAdornment>
            )}
          />
        </Grid>
      )}
      <Grid
        size={{ xs: 8, sm: 3 }}
        sx={{
          order: { xs: 2, sm: 3 },
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: 1
        }}>
        <FormControlLabel
          control={
            <Switch
              checked={isFind}
              onChange={(e) => setIsFind(e.target.checked)}
              size="small"
            />
          }
          label="Find"
          title="Toggle to link this object to a Special Find instead of a bag."
        />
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
    <DataSubEntry heading="Metal Details" helpPage="Recording Guide/Finds and Samples Recording">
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
      <Grid size={{ xs: 12, sm: 6 }} />
      {METAL_FIELDS.map(({ name, termType, label, tip }) => (
        <Grid key={name} size={{ xs: 12, sm: 6 }}>
          <SingleSelect
            name={name}
            label={label}
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.[termType] || []}
            optionLabel="label"
            optionValue="value"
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
          toolTip="Per-object specialist notes (e.g. trace elements, composition detail)."
        />
      </Grid>
    </DataSubEntry>
  );
}
