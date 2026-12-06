/**
 * Settings → Offline data. Native only (see useOfflineSnapshot). v1 covers
 * the data tables only — media (photo thumbnails) is deferred alongside
 * the `list_photo_*` manifest work (see offline/manifest.js's header),
 * so there is deliberately no "MB used" for media here yet.
 */
import React from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import Grid from '@mui/material/Grid';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { DataSubEntry } from 'components/layout/Sheets';
import { useOfflineSnapshot } from 'hooks/useOfflineSnapshot';
import { estimateMediaSize } from '@/offline/plan';
import SyncQueuePanel from 'components/offline/SyncQueuePanel';

function formatBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Above this, show a warning rather than silently starting a large download. */
const SIZE_WARNING_BYTES = 200 * 1024 * 1024; // 200 MB

export default function OfflineDataCard() {
  const {
    native, status, progress, estimateBytes, estimatePhotos, lastSyncedAt, error,
    mediaBytes, dbBytes, webCache, includePhotos, setIncludePhotos, estimate, prepare, clear,
  } = useOfflineSnapshot();
  if (!native) return null;

  const busy = status === 'estimating' || status === 'syncing' || status === 'photos';
  const photoBytes = estimatePhotos == null ? null : estimateMediaSize(estimatePhotos);
  const totalBytes = estimateBytes == null ? null : estimateBytes + (includePhotos ? photoBytes ?? 0 : 0);
  const pct = progress?.total
    ? ((progress.downloaded ?? progress.done ?? 0) / progress.total) * 100
    : undefined;

  return (
    <DataSubEntry heading="Offline data">
      <Grid size={{ xs: 12 }}>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          Download all the data for offline use — contexts, bags, finds, geometries and
          lookups. The Data Scope doesn't change what is downloaded; it only filters what you
          see, online and offline.
        </Typography>
        <FormControlLabel
          control={<Checkbox size="small" checked={includePhotos} onChange={(e) => setIncludePhotos(e.target.checked)} disabled={busy} />}
          label={(
            <Typography variant="body2">
              Include photos
              {photoBytes != null && ` — ${estimatePhotos.toLocaleString()} thumbnails, about ${formatBytes(photoBytes)}`}
            </Typography>
          )}
        />
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button size="small" variant="outlined" onClick={estimate} disabled={busy}>
            Estimate size
          </Button>
          <Button size="small" variant="contained" onClick={prepare} disabled={busy}>
            {lastSyncedAt ? 'Update offline data' : 'Prepare for offline'}
          </Button>
          <Button size="small" color="error" onClick={clear} disabled={busy}>
            Delete offline data
          </Button>
        </Stack>
        {totalBytes != null && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Estimated download: {formatBytes(totalBytes)}
            {includePhotos && photoBytes != null && ` (${formatBytes(estimateBytes)} data + ${formatBytes(photoBytes)} photos)`}
          </Typography>
        )}
        {totalBytes != null && totalBytes > SIZE_WARNING_BYTES && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            That's a large download ({formatBytes(totalBytes)}). Use Wi-Fi if you can
            {includePhotos ? ', or leave photos out' : ''}.
          </Alert>
        )}
        {busy && status !== 'estimating' && (
          <Stack sx={{ mt: 1.5 }} spacing={0.5}>
            <LinearProgress variant={pct == null ? 'indeterminate' : 'determinate'} value={pct} />
            <Typography variant="caption" color="text.secondary">
              {status === 'photos'
                ? `Downloading photos — ${progress?.downloaded ?? 0} of ${progress?.total ?? 0}${progress?.failed ? `, ${progress.failed} unavailable` : ''}`
                : (progress?.view ? `Updating ${progress.view}…` : 'Preparing…')}
            </Typography>
          </Stack>
        )}
        {lastSyncedAt && !busy && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Data as of {new Date(lastSyncedAt).toLocaleString()}
          </Typography>
        )}
        {mediaBytes > 0 && !busy && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            Photos on this device: {formatBytes(mediaBytes)}
          </Typography>
        )}
        {dbBytes > 0 && !busy && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            Database on this device: {formatBytes(dbBytes)}
          </Typography>
        )}
        {webCache > 0 && !busy && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            Browser cache (images viewed online): {formatBytes(webCache)}
          </Typography>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1.5 }}>{error.message}</Alert>
        )}
        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>
          Recorded on this device, not yet synced
        </Typography>
        <SyncQueuePanel />
      </Grid>
    </DataSubEntry>
  );
}
