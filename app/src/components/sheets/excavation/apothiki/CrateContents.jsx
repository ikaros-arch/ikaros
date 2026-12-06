import React, { useCallback, useEffect, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import MoveIcon from '@mui/icons-material/DriveFileMove';
import AddIcon from '@mui/icons-material/AddBox';
import { DataGrid } from '@mui/x-data-grid';
import { useStore } from '@/stores/store';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { makeRequest } from 'services/query';
import { buildCheckins, crateOptionLabel } from 'helpers/apothiki';
import { ScrollSheet } from 'components/layout/Sheets';
import { itemColumns } from './columns';
import AddItemsDialog from './AddItemsDialog';

const EMPTY_SELECTION = { type: 'include', ids: new Set() };

/**
 * What is in a crate now (its items whose latest check-in is 'present' here),
 * with a bulk move into another crate. A move is just a new check-in, with
 * method 'bulk' — see apothiki.checkin in migration 072.
 *
 * `onChanged` runs after a move, so the page can refresh counts.
 */
const CrateContents = ({ crate, onChanged }) => {
  // Moving and adding items are check-ins, so they follow the check-in
  // permission (which offline allows), not the crate's own edit access.
  const { canCreate: canCheckIn } = useMenuAccess('apothiki.check');
  const activeActor = useStore((state) => state.activeActor);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [targets, setTargets] = useState([]);
  const [target, setTarget] = useState(null);
  const [moving, setMoving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    if (!crate?.uuid) return;
    setLoading(true);
    try {
      setRows(await makeRequest('get', `list_apothiki_items?crate=eq.${crate.uuid}&order=kind,identifier`, {}, {}));
    } catch (error) {
      console.error('Could not load crate contents:', error);
      setRows([]);
    } finally {
      setLoading(false);
      setSelection(EMPTY_SELECTION);
    }
  }, [crate?.uuid]);

  useEffect(() => { load(); }, [load]);

  const openMove = async () => {
    setTarget(null);
    setDialogOpen(true);
    try {
      const crates = await makeRequest('get', `list_crates?active=is.true&uuid=neq.${crate.uuid}&order=identifier`, {}, {});
      setTargets(crates);
    } catch (error) {
      console.error('Could not load crates:', error);
      setTargets([]);
    }
  };

  const doMove = async () => {
    const items = rows.filter((r) => selection.ids.has(r.uuid));
    setMoving(true);
    try {
      const checkins = buildCheckins(items, {
        status: 'present',
        crate: target.uuid,
        method: 'bulk',
        actor: activeActor?.uuid,
        now: () => new Date(),
        newUuid: uuidv4,
      });
      await makeRequest('POST', 'edit_checkin', checkins, { Prefer: 'return=minimal' });
      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        messageText: `Moved ${items.length} ${items.length === 1 ? 'item' : 'items'} to crate ${target.identifier}.`,
      });
      setDialogOpen(false);
      await load();
      onChanged?.();
    } catch (error) {
      console.error('Move failed:', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: `Move failed.\n\n${error.response?.data?.message ?? error.message}`,
      });
    } finally {
      setMoving(false);
      setSnackbarOpen(true);
    }
  };

  const selected = selection.ids.size;

  return (
    <ScrollSheet id="contents" heading={`In this crate (${rows.length})`}>
      {canCheckIn && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mb: 1 }}>
          <Button
            startIcon={<AddIcon />}
            variant="outlined"
            disabled={!activeActor}
            onClick={() => setAddOpen(true)}
          >
            Add bags and finds
          </Button>
          <Button
            startIcon={<MoveIcon />}
            variant="outlined"
            disabled={selected === 0 || !activeActor}
            onClick={openMove}
          >
            Move {selected || ''} to another crate
          </Button>
        </Box>
      )}
      <DataGrid
        rows={rows}
        columns={itemColumns}
        getRowId={(row) => row.uuid}
        loading={loading}
        checkboxSelection={canCheckIn}
        disableRowSelectionOnClick
        rowSelectionModel={selection}
        onRowSelectionModelChange={setSelection}
        initialState={{ columns: { columnVisibilityModel: { uuid: false } } }}
        density="compact"
      />
      <AddItemsDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        crate={crate}
        onDone={async () => { await load(); onChanged?.(); }}
      />
      <Dialog open={dialogOpen} onClose={() => !moving && setDialogOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Move {selected} {selected === 1 ? 'item' : 'items'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            From crate {crate?.identifier}. Each item gets a new check-in into the crate you pick;
            the history here keeps the old one.
          </Typography>
          <Autocomplete
            options={targets}
            getOptionLabel={crateOptionLabel}
            isOptionEqualToValue={(a, b) => a.uuid === b.uuid}
            value={target}
            onChange={(_, value) => setTarget(value)}
            renderInput={(params) => <TextField {...params} label="Into crate" autoFocus />}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)} disabled={moving}>Cancel</Button>
          <Button variant="contained" onClick={doMove} disabled={!target || moving}>
            {moving ? 'Moving…' : 'Move'}
          </Button>
        </DialogActions>
      </Dialog>
    </ScrollSheet>
  );
};

export default CrateContents;
