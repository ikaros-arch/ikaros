/**
 * The sync queue, wired up (Phase I.2, WP6): in Settings → Offline data, and
 * in the dialog behind the top bar's sync button.
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import { useSyncStatus } from 'hooks/useSyncStatus';
import { useSyncActions } from 'hooks/useSyncActions';
import { useStore } from '@/stores/store';
import SyncQueueList from './SyncQueueList';

/** @param {{onNavigate?: () => void}} props  called before opening a record (e.g. to close a dialog) */
export default function SyncQueuePanel({ onNavigate }) {
  const navigate = useNavigate();
  const { native, items } = useSyncStatus();
  const { syncNow, retry, discard, signIn, running, error, offline, canSync } = useSyncActions();
  const [actionError, setActionError] = useState(null);
  const notices = useStore((state) => state.syncNotices);
  const dismissSyncNotice = useStore((state) => state.dismissSyncNotice);
  if (!native) return null;

  const onDiscard = async (item) => {
    // eslint-disable-next-line no-alert -- same confirm as the table deletes (useTableSave)
    if (!window.confirm(`Discard ${item.label}? It has not been sent, so it will be gone for good.`)) return;
    setActionError(null);
    try {
      await discard(item);
    } catch (e) {
      setActionError(e);
    }
  };
  const onRetry = async (item) => {
    setActionError(null);
    try { await retry(item); } catch (e) { setActionError(e); }
  };

  return (
    <>
      <SyncQueueList
        items={items}
        offline={offline}
        canSync={canSync}
        running={running}
        error={error}
        onSyncNow={syncNow}
        onRetry={onRetry}
        onDiscard={onDiscard}
        onOpen={(item) => { onNavigate?.(); navigate(item.route); }}
        onSignIn={signIn}
        notices={notices}
        onDismissNotice={(n) => dismissSyncNotice(n.uuid)}
      />
      {actionError && <Alert severity="error" sx={{ mt: 1 }}>{actionError.message}</Alert>}
    </>
  );
}
