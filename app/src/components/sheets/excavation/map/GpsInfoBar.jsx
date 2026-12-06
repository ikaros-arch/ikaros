/**
 * GpsInfoBar.jsx
 *
 * Shared GPS status + capture toolbar used by CesiumMap (3D) and ContextMap
 * (2D OL). Consumes the singleton `useGpsStream()` so connection state,
 * selected antenna, and current fix are shared across views.
 *
 * Props
 *   onCapture(point)  — called when the user clicks "Capture". Receives the
 *                       normalised captured-point record (see makeCapturedPoint).
 *   onNewGeometry()   — optional. If provided, renders a "New geometry" button.
 *   compact           — tighter typography for narrow side panels.
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Popover from '@mui/material/Popover';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutlined';
import SettingsIcon from '@mui/icons-material/Settings';

import { useGpsStream } from 'hooks/useGpsStream';

// Fix-status palette (matches the colours used elsewhere)
const FIX_STATUS_COLORS_HEX = {
  RTK_FIXED: '#4caf50',
  RTK_FLOAT: '#ff9800',
  DGPS:      '#2196f3',
  GPS:       '#ff5722',
  ESTIMATED: '#9c27b0',
};
const FIX_STATUS_LABELS = {
  RTK_FIXED: 'RTK Fix',
  RTK_FLOAT: 'RTK Float',
  DGPS:      'DGPS',
  GPS:       'Autonomous',
  ESTIMATED: 'Est.',
};
const WS_STATUS_COLORS = {
  connected:    '#4caf50',
  connecting:   '#ff9800',
  disconnected: '#9e9e9e',
  error:        '#f44336',
};

/** Normalise a raw GPS fix into a CapturedPoint record. */
export function makeCapturedPoint(currentFix) {
  if (!currentFix) return null;
  const { antennaId, llh, utm, fix: fixInfo, label, receivedAt, accuracy } = currentFix;
  return {
    key:        Date.now(),
    antennaId,
    label:      label || antennaId || 'GPS',
    lat:        llh?.lat,
    lon:        llh?.lon,
    altMsl:     llh?.altMsl,
    utmX:       utm?.x,
    utmY:       utm?.y,
    utmCrs:     utm?.crs ?? '',
    status:     fixInfo?.status ?? null,
    satellites: fixInfo?.satellites ?? null,
    hdop:       fixInfo?.hdop ?? null,
    sigmaE:     utm?.sigmaE ?? null,
    sigmaN:     utm?.sigmaN ?? null,
    accuracySource: accuracy?.source ?? null,
    receivedAt: receivedAt ?? null,
    diffAge:    fixInfo?.diffAge ?? null,
  };
}

