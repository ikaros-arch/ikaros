/**
 * Apothiki offline (#55, step 6): check-ins made with no connection.
 *
 * A check-in is only ever **added**: rows of apothiki.checkin are never
 * edited in the field, and their uuids come from the client. That makes it
 * the easiest record there is to queue. Two queued check-ins can never
 * conflict, and replaying one that already arrived is a no-op
 * (`on_conflict=uuid`, flush.js).
 *
 * What makes it different from a bag or a find is what it *changes*. A new bag
 * adds rows to its views. A check-in also changes an existing row: the
 * bag's own row in `list_apothiki_items` now names a new crate. The mirror's
 * provisional rows can't express that safely. A provisional copy of the bag's
 * row would replace the server copy, and discarding the check-in (or the
 * server refusing it) deletes provisional rows outright, so the bag would
 * disappear from the device until a whole refetch.
 *
 * So the queued check-in projects only rows that are new: its own row, in
 * `edit_checkin` and `list_checkins`. The change to the bag is applied **when
 * `list_apothiki_items` is read** (`overlayPendingCheckins`, called from
 * offlineFallback.js), and is gone the moment the check-in leaves the queue.
 *
 * `apothiki_lookup` (the scan resolver) is not mirrored. It is the same 46k
 * items again plus the crates, about 9 MB, so offline it is answered from the
 * two mirrored views it is made of (`derivedLookupRows`).
 */
import { PENDING_FIELD } from './provisional';

/** The view check-ins are written through. */
export const CHECKIN_VIEW = 'edit_checkin';

/** Answered offline from other views rather than mirrored. */
export const LOOKUP_VIEW = 'apothiki_lookup';

/**
 * A timestamp as milliseconds. The server writes `…+00:00`, the device's
 * `toISOString()` writes `….000Z`, and those don't compare as strings.
 */
const ms = (t) => (t ? Date.parse(t) : Number.NaN);
/** Is `a` strictly later than `b`? Unknown times are never later. */
const later = (a, b) => ms(a) > ms(b);

async function rowByPk(rowStore, view, pk) {
  if (!pk) return null;
  if (rowStore.getRowByPk) return rowStore.getRowByPk(view, pk);
  return (await rowStore.getRows(view)).find((r) => String(r.uuid) === String(pk)) ?? null;
}

function termLabel(termRows, value, type) {
  if (!value) return null;
  for (const row of termRows ?? []) {
    if (type && row.type !== type) continue; // eslint-disable-line no-continue
    const hit = (row.terms ?? []).find((t) => t.value === value);
    if (hit) return hit.label ?? null;
  }
  return null;
}

/** What a queued check-in's rows are made from, from the mirror. */
export async function resolveCheckinLookups(rowStore, payload) {
  return {
    item: await rowByPk(rowStore, 'list_apothiki_items', payload.bag ?? payload.find),
    crate: await rowByPk(rowStore, 'list_crates', payload.crate),
    actor: await rowByPk(rowStore, 'edit_actor', payload.checked_by),
    terms: await rowStore.getRows('list_terms'),
  };
}

/**
 * The provisional rows for a queued check-in: `edit_checkin` (what a POST
 * would return) and `list_checkins` (the history on the crate page and the
 * record's Apothiki sheet). Column for column as api.list_checkins (072, 6e).
 */
export function projectCheckin({ view, payload, createdAt, lookups }) {
  const { item, crate, actor, terms } = lookups;
  const record = {
    uuid: payload.uuid,
    bag: payload.bag ?? null,
    find: payload.find ?? null,
    crate: payload.crate ?? null,
    status: payload.status,
    reason: payload.reason ?? null,
    comment: payload.comment ?? null,
    method: payload.method ?? 'manual',
    checked_at: payload.checked_at ?? createdAt,
    checked_by: payload.checked_by ?? null,
    created_at: payload.created_at ?? createdAt,
    updated_at: payload.updated_at ?? createdAt,
    updated_by: payload.updated_by ?? null,
  };
  const listRow = {
    uuid: record.uuid,
    bag: record.bag,
    find: record.find,
    item: record.bag ?? record.find,
    kind: item?.kind ?? (record.bag ? 'bag' : 'find'),
    item_identifier: item?.identifier ?? null,
    context_text: item?.context_text ?? null,
    crate: record.crate,
    crate_identifier: crate?.identifier ?? null,
    crate_title: crate?.title ?? null,
    location_path: crate?.location_path ?? null,
    status: record.status,
    reason: record.reason,
    reason_text: termLabel(terms, record.reason, 'checkin_reason'),
    comment: record.comment,
    method: record.method,
    checked_at: record.checked_at,
    checked_by: record.checked_by,
    checked_by_text: actor?.name ?? null,
    created_at: record.created_at,
    updated_at: record.updated_at,
    updated_by: record.updated_by,
  };
  return [
    { view, pk: 'uuid', rows: [record] },
    { view: 'list_checkins', pk: 'uuid', rows: [listRow] },
  ];
}

/**
 * The queued check-ins still in the mirror, as `list_checkins` rows. A
 * check-in's record uuid is its own pk, so this is a handful of indexed
 * reads rather than a scan of the history.
 */
export async function pendingCheckins(rowStore) {
  const ids = await rowStore.provisionalRecords();
  const rows = await Promise.all(ids.map((id) => rowByPk(rowStore, 'list_checkins', id)));
  return rows.filter((r) => r && r[PENDING_FIELD] && (r.status === 'present' || r.status === 'absent'));
}

