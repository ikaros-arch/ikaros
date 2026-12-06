import React, { useMemo } from 'react';
import Grid from '@mui/material/Grid';
import Typography from '@mui/material/Typography';
import {
  InputText,
  InputInteger,
  InputTextMulti,
  SingleSelect,
  CheckInput,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { LOCATION_KINDS, WALLS, parentOptions } from 'helpers/apothiki';
import { DataSubEntry } from 'components/layout/Sheets';

/**
 * Fields of one apothiki.location (#55): building → room → stack. Which
 * parent is offered follows the kind (072's trigger enforces the same), and
 * the wall fields only appear for stacks.
 */
const LocationFields = ({ currData, setCurrData, locations = [] }) => {
  const parents = useMemo(
    () => parentOptions(locations, currData?.kind, currData?.uuid),
    [locations, currData?.kind, currData?.uuid],
  );
  const onBlur = (data) => handleInputChange(data, currData, setCurrData);
  const isStack = currData?.kind === 'stack';
  const point = currData?.geom?.type === 'Point' ? currData.geom.coordinates : null;

  return (
    <DataSubEntry heading="Location">
      <Grid size={{ xs: 8 }}>
        <InputText
          name="name"
          label="Name"
          value={currData?.name}
          onBlur={onBlur}
          toolTip="Unique within the building or room it is in."
        />
      </Grid>
      <Grid size={{ xs: 4 }}>
        <SingleSelect
          name="kind"
          label="Kind"
          options={LOCATION_KINDS}
          optionLabel="label"
          optionValue="value"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="A building holds rooms; a room holds stacks and crates; a stack is a column of crates."
        />
      </Grid>
      {currData?.kind !== 'building' && (
        <Grid size={{ xs: 12 }}>
          <SingleSelect
            name="parent"
            label={isStack ? 'Room' : 'Building'}
            options={parents}
            optionLabel="path"
            optionValue="uuid"
            currData={currData}
            setCurrData={setCurrData}
            toolTip={isStack ? 'The room the stack stands in (required).' : 'The building the room is in, if any.'}
          />
        </Grid>
      )}
      {isStack && (
        <>
          <Grid size={{ xs: 6 }}>
            <SingleSelect
              name="wall"
              label="Wall"
              options={WALLS}
              optionLabel="label"
              optionValue="value"
              currData={currData}
              setCurrData={setCurrData}
              toolTip="The wall the stack stands against."
            />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <InputInteger
              name="wall_order"
              label="Order along wall"
              min={1}
              value={currData?.wall_order}
              onChange={onBlur}
              onBlur={onBlur}
              toolTip="1 is the first stack along that wall. Two stacks can't share a place."
            />
          </Grid>
        </>
      )}
      {point && (
        <Grid size={{ xs: 12 }}>
          {/* Shown, not edited: the point is set outside this form for now. */}
          <Typography variant="body2" color="text.secondary">
            Point (EPSG:32635): E {Number(point[0]).toFixed(2)}, N {Number(point[1]).toFixed(2)}
          </Typography>
        </Grid>
      )}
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
          toolTip="Untick for a place no longer used. Crates can't be moved into it, but its history stays."
        />
      </Grid>
    </DataSubEntry>
  );
};

export default LocationFields;
