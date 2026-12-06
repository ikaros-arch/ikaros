/**
 * geometryEditShared.jsx
 *
 * Shared helpers and metadata dialog used by both the Cesium-based
 * GeoCaptureMode (3D, GPS-only capture) and the OpenLayers-based
 * GeoEditMode (2D, on-map draw / modify / GPS capture / duplicate / edit).
 *
 * Keeping these in one place means both editors save with the same payload,
 * use the same parent-entity logic, and present the same vocab dropdowns.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import Typography from '@mui/material/Typography';

import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { SingleSelect, InputTextMulti } from 'components/input/InputFields';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const FIX_STATUS_COLORS = {
  RTK_FIXED: '#4caf50',
  RTK_FLOAT: '#ff9800',
  DGPS:      '#2196f3',
  GPS:       '#ff5722',
  ESTIMATED: '#9c27b0',
};

// One definition, shared with the coordinate-entry helpers (#111).
export { MIN_VERTICES } from 'helpers/coordinateEntry';

// ---------------------------------------------------------------------------
// WKT helpers
// ---------------------------------------------------------------------------

/**
 * Build an Extended WKT string for PostgREST → PostGIS.
 * Coordinates are in EPSG:32635 (easting, northing, elevation).
 * `vertices` is an array of { x, y, z }.
 */
export function buildWkt(mode, vertices) {
  const pts = vertices.map(v => `${v.x} ${v.y} ${v.z ?? 0}`);
  if (mode === 'point')
    return `SRID=32635;POINT Z (${pts[0]})`;
  if (mode === 'line')
    return `SRID=32635;LINESTRING Z (${pts.join(', ')})`;
  // Polygon: close the ring by repeating the first point
  return `SRID=32635;POLYGON Z ((${[...pts, pts[0]].join(', ')}))`;
}

/** Euclidean path length in metres (UTM units = metres). */
export function pathLengthM(vertices) {
  return vertices.reduce((sum, v, i) => {
    if (i === 0) return 0;
    const dx = v.x - vertices[i - 1].x;
    const dy = v.y - vertices[i - 1].y;
    return sum + Math.sqrt(dx * dx + dy * dy);
  }, 0);
}

// ---------------------------------------------------------------------------
// Vocab term helpers
// ---------------------------------------------------------------------------

/**
 * Given the context_type UUID from currData, find the best-matching
 * geometry_parent_type UUID from the vocab terms.
 * Tries exact label match first, then handles Fill/Deposit variants.
 */
