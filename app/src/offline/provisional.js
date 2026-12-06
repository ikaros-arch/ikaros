/**
 * Provisional rows (Phase I.2, WP2): what a record created offline looks
 * like in the mirror until the server's own rows replace it.
 *
 * A create form POSTs one payload to one `edit_*` view, but the app reads
 * that record back through several views — its record page, the lists, the
 * pickers. So the payload is *projected* into a row for each of those views,
 * filled with what is known (decided 2026-10-10: show the known fields, mark
 * the record pending). Labels the server would join in (`trench_text`,
 * `bag_category_text`, …) are looked up in the mirror; anything that can't be
 * is left null rather than guessed.
 *
 * Every provisional row carries `_pending: <record uuid>`. The row store sets
 * it (`putProvisional`) and uses it: whole-view replaces keep these rows, and
 * discarding a record removes them all. The server's row for the same pk
 * replaces a provisional one, which is how the mark clears itself after sync.
 *
 * This module is pure apart from `resolveBagLookups`, which reads the mirror
 * it is handed, and imports nothing from the offline stores (they import it).
 */

/** The field marking a provisional row. Its value is the record's uuid. */
export const PENDING_FIELD = '_pending';

/**
 * A request body without the provisional mark. A record page loads its row
 * into the form and saves the whole row back (`useCrudActions`), so without
 * this a provisional row's `_pending` would go to PostgREST as a column that
 * does not exist (PGRST204), or into a queued payload.
 */
export function stripPending(body) {
  // A table save (useTableSave) posts every row of the table at once.
  if (Array.isArray(body)) return body.some((r) => r && typeof r === 'object' && PENDING_FIELD in r) ? body.map(stripPending) : body;
  if (!body || typeof body !== 'object' || !(PENDING_FIELD in body)) return body;
  const { [PENDING_FIELD]: _drop, ...rest } = body;
  return rest;
}

/** A term's label by its uuid, from the `list_terms` rows (`{type, terms: [...]}`). */
function termLabel(termRows, value, type) {
  if (!value) return null;
  for (const row of termRows ?? []) {
    if (type && row.type !== type) continue; // eslint-disable-line no-continue
    const hit = (row.terms ?? []).find((t) => t.value === value);
    if (hit) return hit.label ?? null;
  }
  return null;
}

/** `null` stays `null`; anything else becomes the string the server returns for a varchar. */
const asText = (v) => (v === null || v === undefined || v === '' ? null : String(v));

/** One mirrored row by its pk, or null. */
async function rowByPk(rowStore, view, pk, pkColumn = 'uuid') {
  if (!pk) return null;
  if (rowStore.getRowByPk) return rowStore.getRowByPk(view, pk);
  return (await rowStore.getRows(view)).find((r) => String(r[pkColumn]) === String(pk)) ?? null;
}

/**
 * A bag's or find's row in `list_apothiki_items` (#55), so a record created
 * offline can be checked into a crate the same day, before it syncs. It is
 * a new row (its pk is the new record's), so it is safe as a provisional one;
 * a queued check-in of it then lays over it like any other (offline/apothiki.js).
 * Column for column as apothiki.item (072), with no check-in yet.
 */
function apothikiItemRow(kind, payload, { trench, trenchId, contextId, asuId, categoryText }) {
  return {
    uuid: payload.uuid,
    kind,
    identifier: asText(payload.identifier),
    category_text: categoryText ?? null,
    trench: payload.trench ?? null,
    trench_text: trench?.title ?? null,
    // concat(tr.identifier, ' ', ct.identifier, '⚹' || asu.identifier)
    context_text: `${trenchId ?? ''} ${contextId ?? ''}${asuId != null ? `⚹${asuId}` : ''}`,
    date_collected: payload.date_collected ?? null,
    project_uuid: trench?.project_uuid ?? null,
    area_uuid: trench?.area ?? null,
    checkin: null,
    checkin_status: null,
    checkin_reason: null,
    checkin_reason_text: null,
    checkin_comment: null,
    checkin_method: null,
    checked_at: null,
    checked_by: null,
    checked_by_text: null,
    first_present_at: null,
    crate: null,
    crate_identifier: null,
    crate_title: null,
    location: null,
    location_path: null,
    room: null,
  };
}

/**
 * Look up, in the mirror, what a bag's labels are made from. Finds hang off
 * an ASU in the same way, so they use this too.
 * @returns {Promise<{trench: object|null, asu: object|null, asuRecord: object|null, terms: object[]}>}
 */
