import React from 'react';
import Snackbar from '@mui/material/Snackbar';
import Alert from '@mui/material/Alert';
import { useStore } from '@/stores/store';

export const ActionSnack = () => {
  const snackbarOpen = useStore(state => state.snackbarOpen);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const snackbarData = useStore(state => state.snackbarData);

  const handleClose = (_, reason) => {
    // Don't close the snackbar when clicked away by user
    if (reason === 'clickaway') {
      return;
    }
    setSnackbarOpen(false)
  };


  return (
      <Snackbar
        anchorOrigin={{
          vertical: 'top',
          horizontal: 'right',
        }}
        open={snackbarOpen}
        // `persist`: a message the user has to act on stays until closed
        // (e.g. a number clash found after sync, Phase I.2 WP5).
        autoHideDuration={snackbarData.actionType === "announcement" || snackbarData.persist ? undefined : 3000}
        onClose={handleClose}
      >
        <Alert
          onClose={handleClose}
          severity={snackbarData.messageType || "success"}
          //variant="filled"
          sx={{ width: '100%', whiteSpace: 'pre-line' }}
        >
          {snackbarData.messageText}
        </Alert>
      </Snackbar>
  );
}
