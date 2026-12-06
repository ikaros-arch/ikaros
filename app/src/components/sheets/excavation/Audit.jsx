import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogActions from '@mui/material/DialogActions';
import Alert from '@mui/material/Alert';
import UndoIcon from '@mui/icons-material/Undo';
import { ViewTable } from 'components/layout/Table';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import DiffViewer from 'components/visualisations/DiffViewer';

import { isUUID } from 'helpers/validation';
import { standardColDef, jsonColDef, colDef } from '@/helpers/renderers';
import { ScrollSheet, SubHeading } from 'components/layout/Sheets';
import { useOfflineStatus } from 'hooks/useOfflineStatus';

const listColumns = [
  colDef.uuid,
  standardColDef('event_id', 'ID'),
  jsonColDef('changed_fields', 'Old'),
  jsonColDef('row_data', 'New'),
  standardColDef('action', 'Action'),
  standardColDef('action_tstamp_tx', 'Timestamp', 2),
  standardColDef('actor', 'Actor'),
];

const actionLabel = (action) => {
  if (action === 'U') return 'update';
  if (action === 'I') return 'insert';
  if (action === 'D') return 'delete';
  return action;
};

const rollbackDescription = (action) => {
  if (action === 'U') return 'The changed fields will be reset to their previous values. Subsequent edits to other fields are preserved.';
  if (action === 'I') return 'The row created by this event will be deleted.';
  if (action === 'D') return 'The deleted row will be re-inserted. All other rows deleted in the same transaction (cascade) will also be restored.';
  return '';
};

const Audit = ({ parent }) => {
  console.log("Render Audit");

  const { id } = useParams();
  const uuid = useStore(state => state.currUuid);
  const selRow = useStore(state => state.selRow);
  const userRole = useStore(state => state.userRole);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const { offline } = useOfflineStatus();

  let apiTable;
  if (isUUID(id)){
    apiTable = `view_audit?row_uuid=eq.${id}&order=action_tstamp_tx.desc`;
  } else if (uuid){
    apiTable = `view_audit?row_uuid=eq.${uuid}&order=action_tstamp_tx.desc`;
  }

  const canRollback = userRole === 'admin'
    && selRow?.uuid
    && ['U', 'I', 'D'].includes(selRow?.action);

  const handleRollback = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await makeRequest(
        'post',
        'rpc/audit_rollback_event',
        { p_event_uuid: selRow.uuid }
      );
      setResult(res);
      setConfirmOpen(false);
      setRefreshKey(k => k + 1);
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || 'Rollback failed');
    } finally {
      setBusy(false);
    }
  };

  if (offline) {
    // Change history (view_audit, ~2.7M rows) is deliberately not part of the offline snapshot.
    return (
      <ScrollSheet id="audit">
        <Alert severity="info" sx={{ m: 2 }}>
          Change history isn't available offline. It will show again once you're back online.
        </Alert>
      </ScrollSheet>
    );
  }

  return (
    <ScrollSheet id="audit" >
      <div className="thirtyheight" >
        <ViewTable
          key={refreshKey}
          columns={listColumns}
          listTable={apiTable}
        />
      </div>
      <div className="halfheight" >
        <Grid container spacing={2} sx={{
          paddingTop: 2
        }} >
          <SubHeading heading='Audit Details' />
          {userRole === 'admin' && (
            <Grid size={{ xs: 12 }} >
              <Stack direction="row" spacing={2} sx={{
                alignItems: "center"
              }}>
                <Button
                  variant="contained"
                  color="warning"
                  size="small"
                  startIcon={<UndoIcon />}
                  disabled={!canRollback || busy}
                  onClick={() => { setError(null); setResult(null); setConfirmOpen(true); }}
                >
                  Roll back this event
                </Button>
                {result && (
                  <Alert severity="success" sx={{ py: 0 }}>
                    Restored {result.restored_count} row{result.restored_count === 1 ? '' : 's'} in {result.schema_name}.{result.table_name}
                  </Alert>
                )}
                {error && (
                  <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>
                )}
              </Stack>
            </Grid>
          )}
          <Grid size={{ xs: 12 }} >
            <DiffViewer oldData={JSON.stringify(selRow?.old_data, null, 2)} newData={JSON.stringify(selRow?.new_data, null, 2)} />
          </Grid>
        </Grid>
      </div>
      <Dialog open={confirmOpen} onClose={() => !busy && setConfirmOpen(false)}>
        <DialogTitle>Roll back {actionLabel(selRow?.action)} event?</DialogTitle>
        <DialogContent>
          <DialogContentText component="div">
            <p>{rollbackDescription(selRow?.action)}</p>
            <p>
              <strong>Table:</strong> {selRow?.table_name || '—'}<br/>
              <strong>Row:</strong> {selRow?.row_uuid || '—'}<br/>
              <strong>Timestamp:</strong> {selRow?.action_tstamp_tx || '—'}<br/>
              <strong>Actor:</strong> {selRow?.actor || '—'}
            </p>
            <p>The rollback itself is recorded as a new audit event, so it can be reversed.</p>
            {error && <Alert severity="error">{error}</Alert>}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={busy}>Cancel</Button>
          <Button onClick={handleRollback} color="warning" variant="contained" disabled={busy}>
            {busy ? 'Rolling back…' : 'Confirm rollback'}
          </Button>
        </DialogActions>
      </Dialog>
    </ScrollSheet>
  );
};

export default Audit;
