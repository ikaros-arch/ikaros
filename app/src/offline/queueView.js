/**
 * The outbox as the user sees it (Phase I.2, WP6): what each queued record
 * is, where it is, and what is happening to it.
 *
 * States:
 *  - `waiting`  queued, goes with the next sync;
 *  - `sending`  on its way now;
 *  - `failed`   the server refused it (`lastError` says why) — fix and retry,
 *               or discard;
 *  - `blocked`  waits for a record that failed (or is itself blocked): it is
 *               not sent until that one is fixed (flush.js). `blockedBy` names it.
 */
import { dependsOn } from './offlineWrites';
import { UPLOAD_VIEW } from './uploadQueue';
import { photoSubtypeOfView } from './provisional';
import { kindOfView } from './duplicates';
import { CHECKIN_VIEW } from './apothiki';

const NOUN = { bag: 'Bag', context: 'Context', asu: 'ASU', find: 'Find', photo: 'Photo' };

/** An item's kind: the record kinds, plus photos and their files (WP8). */
function kindOf(item) {
  if (item.view === UPLOAD_VIEW) return 'upload';
  if (photoSubtypeOfView(item.view)) return 'photo';
  if (item.view === CHECKIN_VIEW) return 'checkin';
  return kindOfView(item.view);
}

/** A queued check-in, as the sync queue lists it. */
export function checkinLabel(payload, row) {
  const what = `${(row?.kind ?? (payload?.find ? 'find' : 'bag')) === 'find' ? 'Find' : 'Bag'} ${row?.item_identifier ?? ''}`.trim();
  const where = payload?.status === 'absent'
    ? `absent${row?.reason_text ? ` (${row.reason_text})` : ''}`
    : `crate ${row?.crate_identifier ?? '?'}`;
  return `Check-in: ${what} → ${where}`;
}

const mb = (bytes) => (bytes ? ` (${(bytes / 1048576).toFixed(1)} MB)` : '');

/** The picker view whose label describes a record of each kind (all mirrored, all projected). */
const LABEL_VIEW = {
  bag: 'list_bags_lookup',
  context: 'list_context',
  asu: 'list_context_asu',
  find: 'list_finds_lookup',
};

/** Bag record pages are /Bag/<type>/<uuid>, with Bag.jsx's type minus spaces. */
const BAG_ROUTE_TYPE = {
  pottery: 'Pottery', obsidian: 'Obsidian', bone_animal: 'AnimalBone', bone_human: 'HumanBone',
  fish: 'Fish', shell: 'Shell', flotation: 'Flotation', seeds: 'Seed', charcoal: 'Charcoal',
  micromorphology: 'Micromorphology', residue: 'Residue', radiocarbon: 'Radiocarbon',
  phytolith: 'Phytolith', soil_chemistry: 'SoilChemistry', metal: 'Metal',
};

/** Where a queued record opens, or null. An ASU has no page of its own: its context. */
export function routeFor(item) {
  const { view, uuid, payload } = item;
  switch (kindOfView(view)) {
    case 'context': return `/Context/${uuid}`;
    case 'find': return `/Find/${uuid}`;
    case 'asu': {
      const parent = payload.parent_filldeposit ?? payload.parent_surface ?? payload.parent_section;
      return parent ? `/Context/${parent}` : null;
    }
    case 'bag': {
      const type = BAG_ROUTE_TYPE[view.replace(/^edit_bag_?/, '')];
      return type ? `/Bag/${type}/${uuid}` : null;
    }
    default:
      // A check-in opens the crate it puts the item in (#55).
      if (view === CHECKIN_VIEW && payload?.crate) return `/Apothiki/Crate/${payload.crate}`;
      return null;
  }
}

/** Each item's state, in queue order. Pure. */
export function queueState(items) {
  const unavailable = new Set(items.filter((i) => i.status === 'failed').map((i) => i.uuid));
  return items.map((item) => {
    if (item.status === 'failed') return { ...item, state: 'failed', blockedBy: null };
    const blockedBy = [...unavailable].find((u) => dependsOn(item, u)) ?? null;
    if (blockedBy) {
      unavailable.add(item.uuid);
      return { ...item, state: 'blocked', blockedBy };
    }
    return { ...item, state: item.status === 'sending' ? 'sending' : 'waiting', blockedBy: null };
  });
}

/**
 * The queue, ready to show: state, a label as the pickers show the record
 * (falling back to "Bag 245"), and where it opens.
 */
export async function describeQueue(items, rowStore) {
  const states = queueState(items);
  const labels = new Map();
  for (const item of states) {
    const kind = kindOf(item);
    let label = null;
    if (kind === 'upload') {
      const p = item.payload;
      labels.set(item.uuid, `${p.originalName || p.filename}${mb(p.bytes)}`);
      continue; // eslint-disable-line no-continue
    }
    if (kind === 'photo') {
      const p = item.payload;
      labels.set(item.uuid, `Photo ${p.identifier ?? p.title ?? p.filename ?? ''}`.trim());
      continue; // eslint-disable-line no-continue
    }
    if (kind === 'checkin') {
      // "Check-in: Bag 245 → crate 0001", from its provisional history row.
      // eslint-disable-next-line no-await-in-loop
      const row = rowStore?.getRowByPk ? await rowStore.getRowByPk('list_checkins', item.uuid).catch(() => null) : null;
      labels.set(item.uuid, checkinLabel(item.payload, row));
      continue; // eslint-disable-line no-continue
    }
    if (LABEL_VIEW[kind] && rowStore?.getRowByPk) {
      // eslint-disable-next-line no-await-in-loop
      const row = await rowStore.getRowByPk(LABEL_VIEW[kind], item.uuid).catch(() => null);
      label = row?.label?.trim() || null;
    }
    const id = item.payload.identifier;
    labels.set(item.uuid, label || `${NOUN[kind] ?? item.view} ${id ?? '(no number)'}`);
  }
  return states.map((item) => ({
    ...item,
    kind: kindOf(item),
    label: labels.get(item.uuid),
    route: routeFor(item),
    blockedByLabel: item.blockedBy ? labels.get(item.blockedBy) ?? null : null,
  }));
}

/** Counts for the top bar: everything not yet on the server, and how much of it needs the user. */
export function queueCounts(described) {
  return {
    total: described.length,
    failed: described.filter((i) => i.state === 'failed').length,
    blocked: described.filter((i) => i.state === 'blocked').length,
  };
}
