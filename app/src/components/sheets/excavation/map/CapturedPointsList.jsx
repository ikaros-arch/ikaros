/**
 * CapturedPointsList.jsx
 *
 * Renders the list of captured GPS points in a large, OCR-friendly format
 * (iDig's text recognition reads these straight off the screen). Each point
 * card prints:
 *
 *     Coordinates
 *     Easting    375804.681 m
 *     Northing   4083235.784 m
 *     Elevation     7.743 m
 *
 *     Coordinate system
 *     WGS 84 / UTM zone 35N + EGM2008 height
 *
 * Plus a small footer with timestamp, fix-status, satellite count and σ.
 */

import React from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';

/**
 * Resolve "EPSG:32635" → "WGS 84 / UTM zone 35N + EGM2008 height".
 * Falls back to the raw EPSG code for unknown systems.
 */
function describeCrs(utmCrs) {
  if (!utmCrs) return 'WGS 84 / UTM (CRS unknown) + EGM2008 height';
  // Match EPSG:326NN  (WGS 84 / UTM zone NN N)
  // or    EPSG:327NN  (WGS 84 / UTM zone NN S)
  const m = /^EPSG:(326|327)(\d{2})$/i.exec(utmCrs);
  if (m) {
    const hemi = m[1] === '326' ? 'N' : 'S';
    return `WGS 84 / UTM zone ${parseInt(m[2], 10)}${hemi} + EGM2008 height`;
  }
  return `${utmCrs} + EGM2008 height`;
}

function fmt(n, dp = 3) {
  if (n == null || Number.isNaN(n)) return '—';
  return Number(n).toFixed(dp);
}

function CoordinateRow({ label, value, unit = 'm' }) {
  return (
    <Box sx={{
      display: 'grid',
      gridTemplateColumns: '8em 1fr',
      alignItems: 'baseline',
      columnGap: 2,
    }}>
      <Typography sx={{ fontSize: '1.1rem', color: 'text.secondary' }}>{label}</Typography>
      <Typography sx={{
        fontFamily: 'monospace',
        fontSize: '1.4rem',
        fontWeight: 600,
        letterSpacing: 0.5,
      }}>
        {value} <Typography component="span" sx={{ fontSize: '1rem', color: 'text.secondary', ml: 0.5 }}>{unit}</Typography>
      </Typography>
    </Box>
  );
}

function PointCard({ pt, onDelete }) {
  const crsLabel = describeCrs(pt.utmCrs);
  const captureTime = pt.receivedAt
    ? new Date(pt.receivedAt).toLocaleTimeString()
    : new Date(pt.key).toLocaleTimeString();

  const sigmaText = (pt.sigmaE != null || pt.sigmaN != null)
    ? `σE±${fmt(pt.sigmaE, 3)}m σN±${fmt(pt.sigmaN, 3)}m`
    : null;

  const copyText = [
    'Coordinates',
    `Easting    ${fmt(pt.utmX, 3)} m`,
    `Northing   ${fmt(pt.utmY, 3)} m`,
    `Elevation  ${fmt(pt.altMsl, 3)} m`,
    '',
    'Coordinate system',
    crsLabel,
  ].join('\n');

  const handleCopy = () => {
    navigator.clipboard?.writeText(copyText);
  };

  return (
    <Box sx={{
      p: 2,
      borderBottom: '1px solid',
      borderColor: 'divider',
      bgcolor: 'background.paper',
    }}>
      {/* Header: label + capture time + actions */}
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 1.5 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 'bold', flexGrow: 1 }}>
          {pt.label} <Typography component="span" variant="caption" sx={{ color: 'text.secondary', ml: 1 }}>{captureTime}</Typography>
        </Typography>
        <Tooltip title="Copy to clipboard">
          <IconButton size="small" onClick={handleCopy}>
            <ContentCopyIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {onDelete && (
          <Tooltip title="Remove this point">
            <IconButton size="small" onClick={() => onDelete(pt.key)}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {/* Coordinates block */}
      <Typography sx={{ fontSize: '0.95rem', color: 'text.secondary', mb: 0.5 }}>
        Coordinates
      </Typography>
      <Stack spacing={0.5} sx={{ pl: 0.5, mb: 1.5 }}>
        <CoordinateRow label="Easting"   value={fmt(pt.utmX, 3)} />
        <CoordinateRow label="Northing"  value={fmt(pt.utmY, 3)} />
        <CoordinateRow label="Elevation" value={fmt(pt.altMsl, 3)} />
      </Stack>

      {/* CRS block */}
      <Typography sx={{ fontSize: '0.95rem', color: 'text.secondary', mb: 0.5 }}>
        Coordinate system
      </Typography>
      <Typography sx={{ pl: 0.5, fontSize: '1.05rem', fontWeight: 500 }}>
        {crsLabel}
      </Typography>

      {/* Quality footer */}
      <Box sx={{ mt: 1.5, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
        <Typography variant="caption" sx={{ color: 'text.secondary', fontFamily: 'monospace' }}>
          {pt.status ?? '—'} · {pt.satellites ?? '—'} sats · HDOP {fmt(pt.hdop, 1)}
          {pt.accuracySource ? ` · ${pt.accuracySource}` : ''}
          {pt.diffAge != null ? ` · RTCM ${pt.diffAge}s` : ''}
        </Typography>
        {sigmaText && (
          <Typography variant="caption" sx={{ color: 'text.secondary', fontFamily: 'monospace' }}>
            {sigmaText}
          </Typography>
        )}
      </Box>
    </Box>
  );
}

export default function CapturedPointsList({
  points,
  onClear,
  onDeleteOne,
  maxHeight = 360,
}) {
  if (!points || points.length === 0) return null;

  return (
    <Box sx={{
      maxHeight,
      overflowY: 'auto',
      borderTop: '1px solid',
      borderColor: 'divider',
      flexShrink: 0,
    }}>
      <Box sx={{
        display: 'flex', alignItems: 'center',
        px: 2, py: 1,
        position: 'sticky', top: 0,
        bgcolor: 'background.paper',
        borderBottom: '1px solid', borderColor: 'divider',
        zIndex: 1,
      }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 'bold', flexGrow: 1 }}>
          Captured points ({points.length})
        </Typography>
        {onClear && (
          <Tooltip title="Clear all captured points">
            <IconButton size="small" onClick={onClear}>
              <ClearAllIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Box>
      {points.map(pt => (
        <PointCard key={pt.key} pt={pt} onDelete={onDeleteOne} />
      ))}
    </Box>
  );
}
