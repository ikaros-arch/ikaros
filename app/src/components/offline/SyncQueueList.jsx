/**
 * The records on this device that the server does not have yet (Phase I.2,
 * WP6). Presentational: the data and the actions come from SyncQueuePanel.
 */
import React from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

const STATE = {
  waiting: { label: 'Waiting', color: 'default' },
  sending: { label: 'Sending…', color: 'info' },
  failed: { label: 'Failed', color: 'error' },
  blocked: { label: 'On hold', color: 'warning' },
};

const KIND = { bag: 'Bag', context: 'Context', asu: 'ASU', find: 'Find', photo: 'Photo', upload: 'Photo file' };

function explain(item) {
  if (item.state === 'failed') return `The server refused it: ${item.lastError || 'no reason given'}. Fix the record and retry, or discard it.`;
  if (item.state === 'blocked') return `Waits for ${item.blockedByLabel ?? 'a record'} to be fixed and sent first.`;
  if (item.state === 'sending') return 'Being sent now.';
  // A retry keeps why the last try did not go through (flush.js).
  return item.lastError ? `Will be sent with the next sync — ${item.lastError}.` : 'Will be sent with the next sync.';
}

/**
 * @param {{items: object[], offline: boolean, canSync: boolean, running: boolean,
 *   error?: Error|null, onSyncNow: Function, onRetry: Function, onDiscard: Function, onOpen: Function,
 *   onSignIn?: Function, notices?: object[], onDismissNotice?: Function}} props
 *   `notices`: number clashes found after a sync (WP5), until dismissed.
 *   `onSignIn`: online but not signed in — the kept sign-in expired or was
 *   revoked (WP7). The queue is intact; signing in sends it.
 */
export default function SyncQueueList({
  items, offline, canSync, running, error, onSyncNow, onRetry, onDiscard, onOpen, onSignIn,
  notices = [], onDismissNotice,
}) {
  const failed = items.filter((i) => i.state === 'failed').length;

  return (
    <Stack spacing={1.5}>
      {notices.map((n) => (
        <Alert
          key={n.uuid}
          severity="warning"
          data-testid={`notice-${n.uuid}`}
          action={(
            <Stack direction="row" spacing={0.5}>
              {n.route && <Button color="inherit" size="small" onClick={() => onOpen({ route: n.route })}>Open</Button>}
              {onDismissNotice && <Button color="inherit" size="small" onClick={() => onDismissNotice(n)}>Dismiss</Button>}
            </Stack>
          )}
        >
          Sent, but its number clashes: {n.message}
        </Alert>
      ))}
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ flexGrow: 1 }}>
          {items.length === 0
            ? 'Everything recorded on this device has been sent.'
            : `${items.length} ${items.length === 1 ? 'record' : 'records'} not yet on the server`
              + (failed ? `, ${failed} failed` : '') + '.'}
        </Typography>
        {items.length > 0 && (
          <Button size="small" variant="contained" onClick={onSyncNow} disabled={!canSync || running}>
            {running ? 'Syncing…' : 'Sync now'}
          </Button>
        )}
      </Stack>
      {items.length > 0 && !canSync && offline && (
        <Typography variant="caption" color="text.secondary">
          Offline: they'll be sent automatically when you're back online.
        </Typography>
      )}
      {items.length > 0 && !canSync && !offline && (
        <Alert
          severity="warning"
          action={onSignIn && <Button color="inherit" size="small" onClick={onSignIn}>Sign in</Button>}
        >
          Your sign-in has expired. Sign in again to send them — they're kept until then.
        </Alert>
      )}
      {error && <Alert severity="error">{error.message}</Alert>}
      {items.length > 0 && (
        <List dense disablePadding>
          {items.map((item) => (
            <ListItem
              key={item.uuid}
              divider
              sx={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 1 }}
              data-testid={`queue-item-${item.uuid}`}
            >
              <ListItemText
                sx={{ minWidth: 200, flex: '1 1 60%' }}
                primary={(
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Chip size="small" variant="outlined" label={KIND[item.kind] ?? item.view} />
                    <span>{item.label}</span>
                    <Chip size="small" color={STATE[item.state].color} label={STATE[item.state].label} />
                  </Stack>
                )}
                secondary={explain(item)}
              />
              <Stack direction="row" spacing={0.5}>
                {item.route && <Button size="small" onClick={() => onOpen(item)}>Open</Button>}
                {item.state === 'failed' && (
                  <Button size="small" onClick={() => onRetry(item)} disabled={running}>Retry</Button>
                )}
                <Button size="small" color="error" onClick={() => onDiscard(item)} disabled={running || item.state === 'sending'}>
                  Discard
                </Button>
              </Stack>
            </ListItem>
          ))}
        </List>
      )}
    </Stack>
  );
}
