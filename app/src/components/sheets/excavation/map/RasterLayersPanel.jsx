/**
 * RasterLayersPanel.jsx
 *
 * The rasters of a map as a list of switches, grouped by what they show (this
 * context, the trench, the area), with a date slider that chooses which are
 * on and one opacity slider for all of them (#71). The switch beside a
 * group's name turns the whole group on or off; a group that is on follows
 * the date slider. Sits under
 * DataLayersPanel in a map's layers popover. Draws nothing when the map has
 * no rasters. The state is useMapRasters'.
 */
import React from 'react';
import PropTypes from 'prop-types';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrong';

export default function RasterLayersPanel({ rasters, title = 'RASTERS' }) {
  const { groups, shown, toggle, opacity, setOpacity, error, zoomTo, dates, levels, toggleLevel } = rasters;
  if (!groups.length && !error) return null;
  return (
    <Box sx={{ mt: 1.5, maxWidth: 300 }}>
      <Typography variant="caption" sx={{ fontWeight: 'bold', color: 'text.secondary', display: 'block', mb: 0.5 }}>
        {title}
      </Typography>
      {error && <Alert severity="warning" sx={{ mb: 1, py: 0 }}>{error}</Alert>}
      {dates.steps.length > 1 && (
        <Box sx={{ px: 1 }}>
          <Typography variant="caption" id="map-raster-date">
            As of {dates.steps[dates.index].label}
          </Typography>
          <Slider
            size="small" min={0} max={dates.steps.length - 1} step={1} marks value={dates.index}
            onChange={(_, value) => dates.setIndex(value)}
            aria-labelledby="map-raster-date"
            aria-valuetext={dates.steps[dates.index].label}
          />
        </Box>
      )}
      <Box sx={{ maxHeight: 260, overflowY: 'auto' }}>
        {groups.map((group) => (
          <Box key={group.key || 'none'} sx={{ mb: 0.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 'bold' }}>{group.label}</Typography>
              <Switch
                size="small"
                checked={levels.includes(group.key)}
                onChange={(event) => toggleLevel(group.key, event.target.checked)}
                title={`Show ${group.label} as of the date`}
                slotProps={{ input: { 'aria-label': `Group: ${group.label}` } }}
              />
            </Box>
            {group.rasters.map((raster) => (
              <Box key={raster.uuid} sx={{ display: 'flex', alignItems: 'center' }}>
                <FormControlLabel
                  sx={{ flex: 1, m: 0, minWidth: 0 }}
                  label={(
                    <Typography variant="caption" sx={{ display: 'block', lineHeight: 1.2 }}>
                      {raster.label}
                      {raster.detail && <Box component="span" sx={{ color: 'text.secondary' }}> ({raster.detail})</Box>}
                    </Typography>
                  )}
                  control={(
                    <Switch
                      size="small"
                      checked={shown.has(raster.uuid)}
                      onChange={(event) => toggle(raster.uuid, event.target.checked)}
                    />
                  )}
                />
                <IconButton size="small" title={`Zoom to ${raster.label}`} aria-label={`Zoom to ${raster.label}`} onClick={() => zoomTo(raster.uuid)}>
                  <CenterFocusStrongIcon fontSize="inherit" />
                </IconButton>
              </Box>
            ))}
          </Box>
        ))}
      </Box>
      {shown.size > 0 && (
        <Box sx={{ px: 1 }}>
          <Typography variant="caption" id="map-raster-opacity">Raster opacity</Typography>
          <Slider
            size="small" min={0} max={1} step={0.05} value={opacity}
            onChange={(_, value) => setOpacity(value)}
            aria-labelledby="map-raster-opacity"
          />
        </Box>
      )}
    </Box>
  );
}

RasterLayersPanel.propTypes = {
  rasters: PropTypes.shape({
    groups: PropTypes.array.isRequired,
    shown: PropTypes.instanceOf(Set).isRequired,
    toggle: PropTypes.func.isRequired,
    opacity: PropTypes.number.isRequired,
    setOpacity: PropTypes.func.isRequired,
    error: PropTypes.string,
    zoomTo: PropTypes.func.isRequired,
    levels: PropTypes.arrayOf(PropTypes.string).isRequired,
    toggleLevel: PropTypes.func.isRequired,
    dates: PropTypes.shape({
      steps: PropTypes.array.isRequired,
      index: PropTypes.number.isRequired,
      setIndex: PropTypes.func.isRequired,
    }).isRequired,
  }).isRequired,
  title: PropTypes.string,
};