export default function GpsInfoBar({
  onCapture,
  onNewGeometry,
  onOpenAntennaPicker,   // optional override (if parent renders its own popover)
  children,              // optional extra controls rendered at the end
}) {
  const {
    fixes, status: wsStatus, error: gpsError,
    selectedAntennaId, setSelectedAntennaId,
    currentFix,
    connect: gpsConnect,
    disconnect: gpsDisconnect,
    sources, sourceId, configured,
  } = useGpsStream();
  const navigate = useNavigate();

  // Built-in antenna picker popover (used when parent doesn't provide one)
  const [antennaAnchor, setAntennaAnchor] = useState(null);
  const handleAntennaClick = (e) => {
    if (onOpenAntennaPicker) onOpenAntennaPicker(e);
    else setAntennaAnchor(e.currentTarget);
  };
  // The source itself is chosen (and debugged) on the Settings page.
  const activeSource = sources.find(s => s.id === sourceId);
  const goToSettings = () => navigate('/settings#settings-gps');

  const wsConfigured  = configured;
  const wsChipColor   = WS_STATUS_COLORS[wsStatus] || '#9e9e9e';
  const antennaCount  = Object.keys(fixes).length;

  // Derived freshness / status
  const fixStatus     = currentFix?.fix?.status;
  const fixColorHex   = FIX_STATUS_COLORS_HEX[fixStatus] || '#9e9e9e';
  const fixAgeMs      = currentFix?.receivedAt
    ? Date.now() - new Date(currentFix.receivedAt).getTime()
    : currentFix?.conn?.lastByteAt
      ? Date.now() - new Date(currentFix.conn.lastByteAt).getTime()
      : null;
  const isFixStale    = fixAgeMs !== null && fixAgeMs > 10000;
  const fixAgeSec     = fixAgeMs !== null ? (fixAgeMs / 1000).toFixed(1) : null;
  const currentDiffAge = currentFix?.fix?.diffAge;
  const isDiffAgeStale = currentDiffAge != null && currentDiffAge > 30;

  const handleCapture = () => {
    if (!currentFix || isFixStale) return;
    const point = makeCapturedPoint(currentFix);
    if (point) onCapture?.(point);
  };

  const handleToggleConnect = () => {
    if (!wsConfigured) return;
    if (wsStatus === 'connected' || wsStatus === 'connecting') gpsDisconnect();
    else gpsConnect();
  };

  return (
    <Box sx={{
      display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5,
      flexShrink: 0, flexWrap: 'wrap',
      bgcolor: 'background.paper',
      borderBottom: '1px solid', borderColor: 'divider',
    }}>
      <Tooltip title={
        !wsConfigured ? 'No GPS source configured — choose one in Settings' :
        (wsStatus === 'connected' || wsStatus === 'connecting')
          ? `Click to disconnect from ${activeSource?.label ?? 'GPS'}`
          : `Click to connect to ${activeSource?.label ?? 'GPS'}`
      }>
        <Chip
          size="small"
          clickable
          onClick={wsConfigured ? handleToggleConnect : goToSettings}
          label={`GPS: ${wsStatus}`}
          sx={{ bgcolor: wsChipColor, color: '#fff', fontWeight: 'bold', fontSize: '0.7rem' }}
        />
      </Tooltip>
      {gpsError && wsStatus === 'error' && (
        <Tooltip title={`${gpsError.message} — open Settings to troubleshoot`}>
          <Chip
            size="small"
            clickable
            onClick={goToSettings}
            icon={<SettingsIcon sx={{ fontSize: 14, color: '#fff !important' }} />}
            label="GPS error"
            sx={{ bgcolor: '#f44336', color: '#fff', fontSize: '0.7rem' }}
          />
        </Tooltip>
      )}
      {antennaCount > 0 && (
        <Chip
          size="small"
          clickable
          label={`${fixes[selectedAntennaId]?.label ?? selectedAntennaId ?? '—'} ▾`}
          onClick={handleAntennaClick}
          sx={{ fontSize: '0.7rem' }}
          title="Select antenna"
        />
      )}
      {/* Connected to the GPS websocket but nothing reporting yet. Give the
          user an explicit hint instead of just sitting silently with a
          green "connected" chip. */}
      {wsConfigured && wsStatus === 'connected' && antennaCount === 0 && (
        <Tooltip title="GPS is connected but no receiver is reporting a fix yet. Check that it is powered on and has sky view — or open Settings to see the raw stream.">
          <Chip
            size="small"
            clickable
            onClick={goToSettings}
            label="No antennas detected"
            sx={{ bgcolor: '#f57c00', color: '#fff', fontSize: '0.7rem' }}
          />
        </Tooltip>
      )}
      {/* Built-in antenna picker (suppressed if parent provided its own) */}
      {!onOpenAntennaPicker && (
        <Popover
          open={Boolean(antennaAnchor)}
          anchorEl={antennaAnchor}
          onClose={() => setAntennaAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        >
          <List dense sx={{ minWidth: 260, py: 0.5 }}>
            <ListItem sx={{ py: 0.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 'bold', color: 'text.secondary' }}>
                SELECT ANTENNA
              </Typography>
            </ListItem>
            <Divider />
            {Object.values(fixes).map(f => {
              const ageMs = f.receivedAt
                ? Date.now() - new Date(f.receivedAt).getTime()
                : f.conn?.lastByteAt
                  ? Date.now() - new Date(f.conn.lastByteAt).getTime()
                  : null;
              const stale = ageMs !== null && ageMs > 10000;
              const ageSec = ageMs !== null ? (ageMs / 1000).toFixed(1) : null;
              const isSelected = f.antennaId === selectedAntennaId;
              const sColor = FIX_STATUS_COLORS_HEX[f.fix?.status] || '#9e9e9e';
              return (
                <ListItemButton
                  key={f.antennaId}
                  selected={isSelected}
                  onClick={() => {
                    setSelectedAntennaId(f.antennaId);
                    setAntennaAnchor(null);
                  }}
                >
                  <ListItemText
                    primary={f.label ?? f.antennaId}
                    secondary={`${f.fix?.status ?? '?'} · ${f.fix?.satellites ?? '?'} sats · ${ageSec ?? '?'}s${stale ? ' · STALE' : ''}`}
                    slotProps={{
                      primary: { variant: 'body2' },
                      secondary: { variant: 'caption' }
                    }} />
                  <Chip
                    size="small"
                    label={f.fix?.status ?? '?'}
                    sx={{ bgcolor: stale ? '#9e9e9e' : sColor, color: '#fff', fontSize: '0.65rem', ml: 1 }}
                  />
                </ListItemButton>
              );
            })}
          </List>
        </Popover>
      )}
      {!wsConfigured && (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          No GPS source configured — choose one in{' '}
          <Typography component="span" variant="caption" sx={{ color: 'primary.main', cursor: 'pointer', textDecoration: 'underline' }} onClick={goToSettings}>
            Settings
          </Typography>
        </Typography>
      )}
      {currentFix && (
        <>
          <Chip
            size="small"
            label={`${FIX_STATUS_LABELS[fixStatus] || fixStatus || '—'} · ${currentFix.fix?.satellites ?? '?'} sats`}
            sx={{ bgcolor: isFixStale ? '#9e9e9e' : fixColorHex, color: '#fff', fontSize: '0.7rem' }}
          />
          <Typography
            variant="caption"
            sx={{
              fontFamily: 'monospace',
              color: isFixStale ? '#f44336' : 'text.secondary',
              fontWeight: isFixStale ? 'bold' : 'normal',
            }}
          >
            {isFixStale ? `STALE ${fixAgeSec}s` : `${fixAgeSec}s`}
          </Typography>
          {currentFix.accuracy?.source && (
            <Chip
              size="small"
              label={currentFix.accuracy.source === 'GST' ? 'GST ✓' : 'EST'}
              title={currentFix.accuracy.source === 'GST'
                ? 'Accuracy from GST sentence (measured)'
                : 'Accuracy estimated from HDOP — less reliable'}
              sx={{
                bgcolor: currentFix.accuracy.source === 'GST' ? '#1976d2' : '#f57c00',
                color: '#fff', fontSize: '0.65rem',
              }}
            />
          )}
          {isDiffAgeStale && (
            <Typography
              variant="caption"
              sx={{ color: '#f57c00', fontWeight: 'bold' }}
              title={`RTCM corrections are ${currentDiffAge}s old`}
            >
              RTCM {currentDiffAge}s
            </Typography>
          )}
          <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
            {currentFix.llh?.lat.toFixed(6)},{' '}
            {currentFix.llh?.lon.toFixed(6)},{' '}
            Z={currentFix.llh?.altMsl?.toFixed(2)}m
          </Typography>
          {currentFix.utm?.sigmaE != null && (
            <Typography variant="caption" sx={{ fontFamily: 'monospace', color: 'text.secondary' }}>
              σE±{currentFix.utm.sigmaE.toFixed(3)}m σN±{currentFix.utm.sigmaN?.toFixed(3)}m
            </Typography>
          )}

          <Box sx={{ flexGrow: 1 }} />

          {onCapture && (
            <Button
              size="small"
              variant="contained"
              color="primary"
              startIcon={<MyLocationIcon />}
              onClick={handleCapture}
              disabled={isFixStale}
              title={isFixStale
                ? `Fix is ${fixAgeSec}s old — wait for a fresh position`
                : 'Capture current GPS position'}
            >
              Capture
            </Button>
          )}
          {onNewGeometry && (
            <Button
              size="small"
              variant="outlined"
              color="primary"
              startIcon={<AddCircleOutlineIcon />}
              onClick={onNewGeometry}
              title="Draw a new geometry for this context"
            >
              New geometry
            </Button>
          )}
        </>
      )}
      {/* Slot for additional controls (e.g. a layers button) */}
      {children && (
        <Box sx={{ ml: currentFix ? 0 : 'auto', display: 'flex', gap: 0.5 }}>
          {children}
        </Box>
      )}
    </Box>
  );
}
