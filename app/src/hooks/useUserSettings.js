import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';

/**
 * Per-user settings (sidebar visibility, project filter, etc.) live on
 * `prod.actor.settings` (jsonb) and are exposed through `edit_actor`.
 *
 * Returns:
 *   - settings:        the current settings object (always at least {})
 *   - updateSetting:   merges `{ [key]: value }` into both the local
 *                      Zustand state and the actor row in the DB
 *   - replaceSettings: replaces the whole settings object (DB + store)
 */
export const useUserSettings = () => {
  const settings = useStore(state => state.userSettings) || {};
  const setUserSettings = useStore(state => state.setUserSettings);
  const activeActor = useStore(state => state.activeActor);
  const setActiveActor = useStore(state => state.setActiveActor);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);

  const persist = async (next) => {
    if (!activeActor?.uuid) {
      console.warn(
        'useUserSettings: cannot save \u2014 activeActor.uuid is not set.',
        { activeActor }
      );
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: 'Cannot save settings: no active user.',
      });
      setSnackbarOpen(true);
      return;
    }
    setUserSettings(next);
    setActiveActor({ ...activeActor, settings: next });
    try {
      await makeRequest(
        'patch',
        `edit_actor?uuid=eq.${activeActor.uuid}`,
        { settings: next },
        {}
      );
    } catch (error) {
      console.error('Could not save user settings:', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: 'Could not save settings.',
      });
      setSnackbarOpen(true);
    }
  };

  const updateSetting = (key, value) => persist({ ...settings, [key]: value });
  const replaceSettings = (next) => persist(next || {});

  return { settings, updateSetting, replaceSettings };
};
