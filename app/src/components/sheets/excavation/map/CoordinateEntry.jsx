/**
 * CoordinateEntry.jsx — #111
 *
 * The "Coordinates" capture mode shared by GeoEditMode and AddGeomMap:
 *   - Type:  E / N / Z fields, one vertex at a time. Pasting an Emlid
 *            "copy point" into any field fills all three.
 *   - Paste: a text area for one or more Emlid points, a CSV export (with
 *            or without a header row), rows of E N Z, or GeoJSON. Parsed as you type and previewed before applying.
 *
 * Parsing and checking live in helpers/coordinateEntry.js; this component
 * only collects text and hands vertices ({x,y,z} in EPSG:32635, with `src`
 * 'typed' or 'pasted' — see helpers/geometrySource.js) back:
 *   onAdd(vertices)            — append (a point is replaced by the caller)
 *   onReplace({mode, vertices}) — GeoJSON: the whole geometry
 *
 * Nothing is applied while there is an error, and a missing elevation is an
 * error unless the user gives one explicitly — never a silent 0.
 */

import React, { useMemo, useRef, useState } from 'react';
import { transform } from 'ol/proj';

import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import AddLocationAltIcon from '@mui/icons-material/AddLocationAlt';

import {
  checkVertices, fillMissingZ, parseCoordinateText, parseEmlidText, parseNumber,
} from 'helpers/coordinateEntry';
import { GEOMETRY_SOURCE } from 'helpers/geometrySource';
import { SITE_CENTER_UTM, SITE_EXTENT, SITE_PROJECTION } from './olSetup';

const toUtm = (lonLat) => transform(lonLat, 'EPSG:4326', SITE_PROJECTION);
const CHECK_OPTS = { extent: SITE_EXTENT, center: SITE_CENTER_UTM };

const MODE_LABEL = { point: 'point', line: 'line', polygon: 'polygon' };
const KIND_LABEL = { emlid: 'Emlid', rows: 'E N Z rows', csv: 'CSV with header', geojson: 'GeoJSON' };

const fmt = (n) => (Number.isFinite(n) ? n.toFixed(3) : '—');

function Messages({ errors, warnings }) {
  if (!errors.length && !warnings.length) return null;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {errors.length > 0 && (
        <Alert severity="error" sx={{ py: 0 }}>
          {errors.slice(0, 5).map((e, i) => <div key={i}>{e}</div>)}
          {errors.length > 5 && <div>…and {errors.length - 5} more</div>}
        </Alert>
      )}
      {warnings.length > 0 && (
        <Alert severity="warning" sx={{ py: 0 }}>
          {warnings.slice(0, 3).map((w, i) => <div key={i}>{w}</div>)}
          {warnings.length > 3 && <div>…and {warnings.length - 3} more</div>}
        </Alert>
      )}
    </Box>
  );
}

function VertexPreview({ vertices }) {
  if (!vertices.length) return null;
  const shown = vertices.slice(0, 8);
  return (
    <Box component="table" sx={{
      fontFamily: 'monospace', fontSize: '0.75rem', borderCollapse: 'collapse',
      '& td, & th': { px: 1, textAlign: 'right' },
    }}>
      <thead><tr><th>#</th><th>E</th><th>N</th><th>Z</th></tr></thead>
      <tbody>
        {shown.map((v, i) => (
          <tr key={i}><td>{i + 1}</td><td>{fmt(v.x)}</td><td>{fmt(v.y)}</td><td>{fmt(v.z)}</td></tr>
        ))}
        {vertices.length > shown.length && (
          <tr><td colSpan={4}>…{vertices.length - shown.length} more</td></tr>
        )}
      </tbody>
    </Box>
  );
}

