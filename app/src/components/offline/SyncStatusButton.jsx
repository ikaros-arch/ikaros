/**
 * Top bar: how many records are waiting to be sent, and whether any failed
 * (Phase I.2, WP6). Hidden when the queue is empty. Opens the queue.
 */
import React, { useState } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import CloseIcon from '@mui/icons-material/Close';
import { useSyncStatus } from 'hooks/useSyncStatus';
import { useStore } from '@/stores/store';
import SyncQueuePanel from './SyncQueuePanel';

export default function SyncStatusButton() {
  const { native, counts } = useSyncStatus();
  const notices = useStore((state) => state.syncNotices);
  const [open, setOpen] = useState(false);
  if (!native || (counts.total === 0 && notices.length === 0)) return null;

  // Most urgent first: refused records, then waiting ones, then number clashes.
  const problem = counts.failed > 0;
  const onlyNotices = counts.total === 0;
  let text = `${counts.total} to sync`;
  if (problem) text = `${counts.failed} failed to sync`;
  else if (onlyNotices) text = `${notices.length} ${notices.length === 1 ? 'number' : 'numbers'} to check`;
  let background = '#1565c0';
  if (problem) background = '#c62828';
  else if (onlyNotices) background = '#b26a00';

  return (
    <>
      <button
        className="w3-bar-item w3-button"
        type="button"
        style={{
          backgroundColor: background, color: 'white', borderRadius: 4,
          padding: '2px 10px', fontSize: '0.8em', marginLeft: 6,
        }}
        onClick={() => setOpen(true)}
      >
        <i className={`fa ${problem || onlyNotices ? 'fa-exclamation-triangle' : 'fa-cloud-upload'}`} style={{ marginRight: 6 }}></i>
        {text}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ pr: 6 }}>
          {onlyNotices ? 'Numbers to check' : 'Not yet synced'}
          <IconButton aria-label="close" onClick={() => setOpen(false)} sx={{ position: 'absolute', right: 8, top: 8 }}>
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent>
          <SyncQueuePanel onNavigate={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
