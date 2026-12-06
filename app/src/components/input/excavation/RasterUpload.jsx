import React, { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import {
  uploadRaster, abandonUpload, watchRaster, rasterState, validateRasterFile,
  formatBytes, metadataWarnings, wrongFileMessage,
} from 'helpers/rasterUpload';
import { tusRequest, freshToken, fetchRasterRow, uploadBaseUrl } from 'services/rasterUpload';
import { useOfflineStatus } from 'hooks/useOfflineStatus';
import { publishRasterRow, useRasterRow } from 'hooks/useRasterRow';

const OFFLINE_MESSAGE = 'Rasters can only be uploaded while online. They are not kept for later like photos.';

const defaultDeps = {
  request: tusRequest,
  getToken: freshToken,
  fetchRow: fetchRasterRow,
  baseUrl: uploadBaseUrl,
};

/**
 * Upload a GeoTIFF to ONE existing raster record and follow it through the
 * pipeline (#69): progress while it uploads, the record's status while the
 * worker converts it, the reason if either fails. The logic is in
 * helpers/rasterUpload.js; this only holds the state and draws it.
 *
 * Used on the raster record itself and, once per record, in the Rasters
 * panel of a photogrammetry record (which creates the record first and
 * passes the chosen file as `initialFile`, so the upload starts by itself).
 */
const RasterUpload = ({ uuid, canEdit = true, initialFile = null, onRow = null, deps = defaultDeps }) => {
  const { offline: appOffline } = useOfflineStatus();
  const offline = appOffline || (typeof navigator !== 'undefined' && navigator.onLine === false);

  const [row, setRow] = useState(null);
  const [upload, setUpload] = useState(null);   // { sent, total, name } while sending
  const [error, setError] = useState(null);     // why the last upload stopped
  const [file, setFile] = useState(null);       // kept so a stopped upload can be retried
  const controller = useRef(null);
  const input = useRef(null);
  const started = useRef(false);
  const onRowRef = useRef(onRow);
  onRowRef.current = onRow;

  const lastSeen = useRef(null);
  const seen = useCallback((next) => {
    lastSeen.current = next;
    setRow(next);
    publishRasterRow(next);   // the map on the same page draws from this (#70)
    if (onRowRef.current) onRowRef.current(next);
  }, []);

  // A row published by another part of the page (the map, after a crop was
  // saved, #84) is shown here too: the two must not disagree about the status.
  const shared = useRasterRow(uuid, null);
  useEffect(() => {
    if (!shared || shared === lastSeen.current) return;
    lastSeen.current = shared;
    setRow(shared);
    if (onRowRef.current) onRowRef.current(shared);
  }, [shared]);

  // Follow the record: once on mount, and for as long as the pipeline is busy with it.
  const status = row?.status_text_value ?? null;
  const sending = upload !== null;
  useEffect(() => {
    if (!uuid || sending) return undefined;
    const watcher = new AbortController();
    watchRaster({ fetchRow: () => deps.fetchRow(uuid), onChange: seen, signal: watcher.signal });
    return () => watcher.abort();
  }, [uuid, sending, deps, seen]);

  // `continuing`: the file was picked to finish an upload this page did not
  // start (after a reload, or from another device). The browser cannot hand
  // the earlier file back, so the choice is checked: by name here, by size
  // against what the server holds in uploadRaster.
  const start = useCallback(async (chosen, { continuing = false, expectedName = null } = {}) => {
    const problem = validateRasterFile(chosen)
      || (continuing && expectedName && chosen.name !== expectedName ? wrongFileMessage({ name: expectedName }) : null);
    if (problem) {
      setError(problem);
      return;
    }
    setFile(chosen);
    setError(null);
    setUpload({ sent: 0, total: chosen.size, name: chosen.name });
    controller.current = new AbortController();
    try {
      await uploadRaster({
        file: chosen, uuid, baseUrl: deps.baseUrl(), request: deps.request, getToken: deps.getToken,
        signal: controller.current.signal, continuing,
        onProgress: ({ sent, total }) => setUpload({ sent, total, name: chosen.name }),
      });
      setFile(null);
    } catch (err) {
      if (!err?.cancelled) setError(err?.message || 'The upload failed.');
      if (err?.wrongFile) setFile(null);   // nothing to retry with: another file must be chosen
    } finally {
      controller.current = null;
      setUpload(null);   // ends `sending`, which starts the watch again
    }
  }, [uuid, deps]);

  useEffect(() => {
    if (initialFile && !started.current) {
      started.current = true;
      start(initialFile);
    }
  }, [initialFile, start]);

  useEffect(() => () => controller.current?.abort(), []);

  const discard = useCallback(async () => {
    controller.current?.abort();
    setFile(null);
    setError(null);
    try {
      await abandonUpload({ uuid, baseUrl: deps.baseUrl(), request: deps.request, getToken: deps.getToken });
      seen(await deps.fetchRow(uuid));
    } catch (err) {
      setError(err?.message || 'The upload could not be cancelled.');
    }
  }, [uuid, deps, seen]);

  const state = rasterState(status);
  const warnings = metadataWarnings(row?.file_metadata);
  // Uploading on the record but nothing being sent from here: started elsewhere, or left unfinished.
  const unfinished = status === 'uploading' && !sending;
  const mayChoose = canEdit && !offline && !sending && state.canUpload;
  const percent = sending && upload.total ? Math.round((upload.sent / upload.total) * 100) : 0;
  // Paused here: this page still holds the file, so Resume needs no choosing.
  const paused = unfinished && Boolean(file);
  // A file the server rejected is on the record as Failed with the same reason: say it once.
  const shownError = error && !(status === 'failed' && !sending && row?.processing_error === error) ? error : null;

  return (
    <Stack spacing={1} data-testid={`raster-upload-${uuid}`}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip size="small" color={sending ? 'info' : state.color} label={sending ? 'Uploading' : (row?.status || state.label)} />
        {row?.filename && !sending && (
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>{row.filename}</Typography>
        )}
      </Stack>

      {sending && (
        <Box>
          <LinearProgress variant="determinate" value={percent} aria-label="Upload progress" />
          <Typography variant="caption">
            {upload.name}: {formatBytes(upload.sent)} of {formatBytes(upload.total)} ({percent}%)
          </Typography>
        </Box>
      )}

      {!sending && state.busy && !unfinished && (
        <Box>
          <LinearProgress aria-label="Processing" />
          <Typography variant="caption">
            {status === 'processing' ? 'Being converted for the map.' : 'Stored. Waiting to be converted for the map.'}
          </Typography>
        </Box>
      )}

      {unfinished && !shownError && (
        <Alert severity="info">
          {file
            ? 'The upload is paused.'
            : 'An upload to this record was started but has not finished. Choose the same file to continue it, or discard it.'}
        </Alert>
      )}

      {status === 'failed' && !sending && (
        <Alert severity="error">
          {row?.processing_error || 'Processing failed.'}
        </Alert>
      )}

      {shownError && <Alert severity="error">{shownError}</Alert>}

      {status === 'ready' && warnings.map((message) => (
        <Alert severity="warning" key={message}>{message}</Alert>
      ))}

      {canEdit && offline && <Alert severity="info">{OFFLINE_MESSAGE}</Alert>}

      {canEdit && (
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
          <input
            ref={input}
            type="file"
            accept=".tif,.tiff,image/tiff"
            hidden
            data-testid={`raster-file-${uuid}`}
            onChange={(event) => {
              const chosen = event.target.files && event.target.files[0];
              event.target.value = '';
              if (chosen) start(chosen, { continuing: unfinished, expectedName: row?.filename || null });
            }}
          />
          {sending ? (
            <Button size="small" variant="outlined" onClick={() => controller.current?.abort()}>Pause</Button>
          ) : !paused && (
            <Button size="small" variant="outlined" disabled={!mayChoose} onClick={() => input.current?.click()}>
              {unfinished ? 'Choose file to continue' : (status === 'ready' || status === 'failed' ? 'Replace file' : 'Upload GeoTIFF')}
            </Button>
          )}
          {!sending && file && !offline && (
            <Button size="small" variant="contained" onClick={() => start(file)}>{shownError ? 'Retry' : 'Resume'}</Button>
          )}
          {!sending && unfinished && !offline && (
            <Button size="small" color="warning" onClick={discard}>Discard upload</Button>
          )}
        </Stack>
      )}
    </Stack>
  );
};

RasterUpload.propTypes = {
  uuid: PropTypes.string.isRequired,
  canEdit: PropTypes.bool,
  initialFile: PropTypes.object,
  onRow: PropTypes.func,
  deps: PropTypes.shape({
    request: PropTypes.func, getToken: PropTypes.func, fetchRow: PropTypes.func, baseUrl: PropTypes.func,
  }),
};

export default RasterUpload;
