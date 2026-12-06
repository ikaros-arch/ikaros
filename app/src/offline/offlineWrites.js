/**
 * Writes that stay on the device (Phase I.2, WP3): which requests the outbox
 * takes instead of the network, and what each does to the mirror.
 *
 *  - **Create offline** — a POST to a view that can be created offline, while
 *    offline (or when the POST failed for lack of a connection: replay is
 *    idempotent, so queueing a POST that may have arrived is safe). Queued,
 *    projected into the mirror as provisional rows, and answered with the
 *    record row as PostgREST would with `return=representation`, so the
 *    create forms work unchanged.
 *  - **Edit a pending record** — a PATCH to `?uuid=eq.<id>` of a record that
 *    is still in the outbox. Online too: the server does not have the record
 *    yet, so the edit has to go into the queued create (decision 1).
 *  - **Delete a pending record** — a DELETE of the same: the record is
 *    discarded, queue item and provisional rows both.
 *
 * Anything else returns null and the caller carries on as before: to the
 * network, or offline to `OfflineReadOnlyError`.
 *
 * Creatable offline: bags (WP3), contexts, ASUs and finds (WP4) — the
 * `PROJECTORS` below. Trench and Object are out of v1; photos are WP8;
 * Apothiki check-ins are #55.
 */
import { v4 as uuidv4 } from 'uuid';
import { INITIAL_ASU_PARENT } from 'helpers/initialAsu';
import { BAG_SUBTYPES } from './manifest';
import { kindOfView } from './duplicates';
import { CHECKIN_VIEW, projectCheckin, resolveCheckinLookups } from './apothiki';
import {
  PENDING_FIELD,
  projectBag, resolveBagLookups,
  projectContext, resolveContextLookups,
  projectAsu, resolveAsuLookups,
  projectFind, resolveFindLookups,
  projectPhoto, resolvePhotoLookups,
} from './provisional';
import {
  UPLOAD_VIEW, takeStashedUpload, hasStashedUpload, uploadItemUuid,
} from './uploadQueue';

/** Context record views; NewContext maps grave/fill/deposit types onto filldeposit. */
export const CONTEXT_VIEWS = ['filldeposit', 'cut', 'surface', 'structure', 'section'].map((t) => `edit_context_${t}`);

/** view -> how to turn a payload into provisional rows. */
const bagProjector = { resolve: resolveBagLookups, project: projectBag };
const contextProjector = { resolve: resolveContextLookups, project: projectContext };
const PROJECTORS = {
  ...Object.fromEntries(['edit_bag', ...BAG_SUBTYPES.map((t) => `edit_bag_${t}`)].map((v) => [v, bagProjector])),
  ...Object.fromEntries(CONTEXT_VIEWS.map((v) => [v, contextProjector])),
  edit_context_asu: { resolve: resolveAsuLookups, project: projectAsu },
  edit_find: { resolve: resolveFindLookups, project: projectFind },
  // #55: Apothiki check-ins. Only ever added, so they can always be queued
  // (offline/apothiki.js explains why they project only their own rows).
  [CHECKIN_VIEW]: { resolve: resolveCheckinLookups, project: projectCheckin },
  // WP8: photos. Their file is a separate outbox item (uploadQueue.js).
  ...Object.fromEntries(['field', 'find', 'bag', 'vessel'].map((t) => [
    `edit_photo_${t}`,
    { resolve: (store, payload) => resolvePhotoLookups(store, payload, `edit_photo_${t}`), project: projectPhoto },
  ])),
};

/** Can a record be created offline through this view? */
export function isOfflineCreatable(view) {
  return Boolean(PROJECTORS[view]);
}

/**
 * Could a PATCH to `view` be an edit of a record queued for `queuedView`?
 * The same view, or the parent `edit_bag` for any bag subtype: the bag page's
 * shared sheet saves through `edit_bag`, which on the server updates every
 * subtype's rows (table inheritance). Its columns are a subset of the
 * subtype's, so merging them into the subtype payload is exact.
 */
function editTargets(view, queuedView) {
  return view === queuedView || (view === 'edit_bag' && queuedView.startsWith('edit_bag_'));
}

/**
 * `edit_bag_pottery?uuid=eq.<id>&select=…` -> {view, uuid, uuids}
 * `edit_context_asu?uuid=eq(any).{a,b}&…`  -> {view, uuid: null, uuids: [a, b]}
 * (the second is how a table save deletes rows, `useTableSave`)
 */
