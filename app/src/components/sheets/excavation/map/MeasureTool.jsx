/**
 * MeasureTool.jsx — the controls for the map measuring tool (#107). The state
 * and the map work are in hooks/useMeasureTool; these only show it.
 *
 *   MeasureButton  a ruler toggle for the map's top-right control stack
 *                  (or, with framed={false}, a toolbar)
 *   MeasurePanel   the readout, bottom-left over the map; place it inside the
 *                  map's positioned wrapper (safe beside elements OpenLayers
 *                  moves, such as a popup's)
 */

import React, { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import StraightenIcon from '@mui/icons-material/Straighten';

import { rowsText } from 'helpers/measure';

/** `framed` puts it on a paper tile like the other floating map buttons;
 *  without, it is a bare IconButton for a toolbar. */
export function MeasureButton({ measure, framed = true }) {
  const { active, disabled, toggle } = measure;
  const button = (
    <IconButton
      onClick={toggle}
      disabled={disabled}
      color={active ? 'primary' : 'default'}
      aria-pressed={active}
      title={active ? 'Stop measuring' : 'Measure distance or area'}
    >
      <StraightenIcon />
    </IconButton>
  );
  if (!framed) return button;
  return <Box sx={{ bgcolor: 'background.paper', borderRadius: 1, boxShadow: 1 }}>{button}</Box>;
}

/**
 * The panel always renders its (empty, unpositioned) wrapper div, and shows
 * or hides the Paper inside it. In the maps it sits next to the popup's
 * element, which OpenLayers moves out into its overlay container; were the
 * panel to come and go as a direct child, React would place it "before" that
 * element, no longer there, and crash with a DOMException from insertBefore.
 */
export function MeasurePanel({ measure }) {
  return <div className="measure-panel-slot"><MeasurePanelBody measure={measure} /></div>;
}

function MeasurePanelBody({ measure }) {
  const { active, mode, drawing, rows, setMode, setActive, finish, undo } = measure;
  const [copied, setCopied] = useState(false);
  if (!active) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rowsText(rows));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard refused: nothing to do */ }
  };

  const hint = drawing
    ? (mode === 'area'
      ? 'Click the first or last point, or Done, to close the area. Backspace removes a point.'
      : 'Click the last point again, or Done, to finish. Backspace removes a point.')
    : 'Click on the map to start. Points snap to visible features; snapped points with heights give Δz.';

  return (
    <Paper
      elevation={3}
      data-testid="measure-panel"
      sx={{ position: 'absolute', left: 8, bottom: 8, zIndex: 5, p: 1, width: 260, maxWidth: 'calc(100% - 16px)' }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={mode}
          onChange={(_, v) => { if (v) setMode(v); }}
        >
          <ToggleButton value="distance">Distance</ToggleButton>
          <ToggleButton value="area">Area</ToggleButton>
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        <IconButton size="small" onClick={() => setActive(false)} title="Close the measuring tool">
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      {rows.length > 0 && (
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1 }}>
          {rows.map(r => (
            <React.Fragment key={r.label}>
              <Typography component="dt" variant="caption" color="text.secondary">{r.label}</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {r.value}
              </Typography>
            </React.Fragment>
          ))}
        </Box>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
        {hint}
      </Typography>

      <Box sx={{ display: 'flex', gap: 1, mt: 0.5, justifyContent: 'flex-end' }}>
        {drawing && <Button size="small" onClick={undo}>Undo</Button>}
        {drawing && <Button size="small" variant="contained" onClick={finish}>Done</Button>}
        {!drawing && rows.length > 0 && (
          <Button size="small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
        )}
      </Box>
    </Paper>
  );
}
