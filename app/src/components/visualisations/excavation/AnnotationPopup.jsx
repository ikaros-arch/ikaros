import React, { useState, useEffect, useMemo } from 'react';
import { useAnnotator } from '@annotorious/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Autocomplete from '@mui/material/Autocomplete';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Delete from '@mui/icons-material/Delete';

/**
 * AnnotationPopup — popover body for `OpenSeadragonAnnotationPopup`.
 *
 * Editing model
 * -------------
 * Annotorious annotations carry an array of W3C `bodies`. We use two:
 *
 *  - `purpose: 'commenting'` → free-text label / comment (max one).
 *  - `purpose: 'tagging'`    → controlled-vocabulary tag. Multiple
 *                              tagging bodies are allowed; one per
 *                              selected term.
 *
 * Edits are buffered in local state and only committed when the user
 * clicks Save; this prevents the popup from closing/repositioning on
 * every keystroke or tag selection (Annotorious re-renders the popup
 * whenever the underlying annotation changes). On Save we diff the
 * buffered values against the current bodies and emit the minimum set of
 * create/update/delete calls, then clear the selection to dismiss the
 * popup. The parent `<AnnotationImage>` debounces the resulting body
 * change events into a single PATCH ~600 ms later.
 *
 * Props
 * -----
 * annotation, onCreateBody, onUpdateBody, onDeleteBody — supplied by
 *   `OpenSeadragonAnnotationPopup` (see `PopupProps` in @annotorious/react).
 * tagOptions : optional `{ value, label }[]`. When omitted/empty the tag
 *   dropdown is hidden, leaving just the free-text field.
 */
export default function AnnotationPopup({
  annotation,
  onCreateBody,
  onUpdateBody,
  onDeleteBody,
  tagOptions = null,
}) {
  const anno = useAnnotator();

  const commentBody = annotation.bodies?.find((b) => b.purpose === 'commenting');
  const tagBodies = annotation.bodies?.filter((b) => b.purpose === 'tagging') || [];

  const initialTagSelection = useMemo(() => {
    if (!tagOptions) return [];
    const values = new Set(tagBodies.map((b) => b.value));
    return tagOptions.filter((o) => values.has(o.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagOptions, annotation.id]);

  const [value, setValue] = useState(commentBody?.value || '');
  const [tagSelection, setTagSelection] = useState(initialTagSelection);

  // If Annotorious swaps the popup to a different annotation while it is
  // mounted, reset the local buffer to that annotation's bodies.
  useEffect(() => {
    setValue(commentBody?.value || '');
    setTagSelection(initialTagSelection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotation.id]);

  const handleSave = () => {
    // --- Comment body ---
    const trimmed = value.trim();
    if (commentBody) {
      if (trimmed === '') {
        onDeleteBody(commentBody.id);
      } else if (trimmed !== commentBody.value) {
        onUpdateBody(commentBody, { ...commentBody, value: trimmed });
      }
    } else if (trimmed !== '') {
      onCreateBody({ purpose: 'commenting', value: trimmed });
    }

    // --- Tag bodies (diff add/remove) ---
    const nextValues = new Set(tagSelection.map((o) => o.value));
    const currentValues = new Set(tagBodies.map((b) => b.value));
    tagBodies.forEach((b) => {
      if (!nextValues.has(b.value)) onDeleteBody(b.id);
    });
    tagSelection.forEach((o) => {
      if (!currentValues.has(o.value)) {
        onCreateBody({ purpose: 'tagging', value: o.value, label: o.label });
      }
    });

    // Dismiss the popup.
    if (anno) anno.cancelSelected();
  };

  const handleCancel = () => {
    if (anno) anno.cancelSelected();
  };

  const handleDelete = () => {
    if (!anno) return;
    anno.removeAnnotation(annotation.id);
  };

  return (
    <Box
      sx={{
        bgcolor: 'background.paper',
        boxShadow: 3,
        borderRadius: 1,
        p: 1,
        minWidth: 260,
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
      }}
      // Stop OSD from interpreting clicks/drag inside the popup as canvas gestures.
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
        <TextField
          autoFocus
          size="small"
          multiline
          minRows={1}
          maxRows={4}
          fullWidth
          placeholder="Label or comment…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              handleSave();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              handleCancel();
            }
          }}
        />
        <Tooltip title="Delete annotation">
          <IconButton size="small" onClick={handleDelete} aria-label="Delete annotation">
            <Delete fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
      {tagOptions && tagOptions.length > 0 && (
        <Autocomplete
          multiple
          size="small"
          // Render the dropdown inline rather than via React portal into
          // document.body. The portal sits outside the OSD container, so
          // when the viewer is fullscreened the dropdown would otherwise
          // be hidden behind the fullscreen element.
          disablePortal
          options={tagOptions}
          value={tagSelection}
          onChange={(_e, selected) => setTagSelection(selected)}
          getOptionLabel={(o) => o?.label || ''}
          isOptionEqualToValue={(o, v) => o.value === v.value}
          renderInput={(params) => (
            <TextField {...params} placeholder={tagSelection.length ? '' : 'Tags…'} />
          )}
        />
      )}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
        <Button size="small" onClick={handleCancel}>Cancel</Button>
        <Button size="small" variant="contained" onClick={handleSave}>Save</Button>
      </Box>
    </Box>
  );
}
