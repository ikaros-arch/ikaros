import React, { useEffect, useState } from 'react';
import Typography from '@mui/material/Typography';
import { makeRequest } from 'services/query';
import { ScrollSheet } from 'components/layout/Sheets';
import RoomWalls from './RoomWalls';

/**
 * Where a crate stands: its room's schematic with the crate lit up. The
 * room comes from api.list_crates (edit_crate carries only the location).
 * Follows the *saved* location — re-read when the crate's location changes.
 */
const CrateWhere = ({ crate }) => {
  const [placed, setPlaced] = useState(null);

  useEffect(() => {
    if (!crate?.uuid) return;
    let live = true;
    makeRequest('get', `list_crates?uuid=eq.${crate.uuid}&select=room,location_path,location,location_kind`, {}, {})
      .then(([row]) => { if (live) setPlaced(row ?? null); })
      .catch((error) => console.error('Could not load where the crate is:', error));
    return () => { live = false; };
  }, [crate?.uuid, crate?.location]);

  return (
    <ScrollSheet id="where" heading={placed?.location_path ? `Where: ${placed.location_path}` : 'Where'}>
      {placed?.room ? (
        <RoomWalls
          key={`${placed.room}-${placed.location}`}
          roomUuid={placed.room}
          highlightStack={placed.location_kind === 'stack' ? placed.location : undefined}
          highlightCrate={crate.uuid}
        />
      ) : (
        <Typography variant="body2" color="text.secondary">Not placed in a room yet.</Typography>
      )}
    </ScrollSheet>
  );
};

export default CrateWhere;
