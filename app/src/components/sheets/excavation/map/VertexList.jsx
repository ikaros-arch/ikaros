/**
 * VertexList.jsx — #111
 *
 * The vertices of the geometry being edited in GeoEditMode, as an editable
 * table: E / N / Z per vertex, move up / down, delete. Vertices without an
 * elevation (typically ones tapped on the map) are flagged, and can be
 * given one each or all at once.
 *
 * Pure list logic lives in helpers/vertexEdit.js; this component only turns
 * typed text into numbers (helpers/coordinateEntry.js `parseNumber`) and
 * hands the new list back through `onChange`. `onFocusVertex(i)` lets the
 * editor show that vertex on the map. `onFillFromDem()`, when given, adds a
 * button that fills the missing heights from the DEM switched on (#111).
 */

import React, { useEffect, useState } from 'react';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';

import { fillMissingZ, parseNumber } from 'helpers/coordinateEntry';
import { sourceLabel } from 'helpers/geometrySource';
import {
  editVertexAt, missingZIndexes, moveVertex, removeVertexAt,
} from 'helpers/vertexEdit';
import { useStore } from '@/stores/store';

const show = (n) => (Number.isFinite(n) ? n.toFixed(3) : '');

/**
 * One coordinate cell. Keeps its own draft while focused and commits on blur
 * or Enter; text that isn't a number reverts and is flagged.
 */
function CoordCell({ value, label, required, onCommit, onFocus }) {
  const [draft, setDraft] = useState(show(value));
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);

  useEffect(() => { if (!focused) setDraft(show(value)); }, [value, focused]);

  const commit = () => {
    setFocused(false);
    if (draft.trim() === show(value)) { setBad(false); return; }
    const n = parseNumber(draft);
    if (!Number.isFinite(n)) {
      // The draft reverts by itself: the effect above resets it on blur.
      setBad(Boolean(draft.trim()));
      return;
    }
    setBad(false);
    onCommit(n);
  };

  const missing = required && !Number.isFinite(value);
  return (
    <TextField
      size="small"
      variant="standard"
      value={draft}
      placeholder={missing ? 'required' : ''}
      error={bad || missing}
      onFocus={() => { setFocused(true); onFocus?.(); }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
      slotProps={{
        htmlInput: {
          inputMode: 'decimal',
          autoComplete: 'off',
          'aria-label': label,
          style: { fontFamily: 'monospace', fontSize: '0.8rem', textAlign: 'right' },
        },
      }}
      sx={{ width: '100%' }}
    />
  );
}

export default function VertexList({ vertices, onChange, onFocusVertex, onFillFromDem, fillingFromDem = false }) {
  const terms = useStore(state => state.terms);
  const [fillZ, setFillZ] = useState('');

  const missing = missingZIndexes(vertices);
  const fillValue = parseNumber(fillZ);

  const applyFill = () => {
    if (!Number.isFinite(fillValue)) return;
    // A height given to drawn vertices keeps them drawn (vertexEdit rule);
    // fillMissingZ leaves each vertex's src as it is.
    onChange(fillMissingZ(vertices, fillValue));
    setFillZ('');
  };

  if (!vertices.length) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
        No vertices yet.
      </Typography>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1 }}>
      {missing.length > 0 && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="body2" color="warning.main" sx={{ flexShrink: 0 }}>
            {missing.length} vert{missing.length === 1 ? 'ex has' : 'ices have'} no elevation
          </Typography>
          <TextField
            size="small"
            label="Elevation for all of them (Z, m)"
            value={fillZ}
            onChange={(e) => setFillZ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') applyFill(); }}
            error={Boolean(fillZ.trim()) && !Number.isFinite(fillValue)}
            slotProps={{ htmlInput: { inputMode: 'decimal', autoComplete: 'off' } }}
            sx={{ width: 220 }}
          />
          <Button size="small" variant="outlined" disabled={!Number.isFinite(fillValue)} onClick={applyFill}>
            Set
          </Button>
          {onFillFromDem && (
            <Button size="small" variant="outlined" disabled={fillingFromDem} onClick={onFillFromDem}>
              {fillingFromDem ? 'Reading DEM…' : 'Fill from DEM'}
            </Button>
          )}
        </Box>
      )}

      <Box
        component="table"
        sx={{
          width: '100%', borderCollapse: 'collapse',
          '& th': { fontSize: '0.7rem', color: 'text.secondary', fontWeight: 'normal', textAlign: 'right', px: 0.5 },
          '& td': { px: 0.5, py: 0.25, verticalAlign: 'middle' },
        }}
      >
        <thead>
          <tr>
            <th>#</th><th style={{ textAlign: 'left' }}>Source</th>
            <th>E</th><th>N</th><th>Z</th><th />
          </tr>
        </thead>
        <tbody>
          {vertices.map((v, i) => (
            <tr key={i}>
              <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{i + 1}</td>
              <td>
                <Chip
                  size="small"
                  variant="outlined"
                  label={sourceLabel(terms, v.src) ?? 'not recorded'}
                  sx={{ fontSize: '0.65rem', height: 20 }}
                />
              </td>
              {['x', 'y', 'z'].map(field => (
                <td key={field} style={{ width: field === 'z' ? '18%' : '24%' }}>
                  <CoordCell
                    value={v[field]}
                    label={`Vertex ${i + 1} ${{ x: 'easting', y: 'northing', z: 'elevation' }[field]}`}
                    required={field === 'z'}
                    onFocus={() => onFocusVertex?.(i)}
                    onCommit={(n) => onChange(editVertexAt(vertices, i, field, n))}
                  />
                </td>
              ))}
              <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                <Tooltip title="Move up">
                  <span>
                    <IconButton size="small" disabled={i === 0} aria-label={`Move vertex ${i + 1} up`}
                      onClick={() => onChange(moveVertex(vertices, i, -1))}>
                      <ArrowUpwardIcon fontSize="inherit" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Move down">
                  <span>
                    <IconButton size="small" disabled={i === vertices.length - 1} aria-label={`Move vertex ${i + 1} down`}
                      onClick={() => onChange(moveVertex(vertices, i, 1))}>
                      <ArrowDownwardIcon fontSize="inherit" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Delete vertex">
                  <IconButton size="small" aria-label={`Delete vertex ${i + 1}`} onClick={() => onChange(removeVertexAt(vertices, i))}>
                    <DeleteOutlineIcon fontSize="inherit" />
                  </IconButton>
                </Tooltip>
              </td>
            </tr>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}
