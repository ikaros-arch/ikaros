import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { isUUID } from 'helpers/validation';

export const useDataLoader = () => {
  const navigate = useNavigate();
  const setTableOpen = useStore(state => state.setTableOpen);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);

  const loadCurrData = async (id, apiTable, currData, setCurrData, idCol='uuid') => {
    const check = (id && idCol === 'uuid' && isUUID(id)) || (id && idCol !== 'uuid'); // Check if id is a valid UUID or if idCol is not 'uuid'
    if (check) {
      try {
        const getData = await makeRequest('get', `${apiTable}?${idCol}=eq.${id}`, {}, {});
        if (getData.length === 0) {
          console.error('No data found for the given ID:', id);
          console.log(getData)
          // Remove the uuid from the end of the URL without navigating
          const path = window.location.pathname.replace(/\/$/, '');
          const lastSlash = path.lastIndexOf('/');
          if (lastSlash > 0) {
            window.history.replaceState({}, '', path.substring(0, lastSlash));
          }
          setCurrData(null);
          setTableOpen(true);
          return;
        } else if (getData.length > 1) {
          console.error('Multiple records found for the given ID:', id);
          setSnackbarData({
            actionType: "load",
            messageType: "error",
            messageText:
              `Multiple records found for the given ID: \n ${getData.length} records returned, check database integrity.`,
          });
          setSnackbarOpen(true);
        }
        setCurrData(getData[0]);
      } catch (error) {
        console.error('Could not load data for record:', error);
        // Without this the sheet keeps its loading spinner forever: it spins on
        // `id && !currData`, which a failed load leaves true indefinitely.
        setCurrData(null);
        setTableOpen(true);
        setSnackbarData({
          actionType: 'load',
          messageType: 'error',
          messageText: error?.name === 'OfflineViewNotCachedError'
            ? 'This record isn\u2019t available offline.'
            : `Could not load record: ${error?.message ?? error}`,
        });
        setSnackbarOpen(true);
      }
    } else if (currData) {
      // Only append id if not already at the end of the path
      const path = window.location.pathname.replace(/\/$/, '');
      const id = currData[idCol];
      if (!path.endsWith(`/${id}`)) {
        navigate(`${path}/${id}`);
      }
    } else {
      setTableOpen(true);
    }
  };

  const loadAllData = async (apiTable, setFunction) => {
    if (!apiTable) {
      return;
    }
    try {
      const getData = await makeRequest('get', apiTable, {}, {});
      setFunction(getData);
    } catch (error) {
      console.error('Could not load data for record:', error);
    }
  };

  return { loadCurrData, loadAllData };
};

/**
 * Effect-shaped wrapper around `loadCurrData` for sub-class pages
 * (Bag, Vessel, Analysis, Context, Media) that have both a `type`
 * (category) and `id` (record uuid) URL parameter.
 *
 * Behaviour:
 * - On `id` change: load the record from `apiTable` as usual.
 * - On `type` change without an `id`: drop any stale `currData` from the
 *   previous category and open the list drawer, instead of letting
 *   `loadCurrData`'s "restore-from-currData" branch re-attach an old uuid
 *   to a different category's URL.
 * - Other `type` transitions fall through to the normal load.
 */
export const useLoadCurrData = (type, id, apiTable, currData, setCurrData, idCol = 'uuid') => {
  const { loadCurrData } = useDataLoader();
  const setTableOpen = useStore(state => state.setTableOpen);
  const prevType = useRef(type);

  useEffect(() => {
    const typeChanged = prevType.current !== type;
    prevType.current = type;

    // `/Context/<uuid>`: the page is about to look up the record's type and
    // redirect to `/Context/<Type>/<uuid>`. Loading now would find no id and
    // open the list drawer, which then stayed open over the record it
    // redirected to (seen 2026-10-11, after creating a context and when
    // opening one from the sync queue).
    if (!id && isUUID(type)) return;

    if (typeChanged && !id && currData) {
      setCurrData(null);
      setTableOpen(true);
      return;
    }
    loadCurrData(id, apiTable, currData, setCurrData, idCol);
  }, [type, id]);
};
