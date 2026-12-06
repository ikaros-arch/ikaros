import React, { useEffect, useState } from 'react';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogActions from '@mui/material/DialogActions';
import Alert from '@mui/material/Alert';
import RestoreFromTrashIcon from '@mui/icons-material/RestoreFromTrash';
import DiffViewer from 'components/visualisations/DiffViewer';
import { AuditIcon } from 'components/LocalIcons';
import { PageContent, FullPage } from "components/layout/Sheets";
import PageHeader from 'components/layout/PageHeader';
import { PaginatedViewTable } from 'components/layout/Table';
import { makeRequest } from 'services/query';
import { standardColDef, colDef, linkColDef } from '@/helpers/renderers';
import TableDrawer from 'components/layout/TableDrawer';

const auditListColumns = [
  { ...colDef.uuid, field: 'event_uuid', headerName: 'event_uuid' },
  linkColDef('row_uuid'),
  standardColDef('event_id', 'ID'),
  standardColDef('row_uuid', 'Row-id'),
  standardColDef('table_name', 'Table'),
  standardColDef('actor', 'Actor'),
  standardColDef('action', 'Action'),
  standardColDef('action_tstamp_tx', 'Time'),
];

const trashListColumns = [
  { ...colDef.uuid, field: 'event_uuid', headerName: 'event_uuid' },
  standardColDef('event_id', 'ID'),
  standardColDef('table_name', 'Table', 2),
  standardColDef('identifier', 'Identifier', 1),
  standardColDef('title', 'Title', 2),
  standardColDef('action_tstamp_tx', 'Deleted at', 2),
  standardColDef('actor', 'Actor'),
  standardColDef('sibling_count', 'Cascade'),
];

// Server-paginated; PaginatedViewTable issues Range-headered requests
// against PostgREST and adds order= clauses from the sort model.
const AUDIT_LIST_TABLE = 'list_audit';
const TRASH_LIST_TABLE = 'list_deleted';
const AUDIT_DEFAULT_SORT = [{ field: 'action_tstamp_tx', sort: 'desc' }];