/**
 * `list_apothiki_items` rows as they will be once the queued check-ins
 * arrive: for each item, its newest pending check-in replaces the current
 * one, unless the server already has a later one. Pure.
 *
 * @param {object[]} items Rows of list_apothiki_items from the mirror.
 * @param {object[]} pending Provisional list_checkins rows.
 * @param {Map<string, object>} crates list_crates rows by uuid, for where a crate stands.
 */
export function overlayPendingCheckins(items, pending, crates = new Map()) {
  if (!pending.length) return items;
  const latest = new Map();
  for (const c of pending) {
    const prev = latest.get(c.item);
    if (!prev || later(c.checked_at, prev.checked_at)) latest.set(c.item, c);
  }
  return items.map((item) => {
    const c = latest.get(item.uuid);
    if (!c || later(item.checked_at, c.checked_at)) return item;
    const crate = c.crate ? crates.get(c.crate) : null;
    const present = c.status === 'present';
    return {
      ...item,
      checkin: c.uuid,
      checkin_status: c.status,
      checkin_reason: c.reason ?? null,
      checkin_reason_text: c.reason_text ?? null,
      checkin_comment: c.comment ?? null,
      checkin_method: c.method ?? null,
      checked_at: c.checked_at,
      checked_by: c.checked_by ?? null,
      checked_by_text: c.checked_by_text ?? null,
      first_present_at: item.first_present_at ?? (present ? c.checked_at : null),
      crate: present ? c.crate : null,
      crate_identifier: present ? (crate?.identifier ?? c.crate_identifier ?? null) : null,
      crate_title: present ? (crate?.title ?? c.crate_title ?? null) : null,
      location: present ? (crate?.location ?? null) : null,
      location_path: present ? (crate?.location_path ?? c.location_path ?? null) : null,
      room: present ? (crate?.room ?? null) : null,
      [PENDING_FIELD]: c[PENDING_FIELD],
    };
  });
}

/** `list_apothiki_items` rows from the mirror with the queue laid over them. */
export async function itemsWithPending(rowStore, rows) {
  const pending = await pendingCheckins(rowStore);
  if (!pending.length) return rows;
  const crateIds = [...new Set(pending.map((c) => c.crate).filter(Boolean))];
  const crates = new Map((await Promise.all(crateIds.map((id) => rowByPk(rowStore, 'list_crates', id))))
    .filter(Boolean).map((c) => [c.uuid, c]));
  return overlayPendingCheckins(rows, pending, crates);
}

/** An item row as a row of api.apothiki_lookup (072, 6f). */
export function lookupRowFromItem(item) {
  return {
    uuid: item.uuid,
    kind: item.kind,
    identifier: item.identifier ?? null,
    summary: item.category_text ?? null,
    trench_text: item.trench_text ?? null,
    context_text: item.context_text ?? null,
    date_collected: item.date_collected ?? null,
  };
}

/** A crate row as a row of api.apothiki_lookup. */
export function lookupRowFromCrate(crate) {
  return {
    uuid: crate.uuid,
    kind: 'crate',
    identifier: crate.identifier == null ? null : String(crate.identifier),
    summary: crate.title ?? null,
    trench_text: null,
    context_text: null,
    date_collected: null,
  };
}

/**
 * `apothiki_lookup` rows offline. A scan asks `?uuid=eq.<code>`: that is two
 * indexed reads. Any other query gets the whole union, as the server would.
 *
 * @param {object} rowStore
 * @param {string|null} uuid The pk asked for, or null for the whole view.
 */
export async function derivedLookupRows(rowStore, uuid) {
  if (uuid) {
    const item = await rowByPk(rowStore, 'list_apothiki_items', uuid);
    if (item) return [lookupRowFromItem(item)];
    const crate = await rowByPk(rowStore, 'list_crates', uuid);
    return crate ? [lookupRowFromCrate(crate)] : [];
  }
  return [
    ...(await rowStore.getRows('list_apothiki_items')).map(lookupRowFromItem),
    ...(await rowStore.getRows('list_crates')).map(lookupRowFromCrate),
  ];
}

/**
 * Views that only *count* check-ins: crate and location rows with their bag
 * counts and last check-in. `api.offline_delta` matches the uuid of each
 * changed row against a view's uuid columns. A new check-in's uuid appears
 * in `list_checkins` and `list_apothiki_items` (`checkin`), but in no column
 * of these two, so the delta never reports them changed and their counts
 * would go stale. Both are tiny (tens of rows), so they are refetched whole
 * whenever the check-ins or items changed. That is one request each, and the
 * server function stays as it is.
 */
export const CHECKIN_AGGREGATE_VIEWS = ['list_crates', 'list_locations'];
const CHECKIN_SOURCE_VIEWS = new Set(['list_checkins', 'list_apothiki_items']);

const changedIn = (r) => r.mode === 'whole' || (r.touched?.length ?? 0) > 0 || (r.deleted?.length ?? 0) > 0;

/**
 * An `api.offline_delta` response with the aggregate views upgraded to a
 * whole refetch when check-ins or items changed. Pure.
 *
 * @param {{view_name: string, mode: string, touched?: string[]|null, deleted?: string[]|null}[]} delta
 */
export function withCheckinAggregates(delta) {
  if (!delta.some((r) => CHECKIN_SOURCE_VIEWS.has(r.view_name) && changedIn(r))) return delta;
  return delta.map((r) => (CHECKIN_AGGREGATE_VIEWS.includes(r.view_name)
    ? { ...r, mode: 'whole', touched: null, deleted: null }
    : r));
}