export function parseWriteTarget(queryString) {
  const [view, query = ''] = String(queryString).split('?');
  const one = /(?:^|&)uuid=eq\.([^&]+)/.exec(query);
  const many = /(?:^|&)uuid=eq\(any\)\.\{([^}]*)\}/.exec(query);
  const uuid = one ? decodeURIComponent(one[1]) : null;
  const uuids = many
    ? decodeURIComponent(many[1]).split(',').map((u) => u.trim()).filter(Boolean)
    : (uuid ? [uuid] : []);
  return { view, uuid, uuids };
}

/** Columns a table save rewrites on every row, changed or not (useTableSave callers). */
const RESTAMPED = new Set(['updated_at', 'updated_by', 'created_by', 'created_at', 'geom', PENDING_FIELD]);
const norm = (v) => (v === '' || v === undefined ? null : v);

/** Would saving `row` change `existing`? Only the columns the row carries, minus the restamped ones. */
function changes(existing, row) {
  return Object.keys(row).some((k) => !RESTAMPED.has(k) && k in existing
    && JSON.stringify(norm(existing[k])) !== JSON.stringify(norm(row[k])));
}

/** Thrown when an offline table save would change a record that is already on the server. */
export class OfflineSyncedEditError extends Error {
  constructor(uuids) {
    super(`Can't change records that are already synced while offline (${uuids.length}). New and unsynced rows can be saved.`);
    this.name = 'OfflineSyncedEditError';
    this.uuids = uuids;
  }
}

/**
 * A table save offline: every row of the table at once, as one
 * `?on_conflict=uuid` upsert (useTableSave — e.g. the ASUs on a context's
 * page). Each row is sorted out on its own:
 *  - a pending record -> its queued create is updated (decision 1);
 *  - a row the mirror does not have -> created, like any offline create;
 *  - a server record left as it was -> nothing to do (the table sends them all);
 *  - a server record that was changed -> the whole save is refused, before
 *    anything is applied: editing synced records stays online-only.
 * Returns the resulting rows, like `return=representation`.
 */
export async function bulkUpsertOffline({ view, rows, rowStore, outbox }) {
  const plan = [];
  const refused = [];
  for (const row of rows) {
    const withId = row.uuid ? row : { ...row, uuid: uuidv4() };
    // eslint-disable-next-line no-await-in-loop
    if (await outbox.findByUuid(withId.uuid)) { plan.push(['edit', withId]); continue; } // eslint-disable-line no-continue
    // eslint-disable-next-line no-await-in-loop
    const existing = await readRow(rowStore, view, withId.uuid);
    if (!existing) plan.push(['create', withId]);
    else if (changes(existing, withId)) refused.push(withId.uuid);
    else plan.push(['keep', existing]);
  }
  if (refused.length) throw new OfflineSyncedEditError(refused);

  const out = [];
  for (const [action, row] of plan) {
    /* eslint-disable no-await-in-loop */
    if (action === 'keep') out.push(row);
    else if (action === 'create') out.push(...await createOffline({ view, payload: row, rowStore, outbox }));
    else out.push(...await editPending({ view, uuid: row.uuid, patch: row, rowStore, outbox }));
    /* eslint-enable no-await-in-loop */
  }
  return out;
}

/** Write a payload's provisional rows into the mirror. */
async function project({ rowStore, view, payload, createdAt }) {
  const projector = PROJECTORS[view];
  const lookups = await projector.resolve(rowStore, payload);
  const out = projector.project({ view, payload, createdAt, lookups });
  for (const { view: v, pk, rows } of out) {
    // eslint-disable-next-line no-await-in-loop -- a handful of views, one row each
    await rowStore.putProvisional(v, rows, payload.uuid, pk);
  }
}

/**
 * A record row as the record page reads it back: what a POST or PATCH with
 * `return=representation` would have returned.
 */
async function readRow(rowStore, view, uuid) {
  if (rowStore.getRowByPk) return rowStore.getRowByPk(view, uuid);
  return (await rowStore.getRows(view)).find((r) => r.uuid === uuid) ?? null;
}

