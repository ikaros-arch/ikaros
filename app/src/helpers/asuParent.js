/**
 * asuParent.js
 *
 * Helpers for resolving which `api.edit_context_asu` foreign-key column
 * should hold a given parent context's uuid. ASUs are stored against
 * exactly one of three parent kinds (fill/deposit, surface, section) via
 * mutually-exclusive `parent_filldeposit | parent_surface | parent_section`
 * columns.
 *
 * The mapping is keyed by the term's `text_value` slug rather than its
 * uuid because term uuids vary between deployments.
 */

export const PARENT_COLUMN_BY_SLUG = {
  filldeposit: 'parent_filldeposit',
  fill:        'parent_filldeposit',
  deposit:     'parent_filldeposit',
  gravefill:   'parent_filldeposit',
  grave_fill:  'parent_filldeposit',
  surface:     'parent_surface',
  section:     'parent_section',
};

export const PARENT_COLUMNS = [
  'parent_filldeposit',
  'parent_surface',
  'parent_section',
];

/**
 * Can a context of this type have ASUs at all? Only fill/deposit (and its
 * grave-fill variants), surface and section: edit_context_asu has no parent
 * column for a cut or a structure. Without this check
 * `parentColumnForContextType` falls back to parent_filldeposit, and an ASU
 * added to a structure points at a fill/deposit that does not exist — refused
 * by the foreign key online, and queued only to fail at sync offline
 * (found in the Phase I.2 WP4 device test, 2026-10-11).
 */
export function contextTypeHasAsus(contextTypeUuid, contextTypeTerms) {
  const term = contextTypeTerms?.find(t => t.value === contextTypeUuid);
  return Boolean(PARENT_COLUMN_BY_SLUG[term?.text_value]);
}

/**
 * Given a context_type term uuid and the loaded `terms.context_type`
 * options, return the matching parent_* column name on edit_context_asu
 * (falls back to 'parent_filldeposit').
 */
export function parentColumnForContextType(contextTypeUuid, contextTypeTerms) {
  const term = contextTypeTerms?.find(t => t.value === contextTypeUuid);
  return PARENT_COLUMN_BY_SLUG[term?.text_value] || 'parent_filldeposit';
}