export function inferParentType(contextTypeUuid, allTerms) {
  if (!contextTypeUuid || !allTerms) return '';
  const ctxTerms  = allTerms.context_type          ?? [];
  const geomTerms = allTerms.geometry_parent_type   ?? [];
  if (!ctxTerms.length || !geomTerms.length) return '';

  const ctxTerm = ctxTerms.find(t => t.value === contextTypeUuid);
  if (!ctxTerm) return '';

  const label = ctxTerm.label.toLowerCase();

  // Exact case-insensitive match
  const exact = geomTerms.find(t => t.label.toLowerCase() === label);
  if (exact) return exact.value;

  // Fill / Deposit / Grave fill all map to Fill/Deposit
  if (label.includes('fill') || label.includes('deposit')) {
    const fd = geomTerms.find(t => t.label === 'Fill/Deposit');
    if (fd) return fd.value;
  }

  return '';
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

/**
 * Fetches the parent-entity options (current context + its ASUs) whenever
 * the dialog opens or the context changes. Returns the option array.
 */
export function useParentOptions(open, currData) {
  const [parentOptions, setParentOptions] = useState([]);

  useEffect(() => {
    if (!open || !currData?.uuid) {
      setParentOptions([]);
      return;
    }
    const contextOption = {
      value: currData.uuid,
      label: `${currData.context_label ?? currData.identifier ?? 'Context'} (context)`,
    };
    setParentOptions([contextOption]);
    makeRequest('get',
      `list_context_asu?context=eq.${currData.uuid}&select=value,label&order=label`,
      {}, {}
    ).then(rows => {
      setParentOptions([contextOption, ...rows]);
    }).catch(() => {
      // Keep context-only fallback already set above.
    });
  }, [open, currData?.uuid]);

  return parentOptions;
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

/**
 * Persist a geometry through the api.edit_geometry view.
 *  - `geometry_source` (a geometry_source term uuid, migration 076) is sent
 *    only when known: null/undefined leaves the column as it is on an edit
 *    and NULL ("not recorded") on an insert.
 *  - When `isEdit` is false, POSTs a new row with a fresh UUID (unless one
 *    is supplied — useful for "duplicate" which re-uses neither the source
 *    UUID nor a server-generated one).
 *  - When `isEdit` is true, PATCHes the existing row by uuid.
 */
export async function saveGeometry({ isEdit, uuid, geometry_type, parent_type, parent, description, geom, geometry_source, actorUuid }) {
  const body = { geometry_type, parent_type, parent, description: description || null, geom };
  if (geometry_source) body.geometry_source = geometry_source;
  // Always stamp the actor on every save — created_by on insert,
  // updated_by on every write (DB triggers maintain the timestamps).
  if (actorUuid) body.updated_by = actorUuid;
  if (isEdit) {
    await makeRequest(
      'patch',
      `edit_geometry?uuid=eq.${uuid}`,
      body,
      { Prefer: 'return=minimal' }
    );
    return uuid;
  }
  const newUuid = uuid || uuidv4();
  const insertBody = { ...body, uuid: newUuid };
  if (actorUuid) insertBody.created_by = actorUuid;
  await makeRequest(
    'post',
    'edit_geometry',
    insertBody,
    { Prefer: 'return=minimal' }
  );
  return newUuid;
}

// ---------------------------------------------------------------------------
// Metadata dialog
// ---------------------------------------------------------------------------

/**
 * Dialog with the geometry_type / parent_type / parent / description form.
 * Lifted from GeoCaptureMode so the OL editor can re-use it verbatim.
 *
 * Props:
 *   open            — boolean
 *   onBack          — () => void   (close without saving)
 *   onSave          — async () => void
 *   saving          — boolean
 *   saveError       — string | null
 *   setSaveError    — (string|null) => void
 *   meta            — { geometry_type, parent_type, parent, description }
 *   setMeta         — setter
 *   parentOptions   — [{ value, label }]
 *   summaryChips    — array of { label, color? } to show above the form
 *   title           — string (default 'Save geometry')
 *   saveLabel       — string (default 'Save')
 */
export function GeometryMetadataDialog({
  open,
  onBack,
  onSave,
  saving,
  saveError,
  setSaveError,
  meta,
  setMeta,
  parentOptions,
  summaryChips = [],
  title = 'Save geometry',
  saveLabel = 'Save',
}) {
  const terms = useStore(state => state.terms);
  const geomTypeTerms   = terms.geometry_type        ?? [];
  const parentTypeTerms = terms.geometry_parent_type ?? [];

  const canSave = Boolean(meta.geometry_type && meta.parent_type && meta.parent && !saving);

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onBack()}
      maxWidth="xs"
      fullWidth
      // Must sit above the fullscreen editor dialog
      sx={{ zIndex: theme => theme.zIndex.modal + 20 }}
    >
      <Box sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="h6">{title}</Typography>

        {summaryChips.length > 0 && (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {summaryChips.map((c, i) => (
              <Chip
                key={i}
                size="small"
                label={c.label}
                variant={c.variant || 'filled'}
                sx={c.color ? { bgcolor: c.color, color: '#fff' } : undefined}
              />
            ))}
          </Box>
        )}

        <SingleSelect
          name="geometry_type"
          label="Geometry type *"
          options={geomTypeTerms}
          optionLabel="label"
          optionValue="value"
          currData={meta}
          setCurrData={setMeta}
          disablePortal
        />

        <SingleSelect
          name="parent_type"
          label="Parent type *"
          options={parentTypeTerms}
          optionLabel="label"
          optionValue="value"
          currData={meta}
          setCurrData={setMeta}
          disablePortal
        />

        <SingleSelect
          name="parent"
          label="Parent entity *"
          options={parentOptions}
          optionLabel="label"
          optionValue="value"
          currData={meta}
          setCurrData={setMeta}
          disablePortal
        />

        <InputTextMulti
          name="description"
          label="Description"
          value={meta.description}
          onChange={e => setMeta(m => ({ ...m, description: e.target.value }))}
          rows={2}
        />

        {saveError && (
          <Alert severity="error" onClose={() => setSaveError(null)}>
            {saveError}
          </Alert>
        )}

        <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', pt: 0.5 }}>
          <Button onClick={onBack} disabled={saving}>Back</Button>
          <Button
            variant="contained"
            onClick={onSave}
            disabled={!canSave}
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
          >
            {saveLabel}
          </Button>
        </Box>
      </Box>
    </Dialog>
  );
}

/**
 * Reusable handleSave factory. Returns an async function suitable for the
 * "Save" button. Calls onSaved(newUuid) on success and routes errors into
 * `setSaveError`.
 */
export function useGeometrySave({ meta, geom, geometrySource, isEdit, uuid, onSaved, onClose }) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const activeActor = useStore(state => state.activeActor);

  const handleSave = useCallback(async () => {
    if (!meta.geometry_type || !meta.parent_type || !meta.parent || !geom) return;
    setSaving(true);
    setSaveError(null);
    try {
      const savedUuid = await saveGeometry({
        isEdit,
        uuid,
        geometry_type: meta.geometry_type,
        parent_type:   meta.parent_type,
        parent:        meta.parent,
        description:   meta.description,
        geom,
        geometry_source: geometrySource || null,
        actorUuid:     activeActor?.uuid || null,
      });
      onSaved?.(savedUuid);
      onClose?.();
    } catch (err) {
      setSaveError(err?.response?.data?.message || err?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [meta, geom, geometrySource, isEdit, uuid, onSaved, onClose, activeActor?.uuid]);

  return { saving, saveError, setSaveError, handleSave };
}
