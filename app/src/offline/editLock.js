import { PENDING_FIELD } from './provisional';

/**
 * Read-only while offline, via the store's one `editMode` flag — every edit
 * gate in the app (`useMenuAccess`, `useEditMode` contexts, the MIMA pages)
 * already degrades to its read-only view when that is false, so locking it
 * covers all of them without touching each save handler.
 *
 * The user's own Edit switch is remembered across the outage and restored
 * on reconnect (`saved`; null = nothing remembered). Pure so the transitions
 * are testable without React or the store.
 *
 * @param {{ offline: boolean, editMode: boolean, saved: boolean|null }} state
 * @returns {{ editMode: boolean, saved: boolean|null }}
 */
export function applyOfflineEditLock({ offline, editMode, saved }) {
  if (offline) return { editMode: false, saved: saved ?? editMode };
  if (saved === null) return { editMode, saved: null };
  return { editMode: saved, saved: null };
}

/**
 * The exception to the lock (Phase I.2). Offline, a user who would be
 * editing online may still create records of the types that can be created
 * offline, and edit records they created that have not synced yet. Those
 * writes go to the outbox (`offlineWrites.js`), never the network, so the
 * reason for the lock does not apply to them. Editing a record that exists
 * on the server stays locked: that needs conflict handling v1 does not have.
 *
 * Menu groups whose records can be created offline: bags (WP3); contexts,
 * ASUs (under 'context') and finds (WP4); photos (WP8, 'media').
 */
export const OFFLINE_CREATE_GROUPS = new Set(['bag', 'context', 'find', 'media']);

/**
 * Single menu items whose records can be created offline, where the rest of
 * their group cannot. Apothiki check-ins (#55): checking bags in works
 * offline, while creating or editing crates and locations stays online-only.
 */
export const OFFLINE_CREATE_ITEMS = new Set(['apothiki.check']);

/**
 * @param {{offlineAuthoring: boolean, group: string, itemAccess: string,
 *   roleCanEdit: boolean, record?: object|null}} args
 *   `group` is the menu item's top-level id ('bag' for 'bag.pottery'), and
 *   `id` the item itself (for OFFLINE_CREATE_ITEMS).
 *   `itemAccess` is the user's own setting for the item, ignoring the lock.
 * @returns {{canCreate: boolean, canEditRecord: boolean}}
 */
export function offlineAccess({ offlineAuthoring, group, id, itemAccess, roleCanEdit, record }) {
  const allowed = offlineAuthoring && itemAccess === 'edit' && roleCanEdit;
  const creatable = OFFLINE_CREATE_GROUPS.has(group) || OFFLINE_CREATE_ITEMS.has(id);
  return {
    canCreate: allowed && creatable,
    canEditRecord: allowed && creatable && Boolean(record?.[PENDING_FIELD]),
  };
}
