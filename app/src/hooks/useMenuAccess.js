import { useStore } from '@/stores/store';
import { getMenuItemAccess } from '@/config/menus';
import { roleCanEditMenuItem } from '@/config/roles';
import { offlineAccess } from '@/offline/editLock';

/**
 * Resolves the effective access level for a single menu item, combining
 * the per-user setting (`userSettings.menuAccess`) with the global
 * sidebar Edit switch (`store.editMode`).
 *
 * Layering rule: the global switch is a hard cap.
 *   editMode === false             -> always 'view'  (global lock wins)
 *   editMode === true, access edit -> 'edit'
 *   editMode === true, access view -> 'view'         (per-item lock)
 *   editMode === true, access hide -> 'hide'         (typically filtered
 *                                                     out by Sidebar; if
 *                                                     a hidden page is
 *                                                     reached by URL it
 *                                                     behaves as 'view')
 *
 * Offline (Phase I.2), the lock above has one exception: records of the
 * types that can be created offline may be created, and edited while they
 * have not synced (`offline/editLock.js`'s `offlineAccess`). For the second,
 * pass the record the page shows: only its provisional row says it is pending.
 *
 * @param {string} id  Menu item id, e.g. 'bag.pottery' or 'notes'.
 * @param {object|null} [record]  The record on screen, if any.
 * @returns {{
 *   access: 'hide' | 'view' | 'edit',
 *   canEdit: boolean,
 *   canCreate: boolean,
 *   readOnly: boolean,
 *   hidden: boolean,
 * }}
 */
export const useMenuAccess = (id, record = null) => {
  const editMode = useStore((state) => state.editMode);
  const offlineAuthoring = useStore((state) => state.offlineAuthoring);
  const userRole = useStore((state) => state.userRole);
  const menuAccess = useStore((state) => state.userSettings?.menuAccess) || {};
  let itemAccess = getMenuItemAccess(id, menuAccess);

  // Cascade: a parent set to 'view' clamps every child to at most
  // 'view'. (Children explicitly set to 'hide' stay hidden.) This
  // mirrors the disabled-edit-button rule in the Settings UI and
  // protects against stale per-child 'edit' values written before the
  // parent was downgraded.
  const dot = id.indexOf('.');
  if (dot > 0) {
    const parentId = id.slice(0, dot);
    const parentAccess = getMenuItemAccess(parentId, menuAccess);
    if (parentAccess === 'view' && itemAccess === 'edit') itemAccess = 'view';
    if (parentAccess === 'hide') itemAccess = 'hide';
  }

  const access = !editMode ? (itemAccess === 'hide' ? 'hide' : 'view')
    : itemAccess;

  // Hard cap by the server-side access ladder (config/roles.js). If the
  // user's Keycloak role cannot write this group, edit is impossible at
  // the API, so never present an editable UI for it.
  const roleCanEdit = roleCanEditMenuItem(userRole, id);
  const offline = offlineAccess({
    offlineAuthoring, group: dot > 0 ? id.slice(0, dot) : id, id, itemAccess, roleCanEdit, record,
  });
  const effectiveAccess = (access === 'edit' && !roleCanEdit) ? 'view'
    : (offline.canEditRecord ? 'edit' : access);

  return {
    access: effectiveAccess,
    canEdit: effectiveAccess === 'edit',
    canCreate: effectiveAccess === 'edit' || offline.canCreate,
    readOnly: effectiveAccess !== 'edit',
    hidden: itemAccess === 'hide',
  };
};
