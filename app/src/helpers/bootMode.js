/**
 * Which way to start the app. Pure so the rule is testable: a wrong answer
 * here either strands the user on a spinner (offline, but Keycloak init
 * redirects to a dead URL) or silently skips login while online.
 *
 *  - `online`              — normal start; Keycloak runs (browser, or a reachable server).
 *  - `offline-session`     — native, server unreachable, and there is both an offline
 *                            snapshot and a remembered identity: resume read-only, no Keycloak.
 *  - `offline-unavailable` — native, server unreachable, nothing to resume from.
 *
 * @param {{ native: boolean, reachable: boolean, hasSnapshot: boolean, session: object|null }} ctx
 * @returns {'online'|'offline-session'|'offline-unavailable'}
 */
export function decideBoot({ native, reachable, hasSnapshot, session }) {
  if (!native || reachable) return 'online';
  return hasSnapshot && session ? 'offline-session' : 'offline-unavailable';
}