const Audit = () => {
  console.log("Render Audit");
  const modules = useStore.getState().modules;
  const userRole = useStore(state => state.userRole);

  let { id } = useParams();

  // Full-event source view (still carries old_data / new_data / etc.).
  // Used only for on-demand single-event fetches; the list tables use
  // the lightweight list_audit / list_deleted views to avoid blowing
  // PostgREST's 1 GB string buffer on the full audit log.
  const eventView = modules.includes("mima") ? 'v_audit' : 'view_audit';
  const auditListTable = modules.includes("mima") ? 'v_audit' : AUDIT_LIST_TABLE;
  const trashListTable = TRASH_LIST_TABLE;

  const currData = useStore(state => state.currAudit);
  const setCurrData = useStore(state => state.setCurrAudit);
  const selRow = useStore(state => state.selRow);
  const { loadCurrData } = useDataLoader();

  const [tab, setTab] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  // Heavy event blob fetched on demand for whichever row is selected
  // in either tab (so the diff viewer can show old_data / new_data
  // without bloating the list response).
  const [eventBlob, setEventBlob] = useState(null);
  const [blobLoading, setBlobLoading] = useState(false);

  useEffect(() => {
    loadCurrData(id, eventView, currData, setCurrData);
  }, [id]);

  // When a row is selected in either tab, fetch its full event blob.
  useEffect(() => {
    let cancelled = false;
    const eventUuid = selRow?.event_uuid;
    if (!eventUuid) {
      setEventBlob(null);
      return () => { cancelled = true; };
    }
    setBlobLoading(true);
    makeRequest(
      'get',
      `${eventView}?uuid=eq.${eventUuid}&limit=1`,
      {},
      { 'X-Skip-Scope': '1' }
    )
      .then((rows) => { if (!cancelled) setEventBlob(rows?.[0] || null); })
      .catch(() => { if (!cancelled) setEventBlob(null); })
      .finally(() => { if (!cancelled) setBlobLoading(false); });
    return () => { cancelled = true; };
  }, [selRow?.event_uuid, eventView]);

  const trashSel = tab === 1 ? selRow : null;
  const canRestore = userRole === 'admin' && trashSel?.event_uuid;

  const handleRestore = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await makeRequest(
        'post',
        'rpc/audit_rollback_event',
        { p_event_uuid: trashSel.event_uuid }
      );
      setResult(res);
      setConfirmOpen(false);
      setRefreshKey(k => k + 1);
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || 'Restore failed');
    } finally {
      setBusy(false);
    }
  };

  // Diff data: prefer the on-demand blob, fall back to URL-loaded currData.
  const diffSource = eventBlob || currData;

  return (
    <>
      <PageHeader
        IconComponent={AuditIcon}
        title="Audit"
      />
      <PageContent>
        <FullPage>
          <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 1 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)}>
              <Tab label="Audit log" />
              <Tab label="Trash" />
            </Tabs>
          </Box>

          {tab === 0 && (
            <DiffViewer
              oldData={JSON.stringify(diffSource?.old_data ? diffSource?.old_data : diffSource?.row_data, null, 2)}
              newData={JSON.stringify(diffSource?.new_data ? diffSource?.new_data : diffSource?.changed_fields, null, 2)}
            />
          )}

          {tab === 1 && (
            <Stack spacing={2} sx={{ height: '100%' }}>
              <Stack direction="row" spacing={2} sx={{
                alignItems: "center"
              }}>
                {userRole === 'admin' ? (
                  <Button
                    variant="contained"
                    color="warning"
                    size="small"
                    startIcon={<RestoreFromTrashIcon />}
                    disabled={!canRestore || busy}
                    onClick={() => { setError(null); setResult(null); setConfirmOpen(true); }}
                  >
                    Restore selected
                  </Button>
                ) : (
                  <Alert severity="info" sx={{ py: 0 }}>
                    Restore is admin-only.
                  </Alert>
                )}
                {trashSel?.sibling_count > 1 && (
                  <Chip
                    color="warning"
                    size="small"
                    label={`Cascade: ${trashSel.sibling_count} rows from the same transaction`}
                  />
                )}
                {blobLoading && (
                  <Chip size="small" label="Loading snapshot…" />
                )}
                {result && (
                  <Alert severity="success" sx={{ py: 0 }}>
                    Restored {result.restored_count} row{result.restored_count === 1 ? '' : 's'} in {result.schema_name}.{result.table_name}
                  </Alert>
                )}
                {error && (
                  <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>
                )}
              </Stack>
              <Box sx={{ flex: '0 0 50%', minHeight: 0 }}>
                <PaginatedViewTable
                  key={refreshKey}
                  columns={trashListColumns}
                  listTable={trashListTable}
                  idCol="event_uuid"
                  initialSort={AUDIT_DEFAULT_SORT}
                />
              </Box>
              <Box sx={{ flex: '1 1 auto', minHeight: 0 }}>
                <DiffViewer
                  oldData={JSON.stringify(eventBlob?.old_data, null, 2)}
                  newData={''}
                />
              </Box>
            </Stack>
          )}
        </FullPage>
      </PageContent>
      {tab === 0 && (
        <TableDrawer
          columns={auditListColumns}
          listTable={auditListTable}
          idCol="event_uuid"
          paginated
          paginatedProps={{ initialSort: AUDIT_DEFAULT_SORT }}
        />
      )}
      <Dialog open={confirmOpen} onClose={() => !busy && setConfirmOpen(false)}>
        <DialogTitle>Restore deleted row?</DialogTitle>
        <DialogContent>
          <DialogContentText component="div">
            <p>The row will be re-inserted from its pre-delete snapshot.</p>
            {trashSel?.sibling_count > 1 && (
              <p>
                <strong>Cascade restore:</strong> {trashSel.sibling_count} rows
                deleted in the same transaction will all be restored together.
              </p>
            )}
            <p>
              <strong>Table:</strong> {trashSel?.table_name || '—'}<br/>
              <strong>Identifier:</strong> {trashSel?.identifier || '—'}<br/>
              <strong>Title:</strong> {trashSel?.title || '—'}<br/>
              <strong>Deleted at:</strong> {trashSel?.action_tstamp_tx || '—'}<br/>
              <strong>Deleted by:</strong> {trashSel?.actor || '—'}
            </p>
            <p>The restore is itself recorded as an audit event and can be reversed.</p>
            {error && <Alert severity="error">{error}</Alert>}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={busy}>Cancel</Button>
          <Button onClick={handleRestore} color="warning" variant="contained" disabled={busy}>
            {busy ? 'Restoring…' : 'Confirm restore'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default Audit;