export async function resolveBagLookups(rowStore, payload) {
  const byPk = (view, pk, pkColumn) => rowByPk(rowStore, view, pk, pkColumn);
  return {
    trench: await byPk('list_trenches', payload.trench, 'uuid'),
    // Context number and uuid come from the picker view; the ASU's own
    // number from its record, because the picker only has it as "⚹ 3".
    asu: await byPk('list_context_asu', payload.asu, 'value'),
    asuRecord: await byPk('edit_context_asu', payload.asu, 'uuid'),
    terms: await rowStore.getRows('list_terms'),
  };
}

/**
 * The provisional rows for a bag created offline.
 *
 * Mirrors the server's definitions of `api.list_bags` and
 * `api.list_bags_lookup` (checked 2026-10-11), as far as the mirror allows:
 *  - `phase_text` is `vocab.chronology.period_abbrev`, which no mirrored view
 *    exposes (`list_phases` has only `label`), so it stays null. The form
 *    does not set a phase anyway.
 *  - `list_bags_lookup`'s "(origin)" suffix follows the view as fixed by
 *    migration 067. Before 067 the server's join was mistyped and the suffix
 *    never appeared, so until it is applied a pending bag *with an origin*
 *    shows a suffix its server row will not have.
 *
 * @param {{view: string, payload: object, createdAt: string,
 *   lookups: {trench: object|null, asu: object|null, asuRecord: object|null, terms: object[]}}} args
 *   `view` is the `edit_bag_*` view the form posted to.
 * @returns {{view: string, pk: string, rows: object[]}[]}
 */
export function projectBag({ view, payload, createdAt, lookups }) {
  const { trench, asu, asuRecord, terms } = lookups;
  const identifier = asText(payload.identifier);
  const trenchId = trench?.identifier ?? null;
  const contextId = asu?.context_label ?? null;
  const asuId = asuRecord?.identifier ?? null;

  const record = {
    ...payload,
    identifier,
    created_at: payload.created_at ?? createdAt,
    updated_at: payload.updated_at ?? createdAt,
  };

  const listRow = {
    uuid: payload.uuid,
    trench_text: trench?.title ?? null,
    trench: payload.trench ?? null,
    // concat() in the view: null parts drop out, the separators stay.
    context_text: `${trenchId ?? ''} ${contextId ?? ''}${asuId != null ? `⚹${asuId}` : ''}`,
    asu: payload.asu ?? null,
    context: asu?.context ?? null,
    identifier,
    parent_bag: payload.parent_bag ?? null,
    bag_category: payload.bag_category ?? null,
    bag_category_text: termLabel(terms, payload.bag_category, 'bag_category'),
    bag_origin: payload.bag_origin ?? null,
    bag_origin_text: termLabel(terms, payload.bag_origin),
    object_count: payload.object_count ?? null,
    date_collected: payload.date_collected ?? null,
    phase: payload.phase ?? null,
    phase_text: null,
    status: termLabel(terms, payload.status),
    created_at: record.created_at,
    updated_at: record.updated_at,
    updated_by: payload.updated_by ?? null,
    project_uuid: trench?.project_uuid ?? null,
    area_uuid: trench?.area ?? null,
    context_identifier: contextId,
  };

  // 'Bag ' || identifier, then ' - ' || trench || ' ' || context || '⚹' || asu,
  // then ' (' || origin || ')' — SQL's || makes a whole part null if any
  // piece of it is, and concat() drops null parts.
  const where = trenchId != null && contextId != null && asuId != null
    ? ` - ${trenchId} ${contextId}⚹${asuId}`
    : '';
  const originLabel = termLabel(terms, payload.bag_origin);
  const lookupRow = {
    value: payload.uuid,
    label: `${identifier != null ? `Bag ${identifier}` : ''}${where}${originLabel != null ? ` (${originLabel})` : ''}`,
    object_category: termLabel(terms, payload.bag_category, 'bag_category'),
  };

  // The record page reads the subtype view it was posted to; `edit_bag`
  // (over prod.bag_parent) also returns every subtype's rows server-side.
  const recordViews = [...new Set([view, 'edit_bag'])];
  return [
    ...recordViews.map((v) => ({ view: v, pk: 'uuid', rows: [record] })),
    { view: 'list_bags', pk: 'uuid', rows: [listRow] },
    { view: 'list_bags_lookup', pk: 'value', rows: [lookupRow] },
    {
      view: 'list_apothiki_items',
      pk: 'uuid',
      rows: [apothikiItemRow('bag', payload, {
        trench, trenchId, contextId, asuId, categoryText: termLabel(terms, payload.bag_category, 'bag_category'),
      })],
    },
  ];
}