/**
 * Queue a create and show it. Returns `[row]`, or null if this view can't be
 * created offline.
 *
 * A payload without a uuid gets one here. The create forms generate their
 * own, but the generic "New" (`useCrudActions`) leaves it to the server's
 * default — which offline would leave nothing to address the record by, and
 * replay would then insert a fresh row on every retry.
 */
export async function createOffline({ view, payload, rowStore, outbox }) {
  if (!isOfflineCreatable(view) || !payload || Array.isArray(payload)) return null;
  const uuid = payload.uuid ?? uuidv4();
  // A photo picked offline: its file goes in the queue first, so FIFO
  // uploads it before the row that names it.
  const upload = takeStashedUpload(uuid);
  if (upload) await outbox.enqueue({ view: UPLOAD_VIEW, uuid: uploadItemUuid(uuid), payload: upload });
  const item = await outbox.enqueue({ view, uuid, payload: { ...payload, uuid } });
  await project({ rowStore, view, payload: item.payload, createdAt: item.createdAt });
  return [await readRow(rowStore, view, item.uuid)];
}

/**
 * A queued ASU of `contextUuid` that nothing else points at. Discarding a
 * context takes these with it — its ASU 1, and any others left empty —
 * rather than making the user delete them one by one first (decided
 * 2026-10-11). An ASU with a bag or find in it still stops the discard.
 */
function isAsuOf(item, contextUuid) {
  return item.view === 'edit_context_asu'
    && Object.values(INITIAL_ASU_PARENT).some((col) => item.payload[col] === contextUuid);
}

function isEmptyAsuOf(item, contextUuid, items) {
  return isAsuOf(item, contextUuid)
    && !items.some((j) => j.uuid !== item.uuid && refersTo(j.payload, item.uuid));
}

/**
 * Fold an edit into a pending record and re-project it. Returns `[row]`, or
 * null when the record is not (or no longer) pending — then it is a server
 * record and the edit goes to the network as usual.
 */
export async function editPending({ view, uuid, patch, rowStore, outbox }) {
  const queued = await outbox.findByUuid(uuid);
  if (!queued || !editTargets(view, queued.view)) return null;
  const item = await outbox.mergePayload(uuid, queued.view, patch);
  if (!item) return null; // sent while we waited for it
  await project({ rowStore, view: item.view, payload: item.payload, createdAt: item.createdAt });
  // Read back through the view the edit targeted (a subtype, or edit_bag).
  return [await readRow(rowStore, view, uuid)];
}

/** Does this payload point at `uuid` — in any field, or inside an array field? */
export function refersTo(payload, uuid) {
  return Object.entries(payload ?? {}).some(([key, v]) => key !== 'uuid'
    && (v === uuid || (Array.isArray(v) && v.includes(uuid))));
}

/**
 * Must `item` wait for the queued record `uuid`? When it points at it, and —
 * WP8 — when `uuid` is the item's own photo file: a photo row names a file
 * that has to reach the server first.
 */
export function dependsOn(item, uuid) {
  // A file depends on nothing; its payload names its photo (`photoUuid`), but
  // the file is what the photo waits for, not the other way round.
  if (item.view === UPLOAD_VIEW) return false;
  return refersTo(item.payload, uuid) || uuid === uploadItemUuid(item.uuid);
}

/** Thrown when discarding a record that other queued records point at. */
const NOUN = { bag: 'bag', context: 'context', asu: 'ASU', find: 'find' };
const nameOf = (item) => `${NOUN[kindOfView(item.view)] ?? 'record'} ${item.payload?.identifier ?? ''}`.trim();

export class PendingDependentsError extends Error {
  /**
   * @param {object[]} dependents  what stops the discard
   * @param {Map<string, object>} [via]  dependent uuid -> the ASU it is in, when
   *   that ASU would otherwise have gone with its context
   */
  constructor(dependents, via = new Map()) {
    const names = dependents.map((d) => (via.has(d.uuid) ? `${nameOf(d)} (in ${nameOf(via.get(d.uuid))})` : nameOf(d)));
    super(`Other records not yet synced belong to this one (${dependents.length}): ${names.join(', ')}. `
      + 'Delete or move those first.');
    this.name = 'PendingDependentsError';
    this.dependents = dependents;
  }
}

/**
 * Drop a pending record entirely. Returns `[row as it was]`, or null if it
 * was not pending. Refused while queued records point at it — a bag in a
 * context that never reaches the server would fail on replay, orphaned.
 */
