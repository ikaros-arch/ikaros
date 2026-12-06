import React, { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import LaunchIcon from '@mui/icons-material/Launch';

import { LinearLoading } from '@/components/layout/Loading';
import { useStore } from '@/stores/store';
import { ScrollSheet } from 'components/layout/Sheets';
import RasterUpload from 'components/input/excavation/RasterUpload';
import { useOfflineStatus } from 'hooks/useOfflineStatus';
import { validateRasterFile, guessRasterType, newRasterRow, formatBytes } from 'helpers/rasterUpload';
import { createRasterRow, fetchRastersOf, fetchSession } from 'services/rasterUpload';

const defaultDeps = { fetchRows: fetchRastersOf, fetchSession, createRow: createRasterRow };

/**
 * Rasters: the orthophotos and DEMs made from the record on screen (rows of
 * api.list_raster whose parent_media is this record), each with its place in
 * the upload pipeline, and for editors a way to add more (#69).
 *
 * Adding: choose one or more GeoTIFFs, say for each whether it is a DEM or
 * an orthophoto, and for each a raster record is created first (linked to
 * this record, with its area, trench and contexts) and the file is then
 * uploaded to that record by its own <RasterUpload>. A record whose upload
 * stops halfway stays in the list and can be continued or discarded there.
 *
 * Used on the photogrammetry record; works for any record that rasters point
 * to through parent_media.
 */
export const Rasters = ({ canEdit: allowed = false, deps = defaultDeps, uploadDeps = undefined }) => {
  const uuid = useStore((state) => state.currUuid);
  const editMode = useStore((state) => state.editMode);
  const terms = useStore((state) => state.terms);
  const activeActor = useStore((state) => state.activeActor);
  const navigate = useNavigate();
  const { offline: appOffline } = useOfflineStatus();
  const offline = appOffline || (typeof navigator !== 'undefined' && navigator.onLine === false);
  const canEdit = Boolean(allowed && editMode);

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState([]);   // files chosen, not yet records: { key, file, type, problem }
  const [files, setFiles] = useState({});       // record uuid -> the File to upload to it
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);

  const rasterTypes = terms?.raster_type || [];
  // The media_type term for rasters has no text_value; it is found by its label.
  const mediaType = (terms?.media_type || []).find((t) => String(t.label).toLowerCase() === 'raster') || null;

  useEffect(() => {
    if (!uuid) return undefined;
    let cancelled = false;
    setLoading(true);
    setPending([]);
    setFiles({});
    deps.fetchRows(uuid)
      .then((data) => { if (!cancelled) setRows(data || []); })
      .catch((err) => {
        console.error('Failed to load rasters:', err);
        if (!cancelled) setRows([]);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [uuid, deps]);

  const choose = (fileList) => {
    const chosen = Array.from(fileList || []).map((file) => ({
      key: uuidv4(),
      file,
      type: guessRasterType(file.name) || '',
      problem: validateRasterFile(file),
    }));
    setPending((current) => [...current, ...chosen]);
  };

  const patchPending = (key, patch) =>
    setPending((current) => current.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const ready = pending.filter((p) => !p.problem && p.type);

  const createAll = useCallback(async () => {
    setCreating(true);
    setError(null);
    try {
      const session = await deps.fetchSession(uuid);
      if (!session) throw new Error('This record could not be read.');
      const taken = rows.map((r) => r.title);
      for (const item of ready) {
        const rasterType = rasterTypes.find((t) => t.text_value === item.type);
        const row = newRasterRow({
          uuid: uuidv4(), file: item.file, session, rasterType, mediaType, takenTitles: taken,
          updatedBy: activeActor?.uuid || null,
        });
        try {
          const created = await deps.createRow(row);
          taken.push(row.title);
          const shown = { ...row, ...(created || {}), raster_type_text: rasterType?.label };
          setFiles((current) => ({ ...current, [row.uuid]: item.file }));
          setRows((current) => [...current, shown]);
          setPending((current) => current.filter((p) => p.key !== item.key));
        } catch (err) {
          const reason = err?.response?.data?.message || err?.message || 'unknown error';
          patchPending(item.key, { problem: `The record could not be created: ${reason}` });
        }
      }
    } catch (err) {
      setError(err?.message || 'The rasters could not be added.');
    } finally {
      setCreating(false);
    }
  }, [uuid, deps, rows, ready, rasterTypes, mediaType, activeActor]);

  const onRow = useCallback((next) => {
    if (!next) return;
    setRows((current) => current.map((r) => (r.uuid === next.uuid ? { ...r, ...next } : r)));
  }, []);

  if (!uuid || loading) {
    return (
      <ScrollSheet id="rasters">
        <LinearLoading />
      </ScrollSheet>
    );
  }

  if (!canEdit && rows.length === 0) return null;

  return (
    <ScrollSheet id="rasters" heading="Rasters" scrollable>
      <Grid container spacing={2}>
        {rows.length === 0 && pending.length === 0 && (
          <Grid size={{ xs: 12 }}>
            <Typography variant="body2" sx={{ fontStyle: 'italic', p: 1 }}>
              No rasters linked to this record yet.
            </Typography>
          </Grid>
        )}

        {rows.map((r) => (
          <Grid size={{ xs: 12 }} key={r.uuid}>
            <Card variant="outlined" data-testid={`raster-row-${r.uuid}`}>
              <CardContent sx={{ pb: 1, pt: 1, '&:last-child': { pb: 1 } }}>
                <Stack direction="row" sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
                  <div>
                    <Typography variant="subtitle2">
                      {r.title || r.identifier || 'Raster'}
                      {r.raster_type_text ? ` (${r.raster_type_text})` : ''}
                    </Typography>
                    {r.title && r.identifier && (
                      <Typography variant="caption" sx={{ color: 'text.secondary' }}>{r.identifier}</Typography>
                    )}
                  </div>
                  <IconButton aria-label="Open raster record" size="small" onClick={() => navigate(`/Media/raster/${r.uuid}`)}>
                    <LaunchIcon />
                  </IconButton>
                </Stack>
                {r.description && <Typography variant="body2" sx={{ mb: 1 }}>{r.description}</Typography>}
                <RasterUpload
                  uuid={r.uuid}
                  canEdit={canEdit}
                  initialFile={files[r.uuid] || null}
                  onRow={onRow}
                  deps={uploadDeps}
                />
              </CardContent>
            </Card>
          </Grid>
        ))}

        {pending.map((p) => (
          <Grid size={{ xs: 12 }} key={p.key}>
            <Card variant="outlined" data-testid="raster-pending">
              <CardContent sx={{ pb: 1, pt: 1, '&:last-child': { pb: 1 } }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  <Typography variant="body2" sx={{ flexGrow: 1, wordBreak: 'break-all' }}>
                    {p.file.name} ({formatBytes(p.file.size)})
                  </Typography>
                  <TextField
                    select
                    size="small"
                    label="Raster type"
                    value={p.type}
                    onChange={(event) => patchPending(p.key, { type: event.target.value })}
                    sx={{ minWidth: 150 }}
                    disabled={creating}
                  >
                    {rasterTypes.map((t) => (
                      <MenuItem key={t.value} value={t.text_value}>{t.label}</MenuItem>
                    ))}
                  </TextField>
                  <IconButton
                    aria-label={`Remove ${p.file.name}`}
                    size="small"
                    disabled={creating}
                    onClick={() => setPending((current) => current.filter((x) => x.key !== p.key))}
                  >
                    <CloseIcon />
                  </IconButton>
                </Stack>
                {p.problem && <Alert severity="error" sx={{ mt: 1 }}>{p.problem}</Alert>}
                {!p.problem && !p.type && (
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    Choose whether this is a DEM or an orthophoto.
                  </Typography>
                )}
              </CardContent>
            </Card>
          </Grid>
        ))}

        {error && (
          <Grid size={{ xs: 12 }}><Alert severity="error">{error}</Alert></Grid>
        )}

        {canEdit && (
          <Grid size={{ xs: 12 }}>
            {offline && (
              <Alert severity="info" sx={{ mb: 1 }}>
                Rasters can only be added while online. They are not kept for later like photos.
              </Alert>
            )}
            <input
              ref={input}
              type="file"
              accept=".tif,.tiff,image/tiff"
              multiple
              hidden
              data-testid="raster-files"
              onChange={(event) => {
                choose(event.target.files);
                event.target.value = '';
              }}
            />
            <Stack direction="row" spacing={1}>
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddIcon />}
                disabled={offline || creating}
                onClick={() => input.current?.click()}
              >
                Add rasters
              </Button>
              {pending.length > 0 && (
                <Button
                  size="small"
                  variant="contained"
                  disabled={offline || creating || ready.length === 0}
                  onClick={createAll}
                >
                  {`Upload ${ready.length} ${ready.length === 1 ? 'file' : 'files'}`}
                </Button>
              )}
            </Stack>
          </Grid>
        )}
      </Grid>
    </ScrollSheet>
  );
};

Rasters.propTypes = {
  canEdit: PropTypes.bool,
  deps: PropTypes.shape({
    fetchRows: PropTypes.func, fetchSession: PropTypes.func, createRow: PropTypes.func,
  }),
  uploadDeps: PropTypes.object,
};

export default Rasters;