export default function CoordinateEntry({
  mode,                    // 'point' | 'line' | 'polygon'
  canChangeMode = false,   // may GeoJSON switch the geometry type?
  onAdd,
  onReplace,
  compact = false,         // stack fields vertically (phones)
}) {
  const [tab, setTab] = useState('type');
  const [pasted, setPasted] = useState('');
  const [fillZ, setFillZ] = useState('');

  // ── Type ──────────────────────────────────────────────────────────────
  const [e, setE] = useState('');
  const [n, setN] = useState('');
  const [z, setZ] = useState('');
  const eRef = useRef(null);

  const typed = { x: parseNumber(e), y: parseNumber(n), z: parseNumber(z) };
  const typedComplete = e.trim() && n.trim() && z.trim();
  const typedReadErrors = typedComplete
    ? [['Easting', e, typed.x], ['Northing', n, typed.y], ['Elevation', z, typed.z]]
      .filter(([, raw, v]) => !Number.isFinite(v))
      .map(([name, raw]) => `Could not read ${name} "${raw}" as metres`)
    : [];
  const typedCheck = typedComplete && !typedReadErrors.length
    ? checkVertices([typed], CHECK_OPTS)
    : { errors: [], warnings: [] };
  const typedErrors = [...typedReadErrors, ...typedCheck.errors];
  const canAddTyped = Boolean(typedComplete) && typedErrors.length === 0;

  const addTyped = () => {
    if (!canAddTyped) return;
    onAdd([{ ...typed, src: GEOMETRY_SOURCE.TYPED }]);
    setE(''); setN(''); setZ('');
    eRef.current?.focus();
  };

  // An Emlid copy pasted into any field fills all three.
  const handleFieldPaste = (evt) => {
    const text = evt.clipboardData?.getData('text') ?? '';
    if (!/easting|northing|elevation/i.test(text)) return;
    const { vertices } = parseEmlidText(text);
    const blocks = text.match(/easting/gi)?.length ?? 0;
    if (vertices.length === 1 && blocks <= 1) {
      evt.preventDefault();
      const v = vertices[0];
      setE(String(v.x)); setN(String(v.y)); setZ(String(v.z));
    } else {
      // Several points (or a broken one) — show them in the paste tab
      evt.preventDefault();
      setPasted(text);
      setTab('paste');
    }
  };

  // ── Paste ─────────────────────────────────────────────────────────────
  const parsed = useMemo(() => parseCoordinateText(pasted, { toUtm }), [pasted]);
  const missingZ = parsed.vertices.filter(v => !Number.isFinite(v.z)).length;
  const fillZValue = parseNumber(fillZ);
  const pastedVertices = missingZ && Number.isFinite(fillZValue)
    ? fillMissingZ(parsed.vertices, fillZValue)
    : parsed.vertices;

  const pasteCheck = checkVertices(pastedVertices, CHECK_OPTS);
  const modeErrors = [];
  if (parsed.kind === 'geojson' && parsed.mode && parsed.mode !== mode && !canChangeMode) {
    modeErrors.push(`This is a ${MODE_LABEL[parsed.mode]}, but the geometry being edited is a ${MODE_LABEL[mode]}`);
  }
  if (parsed.kind !== 'geojson' && mode === 'point' && parsed.vertices.length > 1) {
    modeErrors.push(`A point takes one vertex; this has ${parsed.vertices.length}`);
  }
  // Each per-vertex "no elevation" collapses into the fill-in prompt.
  const checkErrors = missingZ && !Number.isFinite(fillZValue)
    ? pasteCheck.errors.filter(m => !/no elevation$/.test(m))
    : pasteCheck.errors;
  const pasteErrors = [...parsed.errors, ...modeErrors, ...checkErrors];
  const pasteWarnings = [...parsed.warnings, ...pasteCheck.warnings];
  const needsZ = missingZ > 0 && !Number.isFinite(fillZValue);
  const canApplyPaste = parsed.vertices.length > 0 && pasteErrors.length === 0 && !needsZ;

  const applyPaste = () => {
    if (!canApplyPaste) return;
    const tagged = pastedVertices.map(v => ({ ...v, src: GEOMETRY_SOURCE.PASTED }));
    if (parsed.kind === 'geojson') onReplace({ mode: parsed.mode, vertices: tagged });
    else onAdd(tagged);
    setPasted('');
    setFillZ('');
  };

  const count = parsed.vertices.length;
  const applyLabel = parsed.kind === 'geojson'
    ? `Use this ${MODE_LABEL[parsed.mode] ?? 'geometry'}`
    : mode === 'point' ? 'Set point' : `Add ${count} vert${count === 1 ? 'ex' : 'ices'}`;

  // ── Render ────────────────────────────────────────────────────────────
  const field = (label, value, set, extra = {}) => (
    <TextField
      label={label}
      size="small"
      value={value}
      onChange={(evt) => set(evt.target.value)}
      onPaste={handleFieldPaste}
      onKeyDown={(evt) => { if (evt.key === 'Enter') addTyped(); }}
      sx={{ flex: 1, minWidth: 0 }}
      slotProps={{ htmlInput: { inputMode: 'decimal', autoComplete: 'off' } }}
      {...extra}
    />
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1 }}>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={tab}
        onChange={(_, v) => v && setTab(v)}
        sx={{ alignSelf: 'flex-start' }}
      >
        <ToggleButton value="type">Type E / N / Z</ToggleButton>
        <ToggleButton value="paste">Paste</ToggleButton>
      </ToggleButtonGroup>

      {tab === 'type' && (
        <>
          <Stack direction={compact ? 'column' : 'row'} spacing={1} sx={{ alignItems: compact ? 'stretch' : 'center' }}>
            {field('Easting (E)', e, setE, { inputRef: eRef })}
            {field('Northing (N)', n, setN)}
            {field('Elevation (Z, m)', z, setZ)}
            <Button
              variant="contained"
              startIcon={<AddLocationAltIcon />}
              disabled={!canAddTyped}
              onClick={addTyped}
              sx={{ minHeight: 40, whiteSpace: 'nowrap' }}
            >
              {mode === 'point' ? 'Set point' : 'Add vertex'}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            UTM 35N (EPSG:32635), metres. Pasting a point copied from Emlid fills all three fields.
          </Typography>
          <Messages errors={typedErrors} warnings={typedCheck.warnings} />
        </>
      )}

      {tab === 'paste' && (
        <>
          <TextField
            multiline
            minRows={3}
            maxRows={8}
            size="small"
            placeholder={'Paste Emlid points, a CSV export, rows of E N Z, or GeoJSON'}
            value={pasted}
            onChange={(evt) => setPasted(evt.target.value)}
            slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: 'monospace', fontSize: '0.8rem' } } }}
          />
          {parsed.kind && (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip size="small" label={KIND_LABEL[parsed.kind]} />
              {parsed.kind === 'geojson' && parsed.mode && <Chip size="small" label={parsed.mode} />}
              {parsed.crs && <Chip size="small" variant="outlined" label={parsed.crs} />}
              <Typography variant="caption">{count} vert{count === 1 ? 'ex' : 'ices'}</Typography>
            </Box>
          )}
          {missingZ > 0 && (
            <TextField
              label={`Elevation for the ${missingZ} vert${missingZ === 1 ? 'ex' : 'ices'} without one (Z, m)`}
              size="small"
              value={fillZ}
              onChange={(evt) => setFillZ(evt.target.value)}
              error={Boolean(fillZ.trim()) && !Number.isFinite(fillZValue)}
              helperText={needsZ ? 'Required — the input has no elevation' : ' '}
              slotProps={{ htmlInput: { inputMode: 'decimal', autoComplete: 'off' } }}
            />
          )}
          <VertexPreview vertices={pastedVertices} />
          <Messages errors={pasteErrors} warnings={pasteWarnings} />
          <Button
            variant="contained"
            startIcon={<AddLocationAltIcon />}
            disabled={!canApplyPaste}
            onClick={applyPaste}
            sx={{ alignSelf: 'flex-start' }}
          >
            {applyLabel}
          </Button>
        </>
      )}
    </Box>
  );
}
