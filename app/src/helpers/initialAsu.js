/**
 * A new fill/deposit, surface or section context gets ASU 1, made by the app.
 *
 * The database used to do this itself (`prod.create_initial_asu()` on
 * insert). Migration 068 dropped that trigger: iDig imports bring their own
 * ASUs, so it duplicated them, and a context recorded offline could not use an
 * ASU 1 whose uuid only the server knew. Now every create path in the app
 * calls `createInitialAsu` right after the context is created — online it goes
 * to the server; offline `services/query.jsx` queues it behind its context
 * (Phase I.2), so it is there to put bags and finds into at once.
 *
 * Cut and structure contexts never had an ASU 1, and still do not.
 */
import { v4 as uuidv4 } from 'uuid';

/** The context views that get ASU 1, and the ASU column pointing back at them. */
export const INITIAL_ASU_PARENT = {
  edit_context_filldeposit: 'parent_filldeposit',
  edit_context_surface: 'parent_surface',
  edit_context_section: 'parent_section',
};

/**
 * The ASU type an automatic ASU 1 gets: "Inherited" — it covers what the
 * context covers until someone divides it (decided 2026-10-11). Found by
 * label in the loaded `terms.asu_type`, because term uuids differ between
 * deployments and these terms have no text_value. Null if not found.
 */
export function inheritedAsuType(asuTypeTerms) {
  return asuTypeTerms?.find((t) => String(t.label ?? '').trim().toLowerCase() === 'inherited')?.value ?? null;
}

/**
 * The ASU 1 payload for a context just created through `contextView`, or
 * null if that type has none: the parent column, identifier 1, type
 * Inherited (when `asuType` is given), and who made it.
 */
export function initialAsuFor(contextView, context, { asuType = null } = {}) {
  const parentColumn = INITIAL_ASU_PARENT[contextView];
  if (!parentColumn || !context?.uuid) return null;
  return {
    uuid: uuidv4(),
    [parentColumn]: context.uuid,
    identifier: '1',
    type: asuType,
    created_by: context.created_by ?? null,
    updated_by: context.updated_by ?? null,
  };
}

/**
 * Create ASU 1 for a context just created. Returns the created row, or null
 * when the type has none. Throws if the request fails — the caller says so;
 * the context itself already exists.
 *
 * @param {Function} request  `makeRequest` (injected: helpers stay testable)
 * @param {{asuTypeTerms?: object[]}} [opts]  `terms.asu_type`, to find "Inherited"
 */
export async function createInitialAsu(request, contextView, context, { asuTypeTerms } = {}) {
  const asu = initialAsuFor(contextView, context, { asuType: inheritedAsuType(asuTypeTerms) });
  if (!asu) return null;
  const rows = await request('POST', 'edit_context_asu', asu, { Prefer: 'return=representation' });
  return rows?.[0] ?? asu;
}
