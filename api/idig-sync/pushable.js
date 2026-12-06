/**
 * pushable.js
 *
 * Authoritative whitelist of survey fields that the bridge is allowed
 * to write back into iDig.
 *
 * Two enforcement points exist and BOTH must accept a field for a push
 * to succeed:
 *
 *   1. This list, checked in cli.js / outbox drainer before composing
 *      the SyncTrench payload.
 *   2. The BEFORE INSERT trigger on `import.idig_outbox` (see migration
 *      022_idig_sync_state.sql), which is the database-level gate.
 *
 * Keep the two in sync. When adding a field:
 *   - Append it here.
 *   - Write a new SQL migration that updates the trigger's `allowed`
 *     array. Do NOT mutate the trigger out-of-band: the migration trail
 *     is the audit record.
 *
 * Keys are the staging-table column names (lower case, as produced by
 * surveyToRow.js). They are mapped to iDig survey-field names (CamelCase)
 * by the drainer when composing the SyncTrench payload.
 */

'use strict';

const PUSHABLE_FIELDS = Object.freeze([
  'description',
  'phase',
  'status',
  'interpretation',
  'geom',          // serialised to iDig's CoverageXYZ as WKT
]);

/** Map staging-column name -> iDig survey-field name (CamelCase). */
const PUSHABLE_TO_IDIG = Object.freeze({
  description:    'Description',
  phase:          'Phase',
  // The bridge's `status` column is sourced from iDig's `RightsStatus`
  // on the pull path (see definitions.js: `status: ['rightsstatus', ...]`).
  // The push path must write the same iDig field, otherwise we end up
  // adding a phantom `Status` key to the survey on every drain — iDig
  // sees it as a new field and prompts the iPad user for resolution,
  // and IKAROS' own `prod.status` is never round-tripped because the
  // next pull still reads from `RightsStatus`.
  status:         'RightsStatus',
  interpretation: 'Interpretation',
  geom:           'CoverageXYZ',
});

/**
 * Validate that every key of `fieldPatch` is in the whitelist.
 * Throws an Error listing the offending keys.
 */
function assertPushable(fieldPatch) {
  if (!fieldPatch || typeof fieldPatch !== 'object') {
    throw new Error('field_patch must be an object');
  }
  const bad = Object.keys(fieldPatch).filter(
    k => !PUSHABLE_FIELDS.includes(k)
  );
  if (bad.length > 0) {
    throw new Error(
      `Field(s) not in pushable whitelist: ${bad.join(', ')}. ` +
      `Allowed: ${PUSHABLE_FIELDS.join(', ')}.`
    );
  }
}

module.exports = {
  PUSHABLE_FIELDS,
  PUSHABLE_TO_IDIG,
  assertPushable,
};
