/**
 * Settings → GPS source. Where the transport is chosen (and remembered for
 * this device), connected, and debugged. The map toolbars only show status
 * and let the user pick an antenna; anything that goes wrong points here.
 */
import React from 'react';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import FormControl from '@mui/material/FormControl';
import Grid from '@mui/material/Grid';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { DataSubEntry } from 'components/layout/Sheets';
import { useStore } from '@/stores/store';
import { useGpsStream } from 'hooks/useGpsStream';
import { normaliseTcpTarget } from '@/gps/tcpSource';
import GpsRawStream from 'components/gps/GpsRawStream';

const STATUS_COLOR = { connected: 'success', connecting: 'warning', disconnected: 'default', error: 'error' };

const SOURCE_HELP = {
  ws: 'The gnss-server WebSocket. Receivers dial in to the server on the field network; this device only needs to reach the server.',
  ble: 'A receiver or bridge speaking NMEA over Bluetooth LE (Nordic UART), e.g. the ArduSimple Smart Antenna. Emlid Reach units do not work this way on iOS — use TCP for those.',
  tcp: 'A receiver in TCP-server mode on the same network. Emlid Reach: in Emlid Flow set Position streaming → TCP (Reach as server, port 9001 by default) and join this device to the receiver’s hotspot or the shared Wi-Fi; the host is the receiver’s IP (or reach.local).',
};

export default function GpsSourceCard() {
  const {
    sources, sourceId, setSourceId, configured,
    status, error, fixes, connect, disconnect,
  } = useGpsStream();
  const busy = status === 'connecting';
  const connected = status === 'connected';
  const antennaIds = Object.keys(fixes);
  const tcpTarget = useStore((state) => state.gpsTcpTarget);
  const setGpsTcpTarget = useStore((state) => state.setGpsTcpTarget);
  const tcpCheck = sourceId === 'tcp' ? normaliseTcpTarget(tcpTarget) : null;
  const canConnect = configured && !(tcpCheck?.error);

  return (
    <DataSubEntry heading="GPS source">
      <Grid size={{ xs: 12 }}>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          Choose how this device receives GNSS positions. The choice is remembered on this
          device; the map toolbars then connect with it and only let you pick an antenna.
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <FormControl size="small" sx={{ minWidth: 220 }}>
            <InputLabel id="gps-source-label">Source</InputLabel>
            <Select
              labelId="gps-source-label"
              label="Source"
              value={sourceId ?? ''}
              onChange={(e) => setSourceId(e.target.value)}
            >
              {sources.map((s) => (
                <MenuItem key={s.id} value={s.id} disabled={s.available === false || s.configured === false}>
                  {s.label}{s.available === false ? ' (not yet)' : s.configured === false ? ' (not configured)' : ''}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Chip
            size="small"
            color={STATUS_COLOR[status] ?? 'default'}
            label={connected && antennaIds.length ? `${status} · ${antennaIds.length} antenna(s)` : status}
          />
          {connected || busy ? (
            <Button size="small" variant="outlined" onClick={disconnect} disabled={busy}>Disconnect</Button>
          ) : (
            <Button size="small" variant="contained" onClick={connect} disabled={!canConnect}>Connect</Button>
          )}
        </Stack>
        {sourceId === 'tcp' && (
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <TextField
              size="small"
              label="Receiver host"
              placeholder="192.168.42.1"
              value={tcpTarget.host ?? ''}
              onChange={(e) => setGpsTcpTarget({ host: e.target.value })}
              disabled={connected || busy}
              sx={{ flex: 1 }}
              slotProps={{ htmlInput: { inputMode: 'url', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } }}
            />
            <TextField
              size="small"
              label="Port"
              type="number"
              value={tcpTarget.port ?? ''}
              onChange={(e) => setGpsTcpTarget({ port: e.target.value })}
              disabled={connected || busy}
              sx={{ width: 110 }}
              slotProps={{ htmlInput: { min: 1, max: 65535 } }}
            />
          </Stack>
        )}
        {tcpCheck?.error && !connected && (
          <Typography variant="caption" color="warning.main" sx={{ display: 'block', mt: 0.5 }}>{tcpCheck.error}</Typography>
        )}
        {SOURCE_HELP[sourceId] && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {SOURCE_HELP[sourceId]}
          </Typography>
        )}
        {!configured && sourceId === 'ws' && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            No GNSS server is configured for this deployment (VITE_GPS_WS_URL).
          </Alert>
        )}
        {error && status === 'error' && (
          <Alert severity="error" sx={{ mt: 1.5 }}>{error.message}</Alert>
        )}
        {connected && antennaIds.length === 0 && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            Connected, but no receiver is reporting a position yet. Open the raw stream below to
            see what is arriving.
          </Alert>
        )}
        <Accordion disableGutters elevation={0} sx={{ mt: 1.5, '&:before': { display: 'none' } }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 0, minHeight: 36 }}>
            <Typography variant="body2">Raw stream &amp; troubleshooting</Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ px: 0, pt: 0 }}>
            <GpsRawStream />
          </AccordionDetails>
        </Accordion>
      </Grid>
    </DataSubEntry>
  );
}
