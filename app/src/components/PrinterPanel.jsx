/**
 * Printer status and per-device settings for in-process label printing.
 *
 * Wraps the Print button (`children`) so button, status and connection control
 * read as one row. Native app only — in a browser it renders just the button,
 * since those paths hand the label to the companion, which has its own
 * settings. The fields map 1:1 onto the store's `printerSettings` and are
 * resolved by helpers/printerSettings.js at print time; when a printer is
 * connected they edit that model's overrides, otherwise the generic ones.
 */
import React from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Collapse from '@mui/material/Collapse';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import BluetoothIcon from '@mui/icons-material/Bluetooth';
import BluetoothDisabledIcon from '@mui/icons-material/BluetoothDisabled';
import SettingsIcon from '@mui/icons-material/Settings';
import { useStore } from '@/stores/store';
import { usePrinter } from 'hooks/usePrinter';
import { LABEL_DEFAULTS } from 'helpers/label';
import { PRINTER_DEFAULTS, resolvePrintSettings } from 'helpers/printerSettings';

/** Tasks known to work on the B31/M2_H (2026-07-05); B21_V1 and D11_V1 do not. */
const PRINT_TASKS = ['B1', 'D110M_V4', 'B21_V1', 'D11_V1'];

const STATUS_COLOUR = {
  disconnected: 'default',
  connecting: 'warning',
  connected: 'success',
  printing: 'info',
};

const PrinterPanel = ({ children }) => {
  const [open, setOpen] = React.useState(false);
  const { native, status, model, detectedTask, error, connect, disconnect } = usePrinter();
  const printerSettings = useStore((state) => state.printerSettings);
  const setPrinterSetting = useStore((state) => state.setPrinterSetting);

  if (!native) return children ?? null;

  const busy = status === 'connecting' || status === 'printing';
  const effective = resolvePrintSettings(printerSettings, { model, detectedTask });
  // Edit the connected model's overrides when we know it, else the generic ones.
  const scope = model ?? null;
  const current = (key) => (scope ? printerSettings?.byModel?.[scope]?.[key] : printerSettings?.[key]) ?? '';
  const update = (key) => (event) => setPrinterSetting(key, event.target.value, scope);

  const label = status === 'connected' || status === 'printing'
    ? `${model ?? 'Printer'} · ${status}`
    : status === 'connecting' ? 'connecting…' : 'no printer';

  return (
    // Same max width as the LabelPreview above, so the row centres under the
    // label rather than under the (wider) grid cell.
    <Box
      sx={{
        width: '100%',
        maxWidth: LABEL_DEFAULTS.widthPx,
        mt: 1.5,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <Stack direction="row" spacing={1} justifyContent="center" useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        {children}
        <Chip
          size="small"
          variant={status === 'disconnected' ? 'outlined' : 'filled'}
          color={STATUS_COLOUR[status] ?? 'default'}
          icon={status === 'disconnected' ? <BluetoothDisabledIcon /> : <BluetoothIcon />}
          label={label}
          // The chip doubles as the connect/disconnect control.
          onClick={busy ? undefined : () => (status === 'disconnected' ? connect() : disconnect()).catch(() => {})}
          disabled={busy}
        />
        <IconButton size="small" aria-label="Printer settings" onClick={() => setOpen((o) => !o)}>
          <SettingsIcon fontSize="small" />
        </IconButton>
      </Stack>
      {status === 'disconnected' && !error && (
        <Typography variant="caption" color="text.secondary" textAlign="center" sx={{ mt: 0.5 }}>
          Print connects to a printer if none is connected; tap the chip to connect first.
        </Typography>
      )}
      {error && (
        <Typography variant="caption" color="error" textAlign="center" sx={{ mt: 0.5 }}>
          {error.message}
        </Typography>
      )}
      <Collapse in={open} sx={{ width: '100%' }}>
        <Stack spacing={1} sx={{ mt: 1, maxWidth: 360, mx: 'auto' }}>
          <Typography variant="caption" color="text.secondary">
            {scope ? `Settings for ${scope}` : 'Settings for any printer'} — blank means
            {' '}use the printer's own value or the default.
          </Typography>
          <TextField
            select
            size="small"
            label="Print task"
            value={current('printTask')}
            onChange={update('printTask')}
            helperText={`In use: ${effective.printTask}${detectedTask ? ` (printer reports ${detectedTask})` : ' (printer reports none)'}`}
          >
            <MenuItem value="">Auto</MenuItem>
            {PRINT_TASKS.map((t) => (
              <MenuItem key={t} value={t}>{t}</MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              type="number"
              label="Label width (mm)"
              value={current('labelWidthMm')}
              onChange={update('labelWidthMm')}
              placeholder={String(PRINTER_DEFAULTS.labelWidthMm)}
              inputProps={{ min: 1, step: 1 }}
            />
            <TextField
              size="small"
              type="number"
              label="Label height (mm)"
              value={current('labelHeightMm')}
              onChange={update('labelHeightMm')}
              placeholder={String(PRINTER_DEFAULTS.labelHeightMm)}
              inputProps={{ min: 1, step: 1 }}
            />
          </Stack>
          <TextField
            size="small"
            type="number"
            label="Density"
            value={current('density')}
            onChange={update('density')}
            placeholder="printer default"
            inputProps={{ min: 1, max: 5, step: 1 }}
            helperText="1–5. Little visible effect on the B31/M2_H."
          />
        </Stack>
      </Collapse>
    </Box>
  );
};

export default PrinterPanel;
