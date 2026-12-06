import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { makeRequest } from 'services/query';
import { createInitialAsu } from 'helpers/initialAsu';
import { useStore } from '@/stores/store';
import { formatISO } from 'date-fns';
import { 
  goToRecord
} from 'helpers/buttonActions';


export default function useCrudActions(
  { setSelectedRowData, selectedRowData = {}, initialData = {}, viewTable, editTable, newType, listen = true }
) {
//hooks
  const navigate = useNavigate();
  const { type, id } = useParams()
//States
  const buttonAction = useStore(state => state.buttonAction);
  const setButtonAction = useStore(state => state.setButtonAction);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);


// Perform CRUD action
  const performCrudAction = async ({
    actionType,
    endpoint,
    data = {},
    successMessage,
    errorMessage,
    onSuccess,
    onError,
  }) => {
    // Set method based on actioType using a switch statement
    let method;
    switch (actionType) {
      case "new":
        method = "POST";
        break;
      case "save":
        method = "PATCH";
        break;
      case "revert":
        method = "GET";
        break;
      case "delete":
        method = "DELETE";
        break;
      default:
        console.error("Invalid action type");
        return;
    }

    try {
      //console.log(actionType);
      updateButtonAction(actionType, false);
      const response = await makeRequest(method, endpoint, data, { Prefer: "return=representation" });
      console.log(`${actionType} successful:`, response);

      // Call the success callback if provided. It may return a note for
      // something that went wrong after the action itself succeeded.
      const note = onSuccess ? await onSuccess(response) : null;

      setSnackbarData({
        actionType,
        messageType: note ? "warning" : "success",
        messageText: note ? `${successMessage}\n\n${note}` : successMessage,
      });
    } catch (error) {
      console.error(`${actionType} failed:`, error);

      // Call the error callback if provided
      if (onError) onError(error);

      setSnackbarData({
        actionType,
        messageType: "error",
        messageText: `${errorMessage}\n\n${error.message}\n${error.response?.data?.message || ""}`,
      });
    } finally {
      setSnackbarOpen(true);
    }
  };

// Functions for CRUD button actions
  const actions = {
    new: async () => {
      const newData = {
        ...initialData,
        updated_by: activeActor?.uuid || null,
      };

      await performCrudAction({
        actionType: "new",
        endpoint: `${editTable}`,
        data: newData,
        successMessage: "Record created.",
        errorMessage: "Record creation failed.",
        onSuccess: async (response) => {
          const newRow = response[0];
          // A new fill/deposit, surface or section context gets ASU 1, made
          // by the app since migration 068 (helpers/initialAsu.js).
          let note = null;
          try {
            await createInitialAsu(makeRequest, editTable, newRow, {
              asuTypeTerms: useStore.getState().terms?.asu_type,
            });
          } catch (asuError) {
            console.warn('ASU 1 not created:', asuError);
            note = `Its ASU 1 could not be created: ${asuError.response?.data?.message ?? asuError.message}.`;
          }
          if (newType) {
            console.log(`Navigate to: ${newType}/${newRow.uuid}`);
            goToRecord(navigate, `${newType}/${newRow.uuid}`);
          } else if (type) {
            console.log(`Navigate to: ${type}/${newRow.uuid}`);
            goToRecord(navigate, `${type}/${newRow.uuid}`);
          } else {
            goToRecord(navigate, newRow?.entry_id || newRow.uuid);
          }
          return note;
        },
      });
    },
    save: async () => {
      const updateData = {
        ...selectedRowData,
        updated_at: formatISO(new Date()),
        updated_by: activeActor?.uuid || null,
      };

      await performCrudAction({
        actionType: "save",
        endpoint: `${editTable}?uuid=eq.${selectedRowData.uuid}`,
        data: updateData,
        successMessage: "Data saved.",
        errorMessage: "Save failed.",
      });
    },
    revert: async () => {
      await performCrudAction({
        actionType: "revert",
        endpoint: `${viewTable}?uuid=eq.${selectedRowData.uuid}`,
        successMessage: "Data reverted.",
        errorMessage: "Revert failed.",
        onSuccess: (response) => {
          setSelectedRowData(response[0]);
        },
      });
    },
    delete: async () => {
      await performCrudAction({
        actionType: "delete",
        endpoint: `${editTable}?uuid=eq.${selectedRowData.uuid}`,
        successMessage: "Row deleted.",
        errorMessage: "Delete failed.",
        onSuccess: (response) => {
          const deletedRow = response[0];
          console.log("Row deleted:", deletedRow.uuid);
          setSelectedRowData(null);
          goToRecord(navigate, "./");
        },
      });
    },
  };

// Change actionButton state
  const updateButtonAction = (actionName, value) => {
    const updatedAction = { ...buttonAction, [actionName]: value };
    setButtonAction(updatedAction);
  };


// Running function on CRUD action button change
  useEffect(() => {
//    console.log('Current buttonAction:', buttonAction);

    // Read-only mode: callers pass `editTable: undefined` to declare
    // the page is non-editable. Ignore any stray button presses so a
    // mis-routed action can't fire a POST/PATCH/DELETE to `undefined`.
    if (!editTable) return;

    // `listen: false`: the caller only wants the returned actions (NewMenu
    // calls `new` itself). Without it NewMenu also answered every Save on the
    // page with a second PATCH of the whole loaded row, after the record
    // sheet's own. On a raster that put back the status, footprint and
    // metadata from before an upload, over what the pipeline had stored (#69).
    if (!listen) return;

    const runAction = async (action) => {
      if (actions[action]) {
        await actions[action]();
      }
    };
  
    Object.keys(buttonAction).forEach((action) => {
      if (buttonAction[action]) {
        runAction(action);
      }
    });
  }, [buttonAction, selectedRowData ]);

  // Expose the action callbacks so callers (e.g. NewMenu) can invoke
  // them directly instead of going through the global `buttonAction`
  // signal. The global signal broadcasts to every mounted
  // `useCrudActions`, which on pages that mount both NewMenu and a
  // Left/Right editor would otherwise fire two POSTs for a single
  // click. Direct invocation lets the originating component own the
  // action without sibling hooks reacting to the same flag.
  return actions;
};