import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';

export const useTableSave = () => {
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);

  /**
   * `onSaved` (optional) runs after a successful save — e.g. to reload the
   * pickers a table's rows also appear in, which nothing else refreshes.
   */
  const handleSave = async ({
    rowsForUpdate,
    setRowsForDeletion,
    rowsForDeletion,
    endpoint,
    onSaved,
  }) => {
    console.log('Saving data');
    try {
      const updatedRow = await makeRequest(
        'POST',
        `${endpoint}?on_conflict=uuid`,
        rowsForUpdate,
        "Prefer: resolution=merge-duplicates,return=representation"
      );
      console.log('Data updated: ', updatedRow);

      if (rowsForDeletion && rowsForDeletion.length > 0) {
        const userConfirmed = window.confirm(
          `Are you sure you want to delete ${rowsForDeletion.length} row(s)? This action cannot be undone.`
        );
        if (userConfirmed) {
          console.log(`Rows for deletion: ${rowsForDeletion}`);
          let numberDeletions = rowsForDeletion.length;
          const deletedRows = await makeRequest(
            'DELETE',
            `${endpoint}?uuid=eq(any).{${rowsForDeletion}}&limit=${numberDeletions}&order=uuid`,
            '{}',
            { Prefer: "return=representation" }
          );
          console.log(`${numberDeletions} row(s) deleted: ${deletedRows}`);
          setRowsForDeletion([]);
        } else {
          console.log('Delete operation canceled by the user.');
        }
      }

      if (onSaved) {
        try { await onSaved(); } catch (e) { console.warn('after-save refresh failed', e); }
      }

      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        messageText: 'Data updated successfully.',
      });
    } catch (error) {
      console.log('Error saving data: ', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: `Save failed: \n\n${error.message} \n ${error.response?.data.message}`,
      });
    }
    setSnackbarOpen(true);
  };

  return handleSave;
};
