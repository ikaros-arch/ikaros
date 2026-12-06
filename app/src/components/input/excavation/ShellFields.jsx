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
  InputText,
  InputInteger,
  SingleSelect,
  CheckInput,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';

// Mapping of object_shell column -> vocab.terms.type used by the
// shell vocab seed (object_shell_vocab_seed.sql in K25 / collate_csv).
const TAXONOMY_FIELDS = [
  { name: 'family',        termType: 'shell_family',        label: 'Family',        tip: 'Shell family.' },
  { name: 'species',       termType: 'shell_species',       label: 'Species',       tip: 'Shell species (where identifiable).' },
  { name: 'anatomical_id', termType: 'shell_anatomical_id', label: 'Anatomical ID', tip: 'Anatomical part (e.g. valve, apex, columella).' },
  { name: 'valve',         termType: 'shell_valve',         label: 'Valve',         tip: 'Left, right, or paired valve.' },
  { name: 'size_class',    termType: 'shell_size',          label: 'Size class',    tip: 'Specimen size class.' },
  { name: 'state',         termType: 'shell_state',         label: 'State',         tip: 'Preservation / completeness state.' },
];

// Modification fields: each pair is a vocab single-select describing
// the cause/category, plus a free-text detail column.
const MODIFICATION_FIELDS = [
  { name: 'perforation', detail: 'perforation_detail', termType: 'shell_perforation', label: 'Perforation', tip: 'Type / cause of perforation.' },
  { name: 'boring',      detail: 'boring_detail',      termType: 'shell_perforation', label: 'Boring',      tip: 'Type / cause of boring.' },
  { name: 'fire',        detail: 'fire_detail',        termType: 'shell_perforation', label: 'Fire',        tip: 'Fire-related modification.' },
];

const ECOLOGY_FIELDS = [
  { name: 'littoral_zone', termType: 'shell_littoral_zone', label: 'Littoral zone', tip: 'Inferred littoral zone.' },
  { name: 'environment',   termType: 'shell_environment',   label: 'Environment',   tip: 'Inferred environment.' },
  { name: 'substrate',     termType: 'shell_substrate',     label: 'Substrate',     tip: 'Inferred substrate.' },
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
          toolTip='Object number: a numeric (integer) shell number within the bag.'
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
                  onClick={() => currData?.parent && navigate(`/Bag/Shell/${currData.parent}`)}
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
    <>
      <DataSubEntry heading="Taxonomy" helpPage="Recording Guide/Finds and Samples Recording">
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
        {TAXONOMY_FIELDS.map(({ name, termType, label, tip }) => (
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
      </DataSubEntry>

      <DataSubEntry heading="Modifications">
        <Grid size={{ xs: 6, sm: 3 }}>
          <CheckInput
            name="has_toolmark"
            label="Toolmark"
            currData={currData}
            setCurrData={setCurrData}
            toolTip='Visible toolmark on the specimen.'
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 9 }}>
          <InputText
            name="tool_detail"
            label="Toolmark detail"
            value={currData?.tool_detail}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip='Description of the toolmark (free text).'
          />
        </Grid>
        {MODIFICATION_FIELDS.map(({ name, detail, termType, label, tip }) => (
          <React.Fragment key={name}>
            <Grid size={{ xs: 12, sm: 4 }}>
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
            <Grid size={{ xs: 12, sm: 8 }}>
              <InputText
                name={detail}
                label={`${label} detail`}
                value={currData?.[detail]}
                onBlur={(data) => handleInputChange(data, currData, setCurrData)}
                toolTip={`Free-text detail for ${label.toLowerCase()}.`}
              />
            </Grid>
          </React.Fragment>
        ))}
        <Grid size={{ xs: 12 }}>
          <SingleSelect
            name="taphonomic_processes"
            label="Taphonomic processes"
            currData={currData}
            setCurrData={setCurrData}
            options={terms?.shell_taphonomy || []}
            optionLabel="label"
            optionValue="value"
            toolTip='Dominant taphonomic process visible on the specimen.'
          />
        </Grid>
      </DataSubEntry>

      <DataSubEntry heading="Ecology">
        {ECOLOGY_FIELDS.map(({ name, termType, label, tip }) => (
          <Grid key={name} size={{ xs: 12, sm: 4 }}>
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
      </DataSubEntry>

      <DataSubEntry heading="Notes">
        <Grid size={{ xs: 12 }}>
          <InputText
            name="notes"
            label="Notes"
            value={currData?.notes}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            inputProps={{ multiline: true, rows: 2 }}
            toolTip='Per-shell field/lab notes.'
          />
        </Grid>
        <Grid size={{ xs: 12 }}>
          <InputText
            name="specialist_comment"
            label="Specialist Comments"
            value={currData?.specialist_comment}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            inputProps={{ multiline: true, rows: 3 }}
            toolTip="Per-shell specialist notes."
          />
        </Grid>
      </DataSubEntry>
    </>
  );
}