// ---------------------------------------------------------------------------
// Phase I.2, WP4: contexts, ASUs and finds. Same rules as bags: mirror the
// server's view definitions (checked against real rows, 2026-10-11), fill in
// what the mirror can answer, leave the rest null.

/** Where an ASU's parent context is: exactly one of these is set. */
const ASU_PARENT_COLUMNS = ['parent_filldeposit', 'parent_surface', 'parent_section'];

/** @returns {Promise<{trench: object|null, area: object|null, terms: object[]}>} */
export async function resolveContextLookups(rowStore, payload) {
  const trench = await rowByPk(rowStore, 'list_trenches', payload.trench);
  return {
    trench,
    area: await rowByPk(rowStore, 'list_areas', trench?.area),
    terms: await rowStore.getRows('list_terms'),
  };
}

/**
 * The provisional rows for a context created offline: its record view,
 * `list_context_parent` (the context list, and what `/Context/<uuid>` reads
 * to find the record's type) and `list_context` (the context picker).
 * `geom_contexts` is not one of them: it is built from `prod.geometry`, which
 * creating a context does not write.
 */
export function projectContext({ view, payload, createdAt, lookups }) {
  const { trench, area, terms } = lookups;
  const record = {
    ...payload,
    created_at: payload.created_at ?? createdAt,
    updated_at: payload.updated_at ?? createdAt,
  };
  const typeLabel = termLabel(terms, payload.context_type);
  const listRow = {
    uuid: payload.uuid,
    trench: trench?.identifier ?? null,
    area: trench?.area ?? null,
    identifier: payload.identifier ?? null,
    context_type: typeLabel,
    title: payload.title ?? null,
    context_shape: termLabel(terms, payload.context_shape),
    status: termLabel(terms, payload.status),
    created_at: record.created_at,
    updated_at: record.updated_at,
    updated_by: payload.updated_by ?? null,
    geom: payload.geom ?? null,
    trench_uuid: payload.trench ?? null,
    project_uuid: trench?.project_uuid ?? null,
  };
  // concat(tr.identifier, ' ', cp.identifier, ' (', ct.label, ' )')
  const pickerRow = {
    value: payload.uuid,
    label: `${trench?.identifier ?? ''} ${payload.identifier ?? ''} (${typeLabel ?? ''} )`,
    trench: payload.trench ?? null,
    trench_text: trench?.title ?? null,
    area: trench?.area ?? null,
    area_text: area?.title ?? null,
    project_uuid: trench?.project_uuid ?? null,
  };
  return [
    { view, pk: 'uuid', rows: [record] },
    { view: 'list_context_parent', pk: 'uuid', rows: [listRow] },
    { view: 'list_context', pk: 'value', rows: [pickerRow] },
  ];
}

/** @returns {Promise<{context: object|null, trench: object|null, terms: object[]}>} */
export async function resolveAsuLookups(rowStore, payload) {
  const parentUuid = ASU_PARENT_COLUMNS.map((c) => payload[c]).find(Boolean);
  // list_context_parent has the parent's number, type label and trench; the
  // trench's own identifier and title come from list_trenches.
  const context = await rowByPk(rowStore, 'list_context_parent', parentUuid);
  return {
    context,
    trench: await rowByPk(rowStore, 'list_trenches', context?.trench_uuid),
    terms: await rowStore.getRows('list_terms'),
  };
}

/**
 * The provisional rows for an ASU created offline: `edit_context_asu` (its
 * record, and what a context's ASU sheet lists) and `list_context_asu` (the
 * ASU picker the bag and find forms use).
 */
