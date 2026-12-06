import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { formatISO } from 'date-fns';
import { isMobile } from 'react-device-detect';
import { v4 as uuidv4 } from 'uuid';
import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonGroup from '@mui/material/ButtonGroup';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CameraIcon from '@mui/icons-material/PhotoCamera';
import StopIcon from '@mui/icons-material/Stop';
import { DataGrid } from '@mui/x-data-grid';

import { useStore } from '@/stores/store';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { makeRequest } from 'services/query';
import { playScanTone } from 'services/scanSound';
import {
  REPEAT_WINDOW_MS,
  applyCheckins,
  buildCheckins,
  crateOptionLabel,
  dailyCheckSummary,
  groupByCrate,
  initialScanState,
  itemOptionLabel,
  localLookup,
  parseScan,
  pendingEntries,
  scanFeedback,
  scanReducer,
} from 'helpers/apothiki';
import PageHeader from 'components/layout/PageHeader';
import { HalfPage, PageContent } from 'components/layout/Sheets';
import { NavLeft, NavRight } from 'components/layout/NavMenu';
import { CheckInIcon } from 'components/LocalIcons';
import QrCamera from 'components/sheets/excavation/apothiki/QrCamera';

/**
 * Side menus for touch devices only. In portrait the two halves stack, and
 * these are the way between them; on a desktop both halves are in view.
 */
const LEFT_MENU = [{ Icon: CheckInIcon, scrollTarget: 'checkscan', title: 'Scan' }];
const RIGHT_MENU = [{ iconClass: 'fa fa-list fa-fw', scrollTarget: 'checklist', title: "Day's list" }];

/** Pause before a batch goes out, so a run of scans travels as one request. */
const SEND_DELAY_MS = 400;

const TONE_SEVERITY = { ok: 'success', crate: 'info', warn: 'warning', error: 'error' };
const STATUS_ORDER = { null: 0, absent: 1, present: 2 };

const today = () => formatISO(new Date(), { representation: 'date' });
const errorText = (error) => error?.response?.data?.message ?? error?.message ?? String(error);

/**
 * The daily bag check (#55, step 5). Scan a crate, then the bags and finds
 * that go in it: each scan is a check-in, and an item's first one certifies
 * it came back from the field. Items can also be marked Present or Absent by
 * hand, and "Finish" marks what is left as absent with a reason.
 *
 * Check-ins are saved in small batches as you scan (one POST per crate to
 * api.edit_checkin). A failed batch stays in the list for a retry, so a
 * dropped connection loses nothing.
 */
