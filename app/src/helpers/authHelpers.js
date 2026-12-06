// authHelpers.js
import { isNativeApp } from 'helpers/platform';
import { signOut } from '@/offline/authStore';
import { clearLastSession } from '@/offline/lastSession';

/**
 * Checks if the user has a specific role in Keycloak.
 * 
 * @param {Object} keycloak - The Keycloak instance.
 * @param {string} role - The role to check for.
 * @returns {boolean} - True if the user has the role, false otherwise.
 */
export function hasRole(keycloak, role) {
  //console.log(keycloak?.resourceAccess?.mima?.roles)
  //console.log(keycloak?.hasResourceRole(role, 'mima'))
  return Boolean(keycloak && keycloak.realmAccess && keycloak.realmAccess.roles.includes(role));
}


/**
 * The app's one sign-out (Phase I.2, WP7): on the native app, revoke and
 * forget the kept sign-in (offline/authStore.js); everywhere, forget who an
 * offline start would resume as, then Keycloak's logout. A shared iPad must
 * not resume as — or sync as — the person who just signed out.
 */
export function signOutHere(keycloak) {
  return signOut(keycloak, {
    native: isNativeApp(),
    clearLocalIdentity: () => clearLastSession(window.localStorage),
  });
}
