import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import { isMobile, isTablet } from 'react-device-detect';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Grid from '@mui/material/Grid';
import Tooltip from '@mui/material/Tooltip';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';

import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { useExcavationData } from 'hooks/getData';

import AddGeomMap from 'components/sheets/excavation/map/AddGeomMap';
import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';

import { handleInputChange } from 'helpers/buttonActions';
import {
  InputText,
  InputTextMulti,
  SingleSelect,
  ToggleButtons,
} from 'components/input/InputFields';
import { PARENT_COLUMN_BY_SLUG, PARENT_COLUMNS } from '@/helpers/asuParent';
import DuplicateWarning from 'components/input/DuplicateWarning';

/**
 * Quick-add ASU form for the field home menu (`/Asu/Add`).
 *
 * Mirrors the NewContext / NewFind / NewBag structure:
 *   - Step 1 — Parent: pick trench (filters parent list), pick parent
 *     context, enter identifier + type + title.
 *   - Step 2 — Location (optional): draw a polygon or capture vertices
 *     via GNSS.
 *
 * On save, a row is POSTed to `api.edit_context_asu` with exactly one
 * of `parent_filldeposit | parent_surface | parent_section` set, based
 * on the parent context's `context_type` slug.
 */
const NewAsu = ({ parent, parentId }) => {
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const trenches  = useStore(state => state.trenches);
  const contexts  = useStore(state => state.contexts);
  const terms     = useStore(state => state.terms);
  const activeActor = useStore(state => state.activeActor);
  const navigate = useNavigate();
  // Re-fetch the global excavation cache after save so the new ASU
  // appears in dropdowns on other Add flows immediately.
  const refreshExcavationData = useExcavationData();

  const [isMissingInput, setIsMissingInput] = useState(true);
  // Parent context's context_type slug (e.g. 'filldeposit' | 'surface' |
  // 'section') — drives which parent_* column on edit_context_asu the
  // parent uuid is written into. Loaded from list_context_parent after
  // the user picks a parent (the view exposes context_type as a slug).
  const [parentContextType, setParentContextType] = useState(null);
  const phone = isMobile && !isTablet;
  // Bumped whenever we externally mutate formData.geom (e.g. inherit from
  // parent context) — used as a `key` on AddGeomMap so it re-mounts and
  // picks up the new geometry. AddGeomMap only reads currData.geom on
  // mount, so without a remount the map wouldn't show the inherited shape.
  const [geomRev, setGeomRev] = useState(0);
  const [inheriting, setInheriting] = useState(false);

  const [formData, setFormData] = useState({
    uuid: uuidv4(),
    trench: parent === 'trench' ? parentId : null,
    parent_context: parent === 'context' ? parentId : null,
    identifier: null,
    type: null,
    title: null,
    comment: null,
    status: null,
    created_by: activeActor?.uuid || null,
  });

  // Required fields: trench, parent context, identifier, type.
  useEffect(() => {
    const required = ['trench', 'parent_context', 'identifier', 'type'];
    const ok = required.every(f => formData[f] !== null && formData[f] !== '');
    setIsMissingInput(!ok);
  }, [formData]);

  // activeActor may load asynchronously after this form mounts — backfill
  // created_by once it becomes available so the field doesn't stay blank.
  useEffect(() => {
    if (activeActor?.uuid && !formData.created_by) {
      setFormData(prev => ({ ...prev, created_by: activeActor.uuid }));
    }
  }, [activeActor, formData.created_by]);

  // Parent-context list filtered by selected trench (uses cached store data).
  const parentContextOptions = useMemo(() => {
    if (!contexts) return [];
    if (!formData.trench) return contexts;
    return contexts.filter(c => c.trench === formData.trench);
  }, [contexts, formData.trench]);

  // Resolve the parent context's context_type so we know which FK column
  // to set on save. There is no `api.edit_context` umbrella view (only
  // per-type edit views), so we read from `list_context_parent` which
  // already exposes context_type as a slug (e.g. 'filldeposit').
  useEffect(() => {
    let cancelled = false;
    if (!formData.parent_context) { setParentContextType(null); return; }
    (async () => {
      try {
        const rows = await makeRequest(
          'get',
          `list_context_parent?uuid=eq.${formData.parent_context}&select=context_type`,
          {}, {}
        );
        if (cancelled) return;
        setParentContextType(rows?.[0]?.context_type ?? null);
      } catch (e) {
        console.warn('NewAsu: failed to resolve parent context_type', e);
        if (!cancelled) setParentContextType(null);
      }
    })();
    return () => { cancelled = true; };
  }, [formData.parent_context]);

  const handleSave = async () => {
    // Cuts and structures have no ASU parent column; refuse rather than post
    // an ASU the foreign key rejects (or queue one that is bound to fail).
    // An unresolved type (null, e.g. offline) still falls through below.
    if (parentContextType && !PARENT_COLUMN_BY_SLUG[parentContextType]) {
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: 'Cuts and structures cannot have ASUs. Choose a fill/deposit, surface or section.',
      });
      setSnackbarOpen(true);
      return;
    }

    // parentContextType is already a slug (from list_context_parent), so
    // resolve the FK column directly via the slug map.
    const parentColumn = PARENT_COLUMN_BY_SLUG[parentContextType] || 'parent_filldeposit';

    // Build the payload — only the matching parent_* column carries the FK,
    // all others stay null. Strip helper-only keys (trench, parent_context).
    const {
      trench: _trench,
      parent_context: _parent,
      ...rest
    } = formData;

    const payload = {
      ...rest,
      updated_at: formatISO(new Date()),
      updated_by: activeActor?.uuid || null,
    };
    PARENT_COLUMNS.forEach(col => { payload[col] = null; });
    payload[parentColumn] = formData.parent_context;

    let newUuid = null;
    try {
      const updated = await makeRequest(
        'POST',
        'edit_context_asu',
        payload,
        { Prefer: "return=representation" }
      );
      newUuid = updated?.[0]?.uuid;
      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        // An ASU saved offline comes back as a provisional row (Phase I.2).
        messageText: updated?.[0]?._pending
          ? "ASU saved on this device. It will be sent when you're back online."
          : 'ASU added.',
      });
    } catch (error) {
      console.error('NewAsu save failed', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: 'Save failed: \n\n' + error.message + ' \n ' + error.response?.data?.message,
      });
    }
    setSnackbarOpen(true);
    try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
    // ASUs don't have a standalone detail page yet — return to the parent
    // context if known, otherwise to the home menu.
    if (formData.parent_context) {
      navigate(`/Context/${formData.parent_context}`);
    } else {
      navigate('/');
    }
  };

  const handleCancel = () => navigate('/');

  // Pull the parent context's geometry into the ASU as a starting point.
  // Useful when the ASU covers the whole context (the user can then tweak
  // vertices instead of re-capturing the whole shape from GPS). Reads
  // from list_context_parent since there is no api.edit_context view.
  const handleInheritGeom = async () => {
    if (!formData.parent_context) return;
    setInheriting(true);
    try {
      const rows = await makeRequest(
        'get',
        `list_context_parent?uuid=eq.${formData.parent_context}&select=geom`,
        {}, {}
      );
      const inherited = rows?.[0]?.geom ?? null;
      if (!inherited) {
        setSnackbarData({
          actionType: 'load',
          messageType: 'warning',
          messageText: 'Parent context has no geometry to inherit.',
        });
        setSnackbarOpen(true);
        return;
      }
      setFormData(prev => ({ ...prev, geom: inherited }));
      setGeomRev(r => r + 1);
    } catch (e) {
      console.error('NewAsu: inherit geom failed', e);
      setSnackbarData({
        actionType: 'load',
        messageType: 'error',
        messageText: 'Failed to load parent context geometry: ' + (e.message || ''),
      });
      setSnackbarOpen(true);
    } finally {
      setInheriting(false);
    }
  };

  const steps = [
    {
      label: 'ASU Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="ASU Information">
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="trench"
                label="Trench"
                currData={formData}
                setCurrData={setFormData}
                options={trenches}
                optionLabel="title"
                optionValue="uuid"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="parent_context"
                label="Parent context"
                currData={formData}
                setCurrData={setFormData}
                options={parentContextOptions}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputText
                name="identifier"
                label="ASU number / id"
                value={formData.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
              />
              <DuplicateWarning kind="asu" record={formData} />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="type"
                label="ASU Type"
                currData={formData}
                setCurrData={setFormData}
                options={terms?.asu_type}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputText
                name="title"
                label="Title"
                value={formData.title}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputTextMulti
                name="comment"
                label="Comment"
                value={formData.comment}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
                rows={3}
              />
            </Grid>
            <Grid
              size={{ xs: 12 }}
              sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}
            >
              <ToggleButtons
                name="status"
                label="Status"
                currData={formData}
                setCurrData={setFormData}
                options={terms?.context_status}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
          </NewDataEntry>
        </Grid>
      ),
    },
    {
      label: 'Location',
      content: () => (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <Box
            sx={{
              p: 1,
              borderBottom: '1px solid',
              borderColor: 'divider',
            }}
          >
            <Tooltip
              title="Copy the parent context's polygon as a starting point. You can then drag/extend vertices."
              enterTouchDelay={0}
            >
              {/* span wrapper so Tooltip works on a disabled button */}
              <span style={{ display: phone ? 'block' : 'inline-block' }}>
                <Button
                  variant="outlined"
                  size="large"
                  fullWidth={phone}
                  startIcon={<ContentCopyIcon />}
                  disabled={!formData.parent_context || inheriting}
                  onClick={handleInheritGeom}
                  sx={{ minHeight: 48 }}
                >
                  {inheriting ? 'Loading…' : 'Inherit from Context'}
                </Button>
              </span>
            </Tooltip>
          </Box>
          <Box sx={{ flex: 1, minHeight: 320 }}>
            <AddGeomMap
              key={geomRev}
              currData={formData}
              setCurrData={setFormData}
              geomType="Polygon"
              mapName="new_asu_map"
            />
          </Box>
        </Box>
      ),
      isNextDisabled: () => isMissingInput,
    },
  ];

  return (
    <FullScreenStepper
      steps={steps}
      parent={parent}
      parentId={parentId}
      onSave={handleSave}
      onCancel={handleCancel}
    />
  );
};

export default NewAsu;
