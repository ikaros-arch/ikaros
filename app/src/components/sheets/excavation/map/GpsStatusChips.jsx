/**
 * GpsStatusChips.jsx
 *
 * Tiny, presentational status chips for the singleton GPS stream:
 *   - Connection-state chip + click to connect/disconnect
 *   - Antenna picker (when multiple antennas are streaming)
 *
 * Uses `useGpsStream()` directly so any consumer instance shows the same
 * shared state. Pass `antennaPopoverAnchor` / `setAntennaPopoverAnchor`
 * if the parent wants to render the actual Menu — kept simple here.
 */

import React, { useState } from 'react';
import Chip from '@mui/material/Chip';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';

import { useGpsStream } from 'hooks/useGpsStream';

const STATUS_COLORS = {
  connected:    '#4caf50',
  connecting:   '#ff9800',
  disconnected: '#9e9e9e',
  error:        '#f44336',
};

export default function GpsStatusChips({ compact = false }) {
  const {
    fixes, status,
    selectedAntennaId, setSelectedAntennaId,
    connect, disconnect, configured,
  } = useGpsStream();

  const [anchor, setAnchor] = useState(null);
  const antennaIds = Object.keys(fixes);
  const wsConfigured = configured;

  const handleConnectToggle = () => {
    if (status === 'connected' || status === 'connecting') disconnect();
    else connect();
  };

  return (
    <>
      <Tooltip title={
        !wsConfigured ? 'No GPS source available (set VITE_GPS_WS_URL or use the app)' :
        (status === 'connected' || status === 'connecting')
          ? 'Click to disconnect from GPS'
          : 'Click to connect to GPS'
      }>
        <Chip
          size="small"
          clickable={wsConfigured}
          onClick={wsConfigured ? handleConnectToggle : undefined}
          label={`GPS: ${status}`}
          sx={{
            bgcolor: STATUS_COLORS[status] || '#9e9e9e',
            color: '#fff',
            fontWeight: 'bold',
            fontSize: compact ? '0.65rem' : '0.7rem',
          }}
        />
      </Tooltip>

      {antennaIds.length > 0 && (
        <>
          <Chip
            size="small"
            clickable
            label={`${fixes[selectedAntennaId]?.label ?? selectedAntennaId ?? '—'} ▾`}
            onClick={e => setAnchor(e.currentTarget)}
            sx={{ fontSize: compact ? '0.65rem' : '0.7rem' }}
            title="Select antenna"
          />
          <Menu
            anchorEl={anchor}
            open={Boolean(anchor)}
            onClose={() => setAnchor(null)}
          >
            {antennaIds.map(id => (
              <MenuItem
                key={id}
                selected={id === selectedAntennaId}
                onClick={() => { setSelectedAntennaId(id); setAnchor(null); }}
              >
                {fixes[id]?.label ?? id}
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
    </>
  );
}