export function projectAsu({ view, payload, createdAt, lookups }) {
  const { context, trench, terms } = lookups;
  const record = {
    ...payload,
    identifier: asText(payload.identifier),
    created_at: payload.created_at ?? createdAt,
    updated_at: payload.updated_at ?? createdAt,
  };
  const id = record.identifier;
  const parentUuid = ASU_PARENT_COLUMNS.map((c) => payload[c]).find(Boolean) ?? null;
  const contextType = context?.context_type ?? null;
  const pickerRow = {
    value: payload.uuid,
    // concat(tr.identifier, ' ', cp.identifier, '⚹', asu.identifier, ' (' || ct.label || ')')
    label: `${trench?.identifier ?? ''} ${context?.identifier ?? ''}⚹${id ?? ''}${contextType != null ? ` (${contextType})` : ''}`,
    asu_label: id != null ? `⚹ ${id}` : null,
    asu_type: termLabel(terms, payload.type),
    context_label: context?.identifier ?? null,
    context: parentUuid,
    context_type: contextType,
    trench: context?.trench_uuid ?? null,
    trench_name: trench?.title ?? null,
    parent_filldeposit: payload.parent_filldeposit ?? null,
    parent_surface: payload.parent_surface ?? null,
    parent_section: payload.parent_section ?? null,
    project_uuid: context?.project_uuid ?? null,
    area_uuid: context?.area ?? null,
  };
  return [
    { view, pk: 'uuid', rows: [record] },
    { view: 'list_context_asu', pk: 'value', rows: [pickerRow] },
  ];
}

export const resolveFindLookups = resolveBagLookups;

/**
 * The provisional rows for a find created offline: `edit_find`, `list_finds`
 * and `list_finds_lookup`. Not reproducible, so null: `phase`
 * (`period_abbrev`, as for bags) and `geom_4326` (a reprojection the device
 * does not do) — so a new find's marker is missing from the offline map
 * until it syncs, though its record keeps the geometry.
 */
export function projectFind({ view, payload, createdAt, lookups }) {
  const { trench, asu, asuRecord, terms } = lookups;
  const identifier = asText(payload.identifier);
  const trenchId = trench?.identifier ?? null;
  const contextId = asu?.context_label ?? null;
  const asuId = asuRecord?.identifier ?? null;
  const record = {
    ...payload,
    identifier,
    created_at: payload.created_at ?? createdAt,
    updated_at: payload.updated_at ?? createdAt,
  };
  // concat(tr.identifier, ' ', ct.identifier, '⚹' || asu.identifier)
  const where = `${trenchId ?? ''} ${contextId ?? ''}${asuId != null ? `⚹${asuId}` : ''}`;
  const category = termLabel(terms, payload.artefact_category);
  const listRow = {
    uuid: payload.uuid,
    trench: trench?.title ?? null,
    trench_uuid: payload.trench ?? null,
    context: where,
    identifier,
    context_uuid: asu?.context ?? null,
    artefact_category: category,
    origin: termLabel(terms, payload.origin),
    phase: null,
    status: termLabel(terms, payload.status),
    specialist_evaluation: payload.specialist_evaluation ?? null,
    date_collected: payload.date_collected ?? null,
    created_by: payload.created_by ?? null,
    created_at: record.created_at,
    updated_at: record.updated_at,
    updated_by: payload.updated_by ?? null,
    geom: payload.geom ?? null,
    geom_4326: null,
    project_uuid: trench?.project_uuid ?? null,
    area_uuid: trench?.area ?? null,
  };
  // concat('SF ' || identifier, ' - ' || NULLIF(<where>, ' '), ' (' || category || ')')
  const lookupRow = {
    value: payload.uuid,
    label: `${identifier != null ? `SF ${identifier}` : ''}${where !== ' ' ? ` - ${where}` : ''}${category != null ? ` (${category})` : ''}`,
    trench_uuid: payload.trench ?? null,
    project_uuid: trench?.project_uuid ?? null,
    area_uuid: trench?.area ?? null,
  };
  return [
    { view, pk: 'uuid', rows: [record] },
    { view: 'list_finds', pk: 'uuid', rows: [listRow] },
    { view: 'list_finds_lookup', pk: 'value', rows: [lookupRow] },
    {
      view: 'list_apothiki_items',
      pk: 'uuid',
      rows: [apothikiItemRow('find', payload, { trench, trenchId, contextId, asuId, categoryText: category })],
    },
  ];
}

// ---------------------------------------------------------------------------
// Phase I.2, WP8: photos. The four `list_photo_<subtype>` views feed every
// photo sheet; a photo saved offline appears there with what is known, its
// image shown from the device until uploaded (uploadQueue.js).

const PHOTO_PARENT = { bag: 'bag', find: 'artefact', vessel: 'vessel' };

/** Which photo subtype an `edit_photo_*` view writes, or null. */
export function photoSubtypeOfView(view) {
  const m = /^edit_photo_(field|find|bag|vessel)$/.exec(view ?? '');
  return m ? m[1] : null;
}

const firstOf = (v) => (Array.isArray(v) ? v[0] : v) ?? null;

