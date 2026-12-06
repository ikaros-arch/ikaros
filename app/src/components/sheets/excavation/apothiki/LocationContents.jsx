import React, { useCallback, useEffect, useState } from 'react';
import { formatISO } from 'date-fns';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import AddIcon from '@mui/icons-material/Add';
import { DataGrid } from '@mui/x-data-grid';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { WALLS, defaultCrateProject, locationSheets, nextChildName, nextLevel } from 'helpers/apothiki';
import { ScrollSheet } from 'components/layout/Sheets';
import { crateOverviewColumns, locationOverviewColumns } from './columns';
import RoomWalls from './RoomWalls';

/** The kind a location's children have, and their default name. */
const CHILD = {
  building: { kind: 'room', label: 'Room' },
  room: { kind: 'stack', label: 'Stack' },
};

/** Which list_crates column puts a crate under this location (incl. its stacks). */
const CRATE_FILTER = { building: 'building', room: 'room', stack: 'location' };

const grid = (rows, columns, loading) => (
  <DataGrid
    rows={rows}
    columns={columns}
    getRowId={(row) => row.uuid}
    loading={loading}
    initialState={{ columns: { columnVisibilityModel: { uuid: false } } }}
    density="compact"
  />
);

/**
 * Right-hand sheets of a location: what it contains. A building lists its
 * rooms, a room its stacks; every level lists the crates in it, including
 * those in its stacks. "Add" buttons create the next room/stack/crate in
 * place — the reorganisation sets up many in a row, and opening a blank
 * form for each would be slow.
 *
 * `canEditLocations` (superuser/admin) gates adding rooms and stacks;
 * `canEditCrates` ("user"/specialist too) gates adding crates (072).
 */
const LocationContents = ({ location, canEditLocations, canEditCrates }) => {
  const activeActor = useStore((state) => state.activeActor);
  const projects = useStore((state) => state.projects) || [];
  const scopeProjects = useStore((state) => state.userSettings?.scopeProjects);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);
  const [children, setChildren] = useState([]);
  const [crates, setCrates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  // Bumped after an add, so the wall schematic re-reads the room too.
  const [version, setVersion] = useState(0);

  const child = CHILD[location?.kind];
  const sheets = locationSheets(location?.kind);
  const titleOf = (id) => sheets.find((s) => s.id === id)?.title;
  const canHoldCrates = location?.kind === 'room' || location?.kind === 'stack';

  const load = useCallback(async () => {
    if (!location?.uuid) return;
    setLoading(true);
    try {
      const filter = CRATE_FILTER[location.kind];
      const [kids, here] = await Promise.all([
        child
          ? makeRequest('get', `list_locations?parent=eq.${location.uuid}&order=wall,wall_order,name`, {}, {})
          : Promise.resolve([]),
        filter
          ? makeRequest('get', `list_crates?${filter}=eq.${location.uuid}&order=location_path,level,identifier`, {}, {})
          : Promise.resolve([]),
      ]);
      setChildren(kids);
      setCrates(here);
    } catch (error) {
      console.error('Could not load location contents:', error);
    } finally {
      setLoading(false);
    }
  }, [location?.uuid, location?.kind]);

  useEffect(() => { load(); }, [load]);

  const notify = (messageType, messageText) => {
    setSnackbarData({ actionType: 'new', messageType, messageText });
    setSnackbarOpen(true);
  };

  const create = async (table, row, describe) => {
    setBusy(true);
    try {
      const [made] = await makeRequest('POST', table, { ...row, updated_by: activeActor?.uuid ?? null }, { Prefer: 'return=representation' });
      notify('success', `${describe(made)} created.`);
      await load();
      setVersion((v) => v + 1);
    } catch (error) {
      notify('error', `Could not create it.\n\n${error.response?.data?.message ?? error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const addChild = () => create(
    'edit_location',
    { name: nextChildName(children, child.label), kind: child.kind, parent: location.uuid },
    (made) => made.name,
  );

  const addCrate = () => {
    const today = formatISO(new Date(), { representation: 'date' });
    const project = defaultCrateProject(projects, scopeProjects, today);
    if (!project) {
      notify('error', 'No project to file the crate under: set exactly one project in your data scope (Settings), then try again.');
      return;
    }
    const inStack = crates.filter((c) => c.location === location.uuid);
    create(
      'edit_crate',
      {
        project,
        location: location.uuid,
        level: location.kind === 'stack' ? nextLevel(inStack) : null,
      },
      (made) => `Crate ${made.identifier}`,
    );
  };

  return (
    <>
      {titleOf('children') && (
        <ScrollSheet id="children" heading={`${titleOf('children')} (${children.length})`}>
          {canEditLocations && (
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
              <Button startIcon={<AddIcon />} variant="outlined" onClick={addChild} disabled={busy}>
                Add {child.label.toLowerCase()}
              </Button>
            </Box>
          )}
          {grid(children, locationOverviewColumns, loading)}
        </ScrollSheet>
      )}
      {titleOf('walls') && (
        <ScrollSheet
          id="walls"
          heading={location.kind === 'stack'
            ? (location.wall
              ? `Along the ${WALLS.find((w) => w.value === location.wall)?.label.toLowerCase() ?? location.wall} wall`
              : 'Stacks not on a wall')
            : titleOf('walls')}
        >
          <RoomWalls
            key={version}
            roomUuid={location.kind === 'room' ? location.uuid : location.parent}
            onlyWall={location.kind === 'stack' ? (location.wall ?? null) : undefined}
            highlightStack={location.kind === 'stack' ? location.uuid : undefined}
          />
        </ScrollSheet>
      )}
      <ScrollSheet id="crates" heading={`Crates (${crates.length})`}>
        {canEditCrates && canHoldCrates && (
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
            <Button startIcon={<AddIcon />} variant="outlined" onClick={addCrate} disabled={busy}>
              Add crate here
            </Button>
          </Box>
        )}
        {grid(crates, crateOverviewColumns, loading)}
      </ScrollSheet>
    </>
  );
};

export default LocationContents;
