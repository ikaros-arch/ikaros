/**
 * The identity an offline session resumes as — who signed in last, and the
 * DB role that sign-in carried. Written on every online authenticated
 * session, read only at an offline cold start (`offline/boot.js`). Holds no
 * token: an offline session is read-only and talks to nothing, and the
 * owner accepted this trade-off for Phase I.1 (re-open for I.2 offline
 * writes, where a stale role could author records).
 *
 * `storage` is injected (localStorage in the app) so this is testable.
 */
const KEY = 'ikaros-last-session';
const VERSION = 1;

/**
 * Pull the remembered fields out of a live Keycloak object, using the same
 * role-client rule `App.jsx` applies (the DB-role client, else the login client).
 * @returns {{ email: string, username: string|null, roleClient: string, role: string }|null}
 */
export function sessionFromKeycloak(kc, { kcRoleClient, kcClient }) {
  const email = kc?.tokenParsed?.email;
  if (!email) return null;
  const roleClient = kc.resourceAccess?.[kcRoleClient] ? kcRoleClient : kcClient;
  const role = kc.resourceAccess?.[roleClient]?.roles?.[0];
  if (!roleClient || !role) return null;
  return { email, username: kc.tokenParsed.preferred_username ?? null, roleClient, role };
}

export function saveLastSession(storage, session) {
  storage.setItem(KEY, JSON.stringify({ v: VERSION, ...session, savedAt: new Date().toISOString() }));
}

/** @returns the saved session, or null if absent, unreadable, from another version, or missing a field. */
export function loadLastSession(storage) {
  let parsed;
  try {
    parsed = JSON.parse(storage.getItem(KEY));
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== VERSION) return null;
  const { email, username, roleClient, role, savedAt } = parsed;
  if (![email, roleClient, role].every((s) => typeof s === 'string' && s)) return null;
  return { email, username: typeof username === 'string' ? username : null, roleClient, role, savedAt };
}

export function clearLastSession(storage) {
  storage.removeItem(KEY);
}
