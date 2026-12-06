import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { LABEL_DEFAULTS, missingLabelFields } from 'helpers/label';
import { flattenCanvasTo1Bit, renderLabel } from 'helpers/labelPrint';

/**
 * The label, as it will actually print.
 *
 * This draws the *same* bitmap the printer receives — same layout code, same
 * black/white threshold — rather than a MUI mock-up of it. The mock-ups it
 * replaced looked tidier than the real thing and hid the two failures that
 * matter: text that a long context code has shrunk or ellipsized away, and thin
 * strokes that vanish when the image is flattened to 1 bit. Both are now
 * visible before anyone walks to the printer.
 *
 * The canvas is rendered at its true pixel size and scaled down by CSS only.
 * Deliberately *not* scaled for devicePixelRatio: this canvas is the print
 * bitmap, not a display surface, and resizing it would change what gets sent.
 *
 * @param {Object} props
 * @param {import('helpers/label').LabelFields} props.fields
 * @param {boolean} [props.isMissingInput] Form-level "not filled in yet" flag.
 * @param {Partial<import('helpers/label').LABEL_DEFAULTS>} [props.options]
 */
const LabelPreview = ({ fields, isMissingInput, options }) => {
  const canvasRef = useRef(null);
  const [renderError, setRenderError] = useState(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || isMissingInput) return;
    try {
      renderLabel(fields, { ...options, canvas });
      flattenCanvasTo1Bit(canvas);
      setRenderError(null);
    } catch (error) {
      // Canvas can be unavailable (very old browsers, some test environments).
      // Losing the preview shouldn't take the whole entry form down with it.
      console.warn('Label preview failed to render:', error);
      setRenderError(error.message);
    }
  }, [fields, isMissingInput, options]);

  if (isMissingInput) {
    return (
      <Box
        sx={{
          width: '100%',
          maxWidth: 300,
          border: '1.5px solid red',
          padding: '24px',
          backgroundColor: '#ffe6e6',
        }}
      >
        <Typography variant="body1" color="error">
          Missing user input! Please ensure all fields are filled.
        </Typography>
      </Box>
    );
  }

  // Required-but-unresolved fields: the form is filled in, but a lookup came
  // back empty, so the label would print with a blank where something belongs.
  const missing = missingLabelFields(fields);

  return (
    // Capped at the label's own pixel width so it shows 1:1 where there's room —
    // a downscaled preview softens the QR modules and hides whether they'd
    // survive printing. Narrower screens scale it down responsively.
    <Box sx={{ width: '100%', maxWidth: LABEL_DEFAULTS.widthPx }}>
      {renderError ? (
        <Box sx={{ border: '1.5px solid #999', padding: '24px', backgroundColor: '#f4f4f4' }}>
          <Typography variant="body2" color="text.secondary">
            Label preview unavailable in this browser.
          </Typography>
        </Box>
      ) : (
        <canvas
          ref={canvasRef}
          aria-label="Label preview"
          style={{ width: '100%', height: 'auto', display: 'block', border: '1px solid #bbb', background: '#fff' }}
        />
      )}
      {missing.length > 0 && (
        <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }}>
          Incomplete label — no value for: {missing.join(', ')}.
        </Typography>
      )}
    </Box>
  );
};

export default LabelPreview;
