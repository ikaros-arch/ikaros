/**
 * The GPS transport, as it actually arrives: the source's diagnostics (BLE
 * services found, which channels were subscribed) and the raw bytes, tagged
 * per channel. Lives on the Settings page — it is for working out *why* a
 * receiver isn't producing fixes, not for use while recording.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import FormControlLabel from '@mui/material/FormControlLabel';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useGpsStream } from 'hooks/useGpsStream';
import { toHex } from '@/gps/sniff';
import { channelKinds, channelTotals, formatRawExport, visibleLineEnds } from '@/gps/rawView';

export default function GpsRawStream() {
  const { raw, log, clearRaw, status, sourceId, fixes } = useGpsStream();
  const [follow, setFollow] = useState(true);
  const [hex, setHex] = useState(false);
  const [channel, setChannel] = useState(null); // null = all
  const endRef = useRef(null);

  const totals = useMemo(() => channelTotals(raw), [raw]);
  const kinds = useMemo(() => channelKinds(raw), [raw]);
  const shown = channel ? raw.filter((e) => e.channel === channel) : raw;
  const shownKind = channel ? kinds[channel] : (Object.keys(kinds).length === 1 ? Object.values(kinds)[0] : null);

  useEffect(() => {
    if (follow) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [shown.length, follow]);

  const copy = () => {
    navigator.clipboard?.writeText(formatRawExport({ sourceId, status, fixes, log, raw: shown, hex, toHex })).catch(() => {});
  };

  return (
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ px: 1, py: 0.5, bgcolor: 'action.hover', alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto' }}>
          {sourceId ?? '—'} · {status} · {Object.keys(fixes).length} antenna(s) · {raw.length} chunks
        </Typography>
        <FormControlLabel
          control={<Switch size="small" checked={follow} onChange={(e) => setFollow(e.target.checked)} />}
          label={<Typography variant="caption">Follow</Typography>}
          sx={{ mr: 0 }}
        />
        <FormControlLabel
          control={<Switch size="small" checked={hex} onChange={(e) => setHex(e.target.checked)} />}
          label={<Typography variant="caption">Hex</Typography>}
          sx={{ mr: 0 }}
        />
        <Button size="small" onClick={clearRaw}>Clear</Button>
        <Button size="small" onClick={copy}>Copy</Button>
      </Stack>
      {log.length > 0 && (
        <Box component="pre" sx={{ m: 0, px: 1.5, py: 1, fontSize: '0.7rem', whiteSpace: 'pre-wrap', borderBottom: '1px solid', borderColor: 'divider' }}>
          {log.join('\n')}
        </Box>
      )}
      {Object.keys(totals).length > 1 && (
        <Stack direction="row" spacing={0.5} sx={{ px: 1.5, py: 1, flexWrap: 'wrap' }} useFlexGap>
          <Chip size="small" label="all" variant={channel ? 'outlined' : 'filled'} onClick={() => setChannel(null)} />
          {Object.entries(totals).map(([key, bytes]) => (
            <Chip
              key={key}
              size="small"
              color={kinds[key]?.kind === 'nmea' ? 'success' : 'default'}
              label={`${key} · ${kinds[key]?.kind ?? '?'} · ${bytes} B`}
              variant={channel === key ? 'filled' : 'outlined'}
              onClick={() => setChannel(key)}
            />
          ))}
        </Stack>
      )}
      {shownKind && shownKind.kind !== 'nmea' && shownKind.kind !== 'empty' && (
        <Typography variant="caption" sx={{ display: 'block', px: 1.5, pb: 1, color: 'warning.main' }}>
          This channel looks like <b>{shownKind.kind}</b> ({Math.round(shownKind.printable * 100)}% printable).
          {shownKind.hint ? ` ${shownKind.hint}` : ''}
        </Typography>
      )}
      <Box
        component="pre"
        sx={{ m: 0, px: 1.5, py: 1, minHeight: 160, maxHeight: 320, overflow: 'auto', fontSize: '0.7rem', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}
      >
        {shown.length === 0
          ? (status === 'connected'
            ? 'Connected, but nothing has arrived yet. If this stays empty the receiver is not sending on any notifying characteristic — check that NMEA output over Bluetooth is enabled on the device.'
            : 'Connect to a source to see its stream.')
          : shown.map((e, i) => (
            <React.Fragment key={i}>
              <span style={{ opacity: 0.5 }}>{e.at} </span>
              {e.channel && <span style={{ opacity: 0.7 }}>[{e.channel}] </span>}
              {hex ? toHex(e.text) : visibleLineEnds(e.text)}
              {(hex || !e.text.endsWith('\n')) && '\n'}
            </React.Fragment>
          ))}
        <div ref={endRef} />
      </Box>
    </Box>
  );
}
