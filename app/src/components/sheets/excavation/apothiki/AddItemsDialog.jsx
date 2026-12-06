import React, { useEffect, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { DataGrid } from '@mui/x-data-grid';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { ADD_ITEMS_LIMIT, addItemsQuery, addableItems, buildCheckins } from 'helpers/apothiki';
import { itemColumns } from './columns';

const EMPTY_SELECTION = { type: 'include', ids: new Set() };

/** Where each row is now, so moving an item out of another crate is visible. */
const columns = [
  ...itemColumns.slice(0, 6),
  { field: 'crate_identifier', headerName: 'Now in', flex: 1, valueGetter: (v, row) => (row.crate ? `Crate ${v}` : (row.checkin_status === 'absent' ? 'Absent' : '—')) },
];

/**
 * Bulk check-in of bags and finds into one crate (#55). Pick a trench, and
 * optionally a collection date and "only items not in a crate", then tick
 * rows. Each ticked item gets a 'present' check-in with method 'bulk'.
 * That is the same thing a scan writes, so an item in another crate simply
 * moves, and its history keeps the old check-in.
 *
 * `onDone` runs after a successful check-in.
 */
const AddItemsDialog = ({ open, onClose, crate, onDone }) => {
  const trenches = useStore((state) => state.trenches) || [];
  const activeActor = useStore((state) => state.activeActor);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);
  const [trench, setTrench] = useState(null);
  const [date, setDate] = useState('');
  const [onlyUnstored, setOnlyUnstored] = useState(true);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const [saving, setSaving] = useState(false);

  const query = addItemsQuery({ trench: trench?.uuid, date: date || null, onlyUnstored });

  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    if (!open || !query) { setRows([]); return undefined; }
    let live = true;
    setLoading(true);
    makeRequest('get', query, {}, {})
      .then((data) => { if (live) setRows(addableItems(data ?? [], crate?.uuid)); })
      .catch((error) => { console.error('Could not load items:', error); if (live) setRows([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [open, query, crate?.uuid]);

  const selected = selection.type === 'include'
    ? rows.filter((r) => selection.ids.has(r.uuid))
    : rows.filter((r) => !selection.ids.has(r.uuid));

  const checkIn = async () => {
    setSaving(true);
    try {
      const checkins = buildCheckins(selected, {
        status: 'present',
        crate: crate.uuid,
        method: 'bulk',
        actor: activeActor?.uuid,
        now: () => new Date(),
        newUuid: uuidv4,
      });
      await makeRequest('POST', 'edit_checkin', checkins, { Prefer: 'return=minimal' });
      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        messageText: `Checked ${selected.length} ${selected.length === 1 ? 'item' : 'items'} into crate ${crate.identifier}.`,
      });
      onDone?.();
      onClose();
    } catch (error) {
      console.error('Bulk check-in failed:', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: `Check-in failed.\n\n${error.response?.data?.message ?? error.message}`,
      });
    } finally {
      setSaving(false);
      setSnackbarOpen(true);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="md">
      <DialogTitle>Add bags and finds to crate {crate?.identifier}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', mt: 1, mb: 2 }}>
          <Autocomplete
            sx={{ minWidth: 220, flex: 1 }}
            options={trenches}
            getOptionLabel={(t) => t?.title ?? t?.identifier ?? ''}
            isOptionEqualToValue={(a, b) => a.uuid === b.uuid}
            value={trench}
            onChange={(_, value) => setTrench(value)}
            renderInput={(params) => <TextField {...params} label="Trench" autoFocus />}
          />
          <TextField
            label="Collected on"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <FormControlLabel
            control={<Checkbox checked={onlyUnstored} onChange={(e) => setOnlyUnstored(e.target.checked)} />}
            label="Only items not in a crate"
          />
        </Box>
        {!query ? (
          <Typography variant="body2" color="text.secondary">Pick a trench to list its bags and finds.</Typography>
        ) : (
          <>
            {rows.length >= ADD_ITEMS_LIMIT && (
              <Typography variant="body2" color="warning.main" sx={{ mb: 1 }}>
                Showing the first {ADD_ITEMS_LIMIT}. Narrow it down with a date.
              </Typography>
            )}
            <Box sx={{ height: 400 }}>
              <DataGrid
                rows={rows}
                columns={columns}
                getRowId={(r) => r.uuid}
                loading={loading}
                checkboxSelection
                disableRowSelectionOnClick
                rowSelectionModel={selection}
                onRowSelectionModelChange={setSelection}
                initialState={{ columns: { columnVisibilityModel: { uuid: false } } }}
                density="compact"
              />
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={checkIn} disabled={selected.length === 0 || saving || !activeActor}>
          {saving ? 'Checking in…' : `Check in ${selected.length || ''}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AddItemsDialog;
