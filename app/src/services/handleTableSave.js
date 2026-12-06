import { formatISO } from 'date-fns';
import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';

export const handleSave = async ({
  rows,
  setRowsForDeletion,
  rowsForDeletion,
  currData,
  endpoint,
}) => {
  console.log('Saving data');
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);

  try {
    const updateData = rows.map(row => {
      const { ...rest } = row;
      return {
        ...rest,
        parent: currData.uuid,
        updated_at: formatISO(new Date()),
        updated_by: activeActor?.uuid || null,
      };
    });

    const updatedRow = await makeRequest(
      'POST',
      `${endpoint}?on_conflict=uuid`,
      updateData,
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
