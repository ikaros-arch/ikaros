/**
 * GeoRowActions.jsx
 *
 * Two small dialogs used by ContextMap's geometry table row actions:
 *
 *   - DeleteGeometryDialog: confirm + DELETE on api.edit_geometry.
 *   - MoveGeometryDialog:   re-parent a geometry to any Context or ASU,
 *                           PATCH on api.edit_geometry.
 *
 * Both call `onDone(uuid)` on success so the caller can refresh the
 * geometry table.
 *
 * Move dialog UX:
 *   1. Optional trench filter (defaults to the current geometry's trench).
 *   2. Target context (required) — picked from the cached `contexts` store.
 *   3. Optional ASU under the target context — loaded on context change.
 *   4. Parent type (UUID, vocab.geometry_parent_type) — prefilled from
 *      the current row and overridable. Auto-updated when the target
 *      context's context_type slug matches a vocab term.
 */

import React, { useEffect, useMemo, useState } from 'react';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Typography from '@mui/material/Typography';

import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { SingleSelect } from 'components/input/InputFields';

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export function DeleteGeometryDialog({ open, row, onClose, onDone }) {
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState(null);

  const handleDelete = async () => {
    if (!row?.uuid) return;
    setBusy(true);
    setError(null);
    try {
      await makeRequest(
        'delete',
        `edit_geometry?uuid=eq.${row.uuid}`,
        {},
        { Prefer: 'return=minimal' }
      );
      onDone?.(row.uuid);
      onClose?.();
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Delete failed');
    } finally {
      setBusy(false);
    }
  };

  if (!row) return null;

  return (
    <Dialog open={open} onClose={() => !busy && onClose?.()} maxWidth="xs" fullWidth>
      <DialogTitle>Delete geometry?</DialogTitle>
      <DialogContent>
        <DialogContentText component="div">
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <span>This will permanently remove the following geometry:</span>
            <Box component="ul" sx={{ m: 0, pl: 2 }}>
              <li><strong>Context:</strong> {row.context_label || '—'}</li>
              <li><strong>Type:</strong> {row.geometry_type || '—'}</li>
              {row.geometry_description && (
                <li><strong>Description:</strong> {row.geometry_description}</li>
              )}
            </Box>
            <Typography variant="caption" sx={{ mt: 1, color: 'text.secondary' }}>
              The action is logged in the audit table but cannot be undone from
              the UI.
            </Typography>
          </Box>
        </DialogContentText>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button
          color="error"
          variant="contained"
          onClick={handleDelete}
          disabled={busy}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
        >
          Delete
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Move
// ---------------------------------------------------------------------------

// Map of context_type slug (as returned by list_context_parent) → matching
// geometry_parent_type vocab label, used to auto-pick a parent_type when
// the target context is chosen. Anything not in here leaves the current
// parent_type untouched.
const SLUG_TO_PARENT_TYPE_LABEL = {
  filldeposit: 'Fill/Deposit',
  surface:     'Surface',
  cut:         'Cut',
  structure:   'Structure',
  section:     'Section',
};

export function MoveGeometryDialog({ open, row, onClose, onDone }) {
  const terms     = useStore(state => state.terms);
  const contexts  = useStore(state => state.contexts);
  const trenches  = useStore(state => state.trenches);

  const [trenchUuid,   setTrenchUuid]   = useState(null);
  const [contextUuid,  setContextUuid]  = useState(null);
  const [asuUuid,      setAsuUuid]      = useState(null);
  const [parentTypeUuid, setParentTypeUuid] = useState(null);
  const [asuOptions,   setAsuOptions]   = useState([]);
  const [loadingMeta,  setLoadingMeta]  = useState(false);
  const [busy,         setBusy]         = useState(false);
  const [error,        setError]        = useState(null);

  // Prefill from the source row whenever the dialog opens.
  useEffect(() => {
    if (!open || !row?.uuid) return;
    setTrenchUuid(row.trench_uuid || null);
    setContextUuid(null);
    setAsuUuid(null);
    setAsuOptions([]);
    setError(null);
    setParentTypeUuid(null);
    setLoadingMeta(true);
    makeRequest(
      'get',
      `edit_geometry?uuid=eq.${row.uuid}&select=parent,parent_type`,
      {}, {}
    )
      .then(rows => {
        const r = rows?.[0];
        if (r?.parent_type) setParentTypeUuid(r.parent_type);
      })
      .catch(() => { /* non-fatal — user can pick manually */ })
      .finally(() => setLoadingMeta(false));
  }, [open, row?.uuid]);

  // Contexts filtered by selected trench (or all when none selected).
  const contextOptions = useMemo(() => {
    if (!contexts) return [];
    const list = trenchUuid
      ? contexts.filter(c => c.trench === trenchUuid)
      : contexts;
    return list.map(c => ({ value: c.value, label: c.label }));
  }, [contexts, trenchUuid]);

  // Load ASUs whenever the target context changes.
  useEffect(() => {
    setAsuUuid(null);
    if (!contextUuid) { setAsuOptions([]); return; }
    let cancelled = false;
    makeRequest(
      'get',
      `list_context_asu?context=eq.${contextUuid}&select=value,label&order=label`,
      {}, {}
    )
      .then(rows => { if (!cancelled) setAsuOptions(rows || []); })
      .catch(() => { if (!cancelled) setAsuOptions([]); });
    return () => { cancelled = true; };
  }, [contextUuid]);

  // Auto-pick parent_type from the target context's context_type slug
  // (if we can resolve it). Runs only on context change so we don't
  // clobber a manual override on every render.
  useEffect(() => {
    if (!contextUuid) return;
    let cancelled = false;
    makeRequest(
      'get',
      `list_context_parent?uuid=eq.${contextUuid}&select=context_type`,
      {}, {}
    )
      .then(rows => {
        if (cancelled) return;
        const slug = rows?.[0]?.context_type;
        const label = slug && SLUG_TO_PARENT_TYPE_LABEL[String(slug).toLowerCase()];
        if (!label) return;
        const term = (terms?.geometry_parent_type || [])
          .find(t => t.label === label);
        if (term) setParentTypeUuid(term.value);
      })
      .catch(() => { /* keep current parent_type */ });
    return () => { cancelled = true; };
  }, [contextUuid, terms]);

  const targetParentUuid = asuUuid || contextUuid;
  const canMove = Boolean(targetParentUuid && parentTypeUuid && !busy);
  const isNoOp  = targetParentUuid && row?.context_uuid &&
                  targetParentUuid === (asuUuid ? row.asu_uuid : row.context_uuid);

  const handleMove = async () => {
    if (!canMove || !row?.uuid) return;
    setBusy(true);
    setError(null);
    try {
      await makeRequest(
        'patch',
        `edit_geometry?uuid=eq.${row.uuid}`,
        { parent: targetParentUuid, parent_type: parentTypeUuid },
        { Prefer: 'return=minimal' }
      );
      onDone?.(row.uuid);
      onClose?.();
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Move failed');
    } finally {
      setBusy(false);
    }
  };

  if (!row) return null;

  // Wrap the SingleSelect inputs in a fake state shape so we don't depend on
  // the EditMode context being "on" for them to render in edit mode.
  // (The wider app turns edit mode on for the context page when these
  // dialogs are reachable, so this is purely defensive.)
  const trenchData       = { trench: trenchUuid };
  const setTrenchData    = (next) => {
    const v = typeof next === 'function' ? next(trenchData) : next;
    setTrenchUuid(v.trench ?? null);
  };
  const contextData      = { context: contextUuid };
  const setContextData   = (next) => {
    const v = typeof next === 'function' ? next(contextData) : next;
    setContextUuid(v.context ?? null);
  };
  const asuData          = { asu: asuUuid };
  const setAsuData       = (next) => {
    const v = typeof next === 'function' ? next(asuData) : next;
    setAsuUuid(v.asu ?? null);
  };
  const parentTypeData   = { parent_type: parentTypeUuid };
  const setParentTypeData = (next) => {
    const v = typeof next === 'function' ? next(parentTypeData) : next;
    setParentTypeUuid(v.parent_type ?? null);
  };

  return (
    <Dialog open={open} onClose={() => !busy && onClose?.()} maxWidth="sm" fullWidth>
      <DialogTitle>Move geometry to another context / ASU</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 0.5 }}>
          <Box sx={{ color: 'text.secondary' }}>
            <Typography variant="body2">
              <strong>From:</strong> {row.context_label || '—'}
              {row.asu_title ? ` › ASU ${row.asu_title}` : ''}
              {' '}({row.trench || '—'})
            </Typography>
            <Typography variant="body2">
              <strong>Geometry:</strong> {row.geometry_type || '—'}
              {row.geometry_description ? ` — ${row.geometry_description}` : ''}
            </Typography>
          </Box>

          <SingleSelect
            name="trench"
            label="Filter by trench (optional)"
            options={(trenches || []).map(t => ({ value: t.uuid, label: t.title || t.identifier || '' }))}
            optionLabel="label"
            optionValue="value"
            currData={trenchData}
            setCurrData={setTrenchData}
            disablePortal
          />

          <SingleSelect
            name="context"
            label="Target context *"
            options={contextOptions}
            optionLabel="label"
            optionValue="value"
            currData={contextData}
            setCurrData={setContextData}
            disablePortal
          />

          <SingleSelect
            name="asu"
            label="Target ASU (optional)"
            options={asuOptions}
            optionLabel="label"
            optionValue="value"
            currData={asuData}
            setCurrData={setAsuData}
            disablePortal
          />

          <SingleSelect
            name="parent_type"
            label="Parent type *"
            options={terms?.geometry_parent_type || []}
            optionLabel="label"
            optionValue="value"
            currData={parentTypeData}
            setCurrData={setParentTypeData}
            disablePortal
          />

          {isNoOp && (
            <Alert severity="info">
              The selected target is the same as the current parent — nothing
              would change.
            </Alert>
          )}

          {loadingMeta && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}>
              <CircularProgress size={14} />
              <Typography variant="caption">Loading current parent metadata…</Typography>
            </Box>
          )}

          {error && (
            <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button
          variant="contained"
          onClick={handleMove}
          disabled={!canMove || isNoOp}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
        >
          Move
        </Button>
      </DialogActions>
    </Dialog>
  );
}