const ApothikiCheck = () => {
  // Check-ins are created, never edited, so they follow canCreate: that is
  // what stays true offline (offline/editLock.js, OFFLINE_CREATE_ITEMS).
  const { canCreate: canCheckIn } = useMenuAccess('apothiki.check');
  const activeActor = useStore((state) => state.activeActor);
  const trenches = useStore((state) => state.trenches) || [];
  const reasons = useStore((state) => state.terms?.checkin_reason) || [];

  const [day, setDay] = useState(today);
  const [trench, setTrench] = useState(null);
  const [items, setItems] = useState([]);
  const [crates, setCrates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [camera, setCamera] = useState(false);
  const [banner, setBanner] = useState(null);
  const [typed, setTyped] = useState('');
  const [absentFor, setAbsentFor] = useState(null); // { items, bulk }
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);

  const [session, dispatch] = useReducer(scanReducer, day, initialScanState);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const cratesRef = useRef(crates);
  cratesRef.current = crates;
  const lookupCache = useRef(new Map());
  const inFlight = useRef(new Set());
  const inputRef = useRef(null);

  const crateMap = useMemo(() => new Map(crates.map((c) => [c.uuid, c])), [crates]);

  // --- data -------------------------------------------------------------
  const loadItems = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const filter = `date_collected=eq.${day}${trench ? `&trench=eq.${trench}` : ''}`;
      setItems(await makeRequest('get', `list_apothiki_items?${filter}&order=kind,identifier`, {}, {}));
    } catch (error) {
      setItems([]);
      setLoadError(`Could not load the day's bags and finds: ${errorText(error)}`);
    } finally {
      setLoading(false);
    }
  }, [day, trench]);

  useEffect(() => { loadItems(); }, [loadItems]);
  useEffect(() => { dispatch({ type: 'setCheckDate', checkDate: day }); }, [day]);

  useEffect(() => {
    makeRequest('get', 'list_crates?active=is.true&order=identifier&select=uuid,identifier,title,location_path', {}, {})
      .then(setCrates)
      .catch((error) => console.error('Could not load crates:', error));
  }, []);

  // --- scanning ---------------------------------------------------------
  const handleCode = useCallback(async (raw) => {
    const at = Date.now();
    const uuid = parseScan(raw);
    if (!uuid) {
      dispatch({ type: 'scanned', uuid: String(raw ?? ''), lookup: null, at });
      return;
    }
    // A code still in front of the camera: let the reducer slide its window
    // without looking it up again ~7 times a second.
    const last = sessionRef.current.lastScan;
    if (last?.uuid === uuid && at - last.at < REPEAT_WINDOW_MS) {
      dispatch({ type: 'scanned', uuid, lookup: null, at });
      return;
    }
    let lookup = localLookup(uuid, itemsRef.current, cratesRef.current) ?? lookupCache.current.get(uuid);
    if (lookup === undefined) {
      try {
        [lookup] = await makeRequest('get', `apothiki_lookup?uuid=eq.${uuid}`, {}, {});
        lookup = lookup ?? null;
        lookupCache.current.set(uuid, lookup);
      } catch (error) {
        setBanner({ tone: 'error', message: `Could not look the code up: ${errorText(error)}` });
        playScanTone('error');
        return;
      }
    }
    dispatch({ type: 'scanned', uuid, lookup, at });
  }, []);

  // Sound and banner for each new entry.
  const seenEntries = useRef(0);
  useEffect(() => {
    if (session.entries.length <= seenEntries.current) {
      seenEntries.current = session.entries.length;
      return;
    }
    seenEntries.current = session.entries.length;
    const fb = scanFeedback(session.entries.at(-1), session.targetCrate);
    setBanner(fb);
    playScanTone(fb.tone);
  }, [session.entries, session.targetCrate]);

  // Save pending scans in batches.
  const sendPending = useCallback(async (entries) => {
    for (const [crate, group] of groupByCrate(entries)) {
      group.forEach((e) => inFlight.current.add(e.id));
      const ids = group.map((e) => e.id);
      try {
        const rows = buildCheckins(group.map((e) => ({ uuid: e.uuid, kind: e.kind })), {
          status: 'present', crate, method: 'scan', actor: activeActor?.uuid, now: () => new Date(), newUuid: uuidv4,
        });
        await makeRequest('POST', 'edit_checkin', rows, { Prefer: 'return=minimal' });
        dispatch({ type: 'sent', ids });
        setItems((prev) => applyCheckins(prev, rows, crateMap));
      } catch (error) {
        dispatch({ type: 'failed', ids, error: errorText(error) });
      } finally {
        group.forEach((e) => inFlight.current.delete(e.id));
      }
    }
  }, [activeActor?.uuid, crateMap]);

  useEffect(() => {
    if (!canCheckIn) return undefined;
    const due = pendingEntries(session).filter((e) => e.sendState === 'pending' && !inFlight.current.has(e.id));
    if (!due.length) return undefined;
    const timer = setTimeout(() => sendPending(due), SEND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [session.entries, canCheckIn, sendPending]);

  const failed = pendingEntries(session).filter((e) => e.sendState === 'failed');
  const unsaved = pendingEntries(session).length;

  // --- manual check-ins -------------------------------------------------
  const notify = (message, tone = 'ok') => setBanner({ tone, message });

  const saveManual = async (list, opts) => {
    setSaving(true);
    try {
      const rows = buildCheckins(list, { actor: activeActor?.uuid, now: () => new Date(), newUuid: uuidv4, ...opts });
      await makeRequest('POST', 'edit_checkin', rows, { Prefer: 'return=minimal' });
      setItems((prev) => applyCheckins(prev, rows, crateMap));
      return true;
    } catch (error) {
      notify(`Not saved: ${errorText(error)}`, 'error');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const markPresent = async (row) => {
    const crate = session.targetCrate;
    if (await saveManual([row], { status: 'present', crate: crate.uuid, method: 'manual' })) {
      notify(`${row.kind === 'find' ? 'Find' : 'Bag'} ${row.identifier} → crate ${crate.identifier}`);
    }
  };

  const openAbsent = (list, bulk) => {
    setReason('');
    setComment('');
    setAbsentFor({ items: list, bulk });
  };

  const confirmAbsent = async () => {
    const { items: list, bulk } = absentFor;
    if (await saveManual(list, { status: 'absent', reason: reason || null, comment, method: bulk ? 'bulk' : 'manual' })) {
      notify(`${list.length} marked absent.`, 'warn');
      setAbsentFor(null);
    }
  };

  // --- view -------------------------------------------------------------
  const summary = dailyCheckSummary(items);
  const rows = useMemo(
    () => [...items].sort((a, b) => STATUS_ORDER[a.checkin_status ?? 'null'] - STATUS_ORDER[b.checkin_status ?? 'null']),
    [items],
  );

  const columns = [
    {
      field: 'checkin_status', headerName: 'Status', width: 110,
      renderCell: ({ value }) => (
        <Chip size="small" label={value ?? 'unchecked'} color={value === 'present' ? 'success' : value === 'absent' ? 'warning' : 'default'} />
      ),
    },
    { field: 'kind', headerName: 'Kind', width: 70 },
    { field: 'identifier', headerName: 'No.', width: 80 },
    { field: 'category_text', headerName: 'Category', flex: 1 },
    { field: 'context_text', headerName: 'Context', flex: 1 },
    { field: 'crate_identifier', headerName: 'Crate', width: 80 },
    { field: 'checkin_reason_text', headerName: 'Reason', flex: 1 },
    ...(canCheckIn ? [{
      field: 'actions', headerName: '', width: 190, sortable: false, filterable: false,
      renderCell: ({ row }) => (
        <ButtonGroup size="small">
          <Button
            onClick={() => markPresent(row)}
            disabled={saving || !session.targetCrate}
            title={session.targetCrate ? `Into crate ${session.targetCrate.identifier}` : 'Choose or scan a crate first'}
          >
            Present
          </Button>
          <Button color="warning" onClick={() => openAbsent([row], false)} disabled={saving}>Absent</Button>
        </ButtonGroup>
      ),
    }] : []),
  ];

  return (
    <>
      <PageHeader IconComponent={CheckInIcon} title="Bag check" noList />
      <PageContent>
        <HalfPage>
          <Box id="checkscan" sx={{ p: 2, height: '100%', overflow: 'auto' }}>
            <Stack spacing={2}>
              <Stack direction="row" spacing={1}>
                <TextField
                  type="date" label="Collected on" value={day}
                  onChange={(e) => setDay(e.target.value || today())}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
                <Autocomplete
                  sx={{ flex: 1 }}
                  options={trenches}
                  getOptionLabel={(t) => t.title ?? t.identifier ?? ''}
                  value={trenches.find((t) => t.uuid === trench) ?? null}
                  onChange={(_, t) => setTrench(t?.uuid ?? null)}
                  renderInput={(params) => <TextField {...params} label="Trench (all if empty)" />}
                />
              </Stack>

              <Autocomplete
                options={crates}
                getOptionLabel={crateOptionLabel}
                isOptionEqualToValue={(a, b) => a.uuid === b.uuid}
                value={session.targetCrate ? crateMap.get(session.targetCrate.uuid) ?? null : null}
                onChange={(_, c) => dispatch({
                  type: 'setCrate',
                  crate: c ? { uuid: c.uuid, kind: 'crate', identifier: c.identifier, summary: c.title } : null,
                })}
                renderInput={(params) => <TextField {...params} label="Checking into crate (or scan its label)" />}
              />

              {!canCheckIn && <Alert severity="info">Read-only: your role or settings don't allow check-ins.</Alert>}

              {canCheckIn && (
                <>
                  <Button
                    variant={camera ? 'outlined' : 'contained'}
                    size="large"
                    startIcon={camera ? <StopIcon /> : <CameraIcon />}
                    onClick={() => setCamera((on) => !on)}
                  >
                    {camera ? 'Stop camera' : 'Scan with camera'}
                  </Button>
                  <QrCamera active={camera} onCode={handleCode} />
                  <TextField
                    inputRef={inputRef}
                    label="Or type / hand-scanner"
                    value={typed}
                    autoFocus={!camera}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && typed.trim()) {
                        handleCode(typed);
                        setTyped('');
                      }
                    }}
                    helperText="A handheld scanner types the code and presses Enter."
                  />
                  <Autocomplete
                    options={items}
                    getOptionLabel={itemOptionLabel}
                    isOptionEqualToValue={(a, b) => a.uuid === b.uuid}
                    value={null}
                    blurOnSelect
                    disabled={!session.targetCrate || saving}
                    onChange={(_, row) => { if (row) markPresent(row); }}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Or pick a bag or find"
                        helperText={session.targetCrate
                          ? "From this day's list. It is checked into the crate above."
                          : 'Choose a crate first.'}
                      />
                    )}
                  />
                </>
              )}

              {banner && (
                <Alert severity={TONE_SEVERITY[banner.tone]} variant="filled" sx={{ fontSize: '1.25rem' }}>
                  {banner.message}
                </Alert>
              )}

              {failed.length > 0 && (
                <Alert
                  severity="error"
                  action={<Button color="inherit" onClick={() => sendPending(failed)}>Retry</Button>}
                >
                  {failed.length} scanned {failed.length === 1 ? 'item' : 'items'} not saved: {failed[0].error}
                </Alert>
              )}
              {unsaved > failed.length && (
                <Typography variant="caption" color="text.secondary">Saving {unsaved - failed.length}…</Typography>
              )}

              <Box>
                <Typography variant="subtitle2">This session</Typography>
                {[...session.entries].reverse().slice(0, 12).map((e) => {
                  const fb = scanFeedback(e, crateMap.get(e.crate) ?? (e.outcome === 'crate' ? null : session.targetCrate));
                  const saved = e.sendState === 'sent' ? ' ✓' : e.sendState === 'failed' ? ' ✗' : '';
                  return (
                    <Typography key={e.id} variant="body2" color={fb.tone === 'error' ? 'error' : fb.tone === 'warn' ? 'warning.main' : 'text.primary'}>
                      {fb.message}{saved}
                    </Typography>
                  );
                })}
              </Box>
            </Stack>
          </Box>
          {isMobile && <NavLeft menuItems={LEFT_MENU} />}
        </HalfPage>

        <HalfPage>
          <Box id="checklist" sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip label={`${summary.total} collected`} />
              <Chip color="success" label={`${summary.present} present`} />
              <Chip color="warning" label={`${summary.absent} absent`} />
              <Chip label={`${summary.unchecked} unchecked`} variant="outlined" />
              <Box sx={{ flex: 1 }} />
              {canCheckIn && (
                <Button
                  variant="outlined"
                  color="warning"
                  disabled={summary.unchecked === 0 || saving}
                  onClick={() => openAbsent(summary.uncheckedItems, true)}
                >
                  Finish: mark {summary.unchecked} absent
                </Button>
              )}
            </Stack>
            {loadError && <Alert severity="error">{loadError}</Alert>}
            <Box sx={{ flex: 1, minHeight: 300 }}>
              <DataGrid
                rows={rows}
                columns={columns}
                getRowId={(r) => r.uuid}
                loading={loading}
                density="compact"
                disableRowSelectionOnClick
              />
            </Box>
          </Box>
          {isMobile && <NavRight menuItems={RIGHT_MENU} />}
        </HalfPage>
      </PageContent>

      <Dialog open={Boolean(absentFor)} onClose={() => !saving && setAbsentFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {absentFor?.bulk ? `Mark ${absentFor.items.length} unchecked as absent` : 'Mark absent'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)}>
              <MenuItem value="">No reason yet</MenuItem>
              {reasons.map((r) => <MenuItem key={r.value} value={r.value}>{r.label}</MenuItem>)}
            </TextField>
            <TextField label="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} multiline minRows={2} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAbsentFor(null)} disabled={saving}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={confirmAbsent} disabled={saving}>Mark absent</Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default ApothikiCheck;