export async function discardPending({ uuid, rowStore, outbox, removeUploadFile = async () => {} }) {
  const items = await outbox.list();
  // A photo's file goes with its row; the device copy is deleted (WP8).
  const fileItem = items.find((i) => i.uuid === uploadItemUuid(uuid));
  // A context's empty ASUs go with it; anything else that belongs to it —
  // or an ASU with something in it — stops the discard.
  const emptyAsus = items.filter((i) => isEmptyAsuOf(i, uuid, items));
  const direct = items.filter((i) => i.uuid !== uuid && dependsOn(i, uuid) && !emptyAsus.includes(i));
  if (direct.length) {
    // An ASU of this context goes with it anyway, so it is not what is in
    // the way: what is *in* it is. Name those instead (user, 2026-10-11).
    const via = new Map();
    const blockers = direct.flatMap((d) => {
      if (!isAsuOf(d, uuid)) return [d];
      const inside = items.filter((j) => j.uuid !== d.uuid && refersTo(j.payload, d.uuid));
      for (const j of inside) via.set(j.uuid, d);
      return inside;
    });
    throw new PendingDependentsError(blockers, via);
  }
  for (const asu of emptyAsus) {
    // eslint-disable-next-line no-await-in-loop
    await outbox.discard(asu.uuid);
    // eslint-disable-next-line no-await-in-loop
    await rowStore.deleteProvisional(asu.uuid);
  }
  const item = await outbox.discard(uuid);
  if (!item) return null;
  await rowStore.deleteProvisional(uuid);
  if (fileItem) {
    await outbox.discard(fileItem.uuid);
    await removeUploadFile(fileItem.payload);
  }
  // Discarding a file item itself (its row is gone already, or refused above).
  if (item.view === UPLOAD_VIEW) await removeUploadFile(item.payload);
  return [item.payload];
}

/**
 * The one entry point for `services/query.jsx`. Returns the response data
 * when the write was handled on the device, or null to let the caller send
 * it to the network (online) or refuse it (offline).
 *
 * @param {{offline: boolean, rowStore: object, outbox: object}} ctx
 */
export async function routeWrite(method, queryString, body, { offline, rowStore, outbox, removeUploadFile }) {
  const m = String(method).toLowerCase();
  const { view, uuid, uuids } = parseWriteTarget(queryString);

  if (m === 'post') {
    // A photo whose file is only on this device must go through the queue
    // even online: saving the row first would name a file the server lacks.
    if (!offline && !(body?.uuid && hasStashedUpload(body.uuid))) return null;
    if (Array.isArray(body)) {
      return isOfflineCreatable(view) ? bulkUpsertOffline({ view, rows: body, rowStore, outbox }) : null;
    }
    return createOffline({ view, payload: body, rowStore, outbox });
  }
  if (m === 'delete' && uuids.length > 1) return deleteMany({ uuids, offline, rowStore, outbox, removeUploadFile });
  if (!uuid || (m !== 'patch' && m !== 'delete')) return null;
  // Cheap when nothing is queued: one indexed lookup on a tiny table.
  if (!(await outbox.findByUuid(uuid))) return null;
  if (m === 'patch') return editPending({ view, uuid, patch: body, rowStore, outbox });
  return discardPending({ uuid, rowStore, outbox, removeUploadFile });
}

/**
 * A table save's delete of several rows (`uuid=eq(any).{…}`). Pending ones
 * are discarded here. Offline, any synced one in the set refuses the whole
 * delete (null -> read-only). Online, the synced ones are left to the server:
 * the request goes on (null), and it no longer finds the discarded ones.
 */
async function deleteMany({ uuids, offline, rowStore, outbox, removeUploadFile }) {
  const pending = [];
  for (const u of uuids) {
    // eslint-disable-next-line no-await-in-loop
    if (await outbox.findByUuid(u)) pending.push(u);
  }
  if (!pending.length) return null;
  if (offline && pending.length < uuids.length) return null;
  const out = [];
  for (const u of pending) {
    // eslint-disable-next-line no-await-in-loop
    out.push(...(await discardPending({ uuid: u, rowStore, outbox, removeUploadFile }) ?? []));
  }
  return pending.length === uuids.length ? out : null;
}
