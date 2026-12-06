import React from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';

/**
 * AnnotationTooltip — read-only hover card shown by
 * `OpenSeadragonHoverTooltip` when the user hovers a closed annotation.
 *
 * Displays whatever bodies are attached:
 *  - `tagging` bodies (any number) → small chips.
 *  - `commenting` body → free-text label.
 *  - The annotation's `creator.name` as a footer line.
 *
 * Returns `null` when there is nothing to show, which suppresses the
 * tooltip altogether.
 */
export default function AnnotationTooltip({ annotation }) {
  const tagBodies = annotation.bodies?.filter((b) => b.purpose === 'tagging') || [];
  const commentBody = annotation.bodies?.find((b) => b.purpose === 'commenting');
  const creatorName = annotation.target?.creator?.name || annotation.creator?.name;

  if (tagBodies.length === 0 && !commentBody?.value && !creatorName) return null;

  return (
    <Box
      sx={{
        bgcolor: 'rgba(33, 33, 33, 0.92)',
        color: 'common.white',
        borderRadius: 1,
        px: 1.25,
        py: 0.75,
        maxWidth: 280,
        boxShadow: 3,
        pointerEvents: 'none',
      }}
    >
      {tagBodies.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: commentBody?.value || creatorName ? 0.5 : 0 }}>
          {tagBodies.map((b) => (
            <Chip
              key={b.id || b.value}
              label={b.label || b.value}
              size="small"
              sx={{
                bgcolor: 'primary.main',
                color: 'primary.contrastText',
                height: 20,
                '& .MuiChip-label': { px: 1, fontSize: 12 },
              }}
            />
          ))}
        </Box>
      )}
      {commentBody?.value && (
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.3 }}>
          {commentBody.value}
        </Typography>
      )}
      {creatorName && (
        <Typography variant="caption" sx={{ opacity: 0.7, display: 'block', mt: 0.25 }}>
          — {creatorName}
        </Typography>
      )}
    </Box>
  );
}
