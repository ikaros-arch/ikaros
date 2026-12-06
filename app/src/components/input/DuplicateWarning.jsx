import React from 'react';
import Alert from '@mui/material/Alert';
import { useDuplicateWarning } from 'hooks/useDuplicateWarning';

/**
 * Under a create form's number field: a warning when the number is already
 * used (Phase I.2, WP5). Renders nothing otherwise. Never blocks saving.
 */
const DuplicateWarning = ({ kind, record }) => {
  const message = useDuplicateWarning(kind, record);
  if (!message) return null;
  return (
    <Alert severity="warning" sx={{ mt: 1 }}>
      {message} You can still save; check the number if it was not meant to repeat.
    </Alert>
  );
};

export default DuplicateWarning;