/** What a photo's labels are made from: its parent record, its trench and ASU, terms, actors. */
export async function resolvePhotoLookups(rowStore, payload, view) {
  const subtype = photoSubtypeOfView(view);
  const terms = await rowStore.getRows('list_terms');
  const photographer = await rowByPk(rowStore, 'edit_actor', payload.photographer);
  let parent = null;
  if (subtype === 'bag') parent = await rowByPk(rowStore, 'list_bags', payload.bag);
  if (subtype === 'find') parent = await rowByPk(rowStore, 'edit_find', payload.artefact);
  if (subtype === 'vessel') parent = await rowByPk(rowStore, 'list_vessels', payload.vessel);
  // A field photo hangs off contexts/ASUs/finds directly; label it by the first of each.
  const contextUuid = subtype === 'field' ? firstOf(payload.parent_context) : parent?.context ?? null;
  const asuUuid = subtype === 'field' ? firstOf(payload.parent_asu) : parent?.asu ?? null;
  const context = await rowByPk(rowStore, 'list_context_parent', contextUuid);
  const asu = await rowByPk(rowStore, 'list_context_asu', asuUuid, 'value');
  const trenchUuid = parent?.trench ?? parent?.trench_uuid ?? context?.trench_uuid ?? null;
  const trench = await rowByPk(rowStore, 'list_trenches', trenchUuid);
  return { subtype, terms, photographer, parent, context, asu, trench };
}

/**
 * The provisional rows for a photo saved offline: its record row
 * (`edit_photo_<subtype>`, the Media page) and its `list_photo_<subtype>`
 * row (the photo sheets).
 * Known fields only: the record's own columns, its parent links, the media
 * type and photographer names, trench and ASU labels. `phase_text` stays
 * null (`period_abbrev`, as for bags).
 */
export function projectPhoto({ view, payload, createdAt, lookups }) {
  const { subtype, terms, photographer, parent, asu, trench } = lookups;
  const base = {
    uuid: payload.uuid,
    identifier: payload.identifier ?? null,
    title: payload.title ?? null,
    filename: payload.filename ?? null,
    media_type: payload.media_type ?? null,
    media_type_text: termLabel(terms, payload.media_type),
    description: payload.description ?? null,
    phase: payload.phase ?? null,
    phase_text: null,
    status: termLabel(terms, payload.status),
    geom: payload.geom ?? null,
    created_at: payload.created_at ?? createdAt,
    updated_at: payload.updated_at ?? createdAt,
    updated_by: payload.updated_by ?? null,
    photographer: payload.photographer ?? null,
    photographer_text: photographer?.name ?? null,
    position: payload.position ?? null,
    rotation: payload.rotation ?? null,
    crop: payload.crop ?? null,
    annotations: payload.annotations ?? null,
  };
  const trenchText = trench?.identifier ?? null;
  // list_photo_bag/find: with an ASU, "B4 12⚹1 (Fill)" — the ASU picker's label.
  const asuText = asu?.label ?? null;
  let row;
  if (subtype === 'bag' || subtype === 'find') {
    row = {
      ...base,
      ...(subtype === 'bag'
        ? { bag: payload.bag ?? null, recorded_at: payload.recorded_at ?? null }
        : { find: payload.artefact ?? null, camera: payload.camera ?? null, camera_text: null }),
      trench: parent?.trench ?? null,
      asu: parent?.asu ?? null,
      context: parent?.context ?? asu?.context ?? null,
      trench_text: trenchText,
      asu_text: asuText,
    };
  } else if (subtype === 'vessel') {
    row = {
      ...base,
      vessel: payload.vessel ?? null,
      vessel_text: parent?.identifier ?? null,
      vessel_category: parent?.vessel_category ?? null,
      vessel_category_text: termLabel(terms, parent?.vessel_category),
      trench: parent?.trench ?? null,
      recorded_at: payload.recorded_at ?? null,
      trench_text: trenchText,
    };
  } else {
    row = {
      ...base,
      parent_context: payload.parent_context ?? null,
      parent_asu: payload.parent_asu ?? null,
      parent_find: payload.parent_find ?? null,
      trenches: trench ? [trench.uuid] : [],
      context_ids: [],
      find_ids: [],
      trench_text: trenchText,
      asu_text: asuText,
    };
  }
  const record = { ...payload, created_at: base.created_at, updated_at: base.updated_at };
  return [
    { view, pk: 'uuid', rows: [record] },
    { view: `list_photo_${subtype}`, pk: 'uuid', rows: [row] },
  ];
}
