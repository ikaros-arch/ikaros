/**
 * DataLayersPanel.jsx
 *
 * Small switch list that drives the shared map-layer visibility store. Used
 * inside the layers popovers of both ContextMap (OL) and CesiumMap (Cesium).
 */

import React from 'react';
import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';

import { LAYER_DEFS, useMapLayerVisibility } from 'hooks/useMapLayerVisibility';

export default function DataLayersPanel({ title = 'DATA LAYERS', layers }) {
  const { visibility, setLayerVisible } = useMapLayerVisibility();
  const defs = layers || LAYER_DEFS;
  return (
    <Box>
      {title && (
        <Typography
          variant="caption"
          sx={{ fontWeight: 'bold', color: 'text.secondary', display: 'block', mb: 0.5 }}
        >
          {title}
        </Typography>
      )}
      {defs.map(({ key, label }) => (
        <FormControlLabel
          key={key}
          sx={{ display: 'flex', m: 0 }}
          label={<Typography variant="caption">{label}</Typography>}
          control={
            <Switch
              size="small"
              checked={visibility[key] !== false}
              onChange={(e) => setLayerVisible(key, e.target.checked)}
            />
          }
        />
      ))}
    </Box>
  );
}
