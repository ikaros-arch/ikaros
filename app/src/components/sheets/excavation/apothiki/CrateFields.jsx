import React, { useMemo } from 'react';
import Grid from '@mui/material/Grid';
import { useStore } from '@/stores/store';
import {
  InputText,
  InputInteger,
  InputTextMulti,
  SingleSelect,
  CheckInput,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { crateLocationOptions } from 'helpers/apothiki';
import { DataSubEntry } from 'components/layout/Sheets';
import { ViewText } from 'components/visualisations/ViewFields';

/**
 * Fields of one apothiki.crate (#55). `locations` are rows of
 * api.list_locations; only rooms and stacks are offered (072's trigger
 * refuses anything else).
 */
const CrateFields = ({ currData, setCurrData, locations = [] }) => {
  const projects = useStore((state) => state.projects) || [];
  const locationOptions = useMemo(
    () => crateLocationOptions(locations, currData?.location),
    [locations, currData?.location],
  );
  const onBlur = (data) => handleInputChange(data, currData, setCurrData);

  return (
    <DataSubEntry heading="Crate">
      <Grid size={{ xs: 4, sm: 3 }}>
        {/* Read-only: numbers come from apothiki.crate_number_seq (072). A
            typed number does not advance the sequence, so a later new crate
            could be given the same one and fail to save. A correction is
            made in the database, together with the sequence. */}
        <ViewText
          label="Crate no."
          value={currData?.identifier == null ? '' : String(currData.identifier)}
          toolTip="Printed large on the crate label. Given automatically when the crate is saved, and never changed here."
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9 }}>
        <InputText
          name="title"
          label="Title"
          value={currData?.title}
          onBlur={onBlur}
          toolTip="What the crate holds, in a few words. Printed on the label."
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9 }}>
        <SingleSelect
          name="project"
          label="Project"
          options={projects}
          optionLabel="title"
          optionValue="uuid"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="Printed on the label."
        />
      </Grid>
      <Grid size={{ xs: 4, sm: 3 }}>
        <InputInteger
          name="year"
          label="Year"
          value={currData?.year}
          onChange={onBlur}
          onBlur={onBlur}
          toolTip="The year the crate was set up. Printed on the label."
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9 }}>
        <SingleSelect
          name="location"
          label="Location"
          options={locationOptions}
          optionLabel="path"
          optionValue="uuid"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="A room, or a stack in a room. Leave empty while the crate is not yet placed."
        />
      </Grid>
      <Grid size={{ xs: 4, sm: 3 }}>
        <InputInteger
          name="level"
          label="Level"
          min={1}
          value={currData?.level}
          onChange={onBlur}
          onBlur={onBlur}
          toolTip="Height in the stack: 1 is the bottom crate."
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="comment"
          label="Comment"
          value={currData?.comment}
          onBlur={onBlur}
          rows={3}
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <CheckInput
          name="active"
          label="In use"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="Untick for a crate that has been emptied and retired. It stays in the history."
        />
      </Grid>
    </DataSubEntry>
  );
};

export default CrateFields;
