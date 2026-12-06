/**
 * Duplicate identifiers (Phase I.2, WP5) — warn, never block (decision 6).
 *
 * Nothing in the database stops two bags in a trench having the same number;
 * the only unique constraints on these tables are on uuid. Online that is
 * rare, offline it gets likelier: two people recording into the same trench
 * without a connection cannot see each other's numbers. So:
 *  - at entry, the create forms warn when the number is already used —
 *    including by records still waiting in the outbox (`useDuplicateWarning`);
 *  - after a sync, records this device sent are checked again against what
 *    the server now has, which catches duplicates made elsewhere while it was
 *    offline (`checkSentForDuplicates`).
 *
 * Where a number must be unique, measured on the live data 2026-10-11:
 *  - **bag: per trench, across categories.** 401 repeated (trench, number)
 *    pairs in 30,569 bags; with category added it is still 148. Were each
 *    category numbered on its own there would be thousands; the cross-category
 *    repeats are mostly human bone. So a match in another category is still
 *    reported, with its category named, so a deliberate one is recognisable.
 *    Bags sharing a parent bag, or parent and sub-bag, are not duplicates of
 *    each other (sub-bags can carry the parent's number).
 *  - **context: per trench** (22 repeats in 3,088).
 *  - **find: per trench** (407 in 15,902; across trenches 2,538, so not global).
 *  - **ASU: per context**, ignoring leading zeros ('1' = '001'). Of 347
 *    repeats, 340 are the doubled ASU 1s of the old trigger (migration 068).
 */

/** Compare numbers as people mean them: trimmed, case-insensitive, leading zeros ignored. */
export function normaliseIdentifier(id) {
  if (id === null || id === undefined) return null;
  const s = String(id).trim().toLowerCase();
  if (!s) return null;
  return s.replace(/^0+(?=[0-9a-z])/, '');
}

/** The kind of record an `edit_*` view holds, or null. */
export function kindOfView(view) {
  if (view === 'edit_context_asu') return 'asu';
  if (view === 'edit_find') return 'find';
  if (view === 'edit_bag' || view?.startsWith('edit_bag_')) return 'bag';
  if (view?.startsWith('edit_context_')) return 'context';
  return null;
}

const ASU_PARENTS = ['parent_context', 'parent_filldeposit', 'parent_surface', 'parent_section'];

/**
 * Per kind: where the numbers live, what scopes them, and how to describe a
 * match. `scope(record)` returns the value the number must be unique within;
 * no scope (no trench chosen yet) means nothing to check.
 */
const KINDS = {
  bag: {
    noun: 'Bag',
    scope: (r) => r.trench,
    query: (scope) => `list_bags?trench=eq.${scope}&select=uuid,identifier,bag_category_text,parent_bag`,
    numberColumn: 'identifier',
    describe: (c) => c.bag_category_text,
    // Sub-bags may carry their parent's number.
    related: (r, c) => c.uuid === r.parent_bag || c.parent_bag === r.uuid
      || (r.parent_bag && c.parent_bag === r.parent_bag),
  },
  context: {
    noun: 'Context',
    scope: (r) => r.trench,
    query: (scope) => `list_context_parent?trench_uuid=eq.${scope}&select=uuid,identifier,context_type`,
    // An integer column: ilike would not apply; a trench has few contexts anyway.
    numberColumn: null,
    describe: (c) => c.context_type,
  },
  find: {
    noun: 'Find',
    scope: (r) => r.trench,
    query: (scope) => `list_finds?trench_uuid=eq.${scope}&select=uuid,identifier,artefact_category`,
    numberColumn: 'identifier',
    describe: (c) => c.artefact_category,
  },
  asu: {
    noun: 'ASU',
    scope: (r) => ASU_PARENTS.map((k) => r[k]).find(Boolean),
    // list_context_asu has the parent as `context` whatever its type, and the
    // number only as asu_label ("⚹ 001").
    query: (scope) => `list_context_asu?context=eq.${scope}&select=value,asu_label`,
    numberColumn: 'asu_label',
    candidate: (row) => ({ uuid: row.value, identifier: String(row.asu_label ?? '').replace(/^⚹\s*/, '') }),
  },
};

/**
 * The query that lists the records the number could clash with, or null.
 * Narrowed to numbers *ending* in this one (`ilike.*245` also matches
 * `0245`), so a record page does not fetch a whole trench's numbers just to
 * compare one; the exact, leading-zero-blind comparison is `findDuplicates`.
 * Only for plain alphanumeric numbers — anything else is compared unnarrowed.
 */
export function duplicateQuery(kind, record) {
  const k = KINDS[kind];
  const scope = k && record ? k.scope(record) : null;
  if (!scope) return null;
  const n = normaliseIdentifier(record.identifier);
  const narrow = k.numberColumn && n && /^[0-9a-z]+$/.test(n) ? `&${k.numberColumn}=ilike.*${n}` : '';
  return k.query(scope) + narrow;
}

/**
 * The candidates that duplicate `record`'s number. Pure.
 * @returns {{uuid: string, identifier: string, detail: string|null}[]}
 */
export function findDuplicates(kind, record, rows) {
  const k = KINDS[kind];
  const mine = normaliseIdentifier(record?.identifier);
  if (!k || mine === null) return [];
  return (rows ?? [])
    .map((row) => (k.candidate ? k.candidate(row) : row))
    .filter((c) => c.uuid !== record.uuid
      && normaliseIdentifier(c.identifier) === mine
      && !(k.related && k.related(record, c)))
    .map((c) => ({ uuid: c.uuid, identifier: c.identifier, detail: k.describe?.(c) ?? null }));
}

/** One line for a warning: "Bag 245 is already used in this trench (Pottery)." */
export function describeDuplicates(kind, record, duplicates) {
  if (!duplicates.length) return null;
  const k = KINDS[kind];
  const where = kind === 'asu' ? 'this context' : 'this trench';
  const details = [...new Set(duplicates.map((d) => d.detail).filter(Boolean))];
  const times = duplicates.length > 1 ? ` ${duplicates.length} times` : '';
  return `${k.noun} ${record.identifier} is already used${times} in ${where}`
    + `${details.length ? ` (${details.join(', ')})` : ''}.`;
}

/**
 * Check one record. `fetchRows(query)` returns the candidate rows: from the
 * mirror on the device (which holds the pending records too), from the
 * server in the browser.
 */
export async function checkDuplicates(kind, record, fetchRows) {
  const query = duplicateQuery(kind, record);
  if (!query || normaliseIdentifier(record?.identifier) === null) return [];
  return findDuplicates(kind, record, await fetchRows(query));
}

/**
 * After a sync: which of the records this device just sent now share a
 * number with another record. Run against the mirror once the sync has
 * brought in what others recorded meanwhile.
 *
 * @param {{view: string, payload: object}[]} sentItems  outbox items sent
 * @returns {Promise<{kind: string, record: object, duplicates: object[], message: string}[]>}
 */
export async function checkSentForDuplicates(sentItems, fetchRows) {
  const report = [];
  for (const item of sentItems) {
    const kind = kindOfView(item.view);
    if (!kind) continue; // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    const duplicates = await checkDuplicates(kind, item.payload, fetchRows);
    if (duplicates.length) {
      report.push({ kind, record: item.payload, duplicates, message: describeDuplicates(kind, item.payload, duplicates) });
    }
  }
  return report;
}
