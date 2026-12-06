/**
 * Apothiki check-in logic (#55): turning scans into check-ins, building the
 * rows POSTed to api.edit_checkin, and summarising a day's bag check.
 *
 * Everything here is pure. The camera, the PostgREST lookup, the clock and
 * the UUID generator are the caller's business and arrive as arguments, so
 * the rules can be tested without a DOM, a camera or a network — the same
 * split as helpers/label.js.
 *
 * Data shapes come from migration 072:
 *   - a *lookup row* is one row of api.apothiki_lookup:
 *       { uuid, kind: 'bag'|'find'|'crate', identifier, summary,
 *         trench_text, context_text, date_collected }
 *   - an *item row* is one row of api.list_apothiki_items (bags and finds
 *     with their latest check-in: checkin_status, crate, checked_at, …).
 *
 * The rules mirror the table's CHECK constraints (present ⇔ crate set,
 * reason only when absent, exactly one of bag/find), so a bad row is caught
 * here with a clear message instead of as a 400 from PostgREST mid-batch.
 */

import { linkBasePath } from 'helpers/recordRoutes';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Kinds that can be checked into a crate. */
export const ITEM_KINDS = new Set(['bag', 'find']);

/** check-in `method` values (CHECK constraint on apothiki.checkin). */
export const CHECKIN_METHODS = new Set(['scan', 'manual', 'bulk']);

/**
 * How long the same code is ignored after it was scanned. A camera reports
 * the QR it is pointed at on every frame, so without this one bag held in
 * front of the lens for a second would log as a stream of duplicates.
 */
export const REPEAT_WINDOW_MS = 2000;

/**
 * The record UUID in a scanned code, lower-cased, or null.
 *
 * Accepts what the scanners actually produce: a bare UUID (the labels'
 * QR payload), the same with the trailing Enter/Tab a keyboard-style
 * handheld scanner appends, or a URL that contains one. When a string holds
 * several UUIDs — a record URL can carry a project or parent UUID earlier in
 * the path — the **last** one is the record.
 *
 * @param {unknown} raw
 * @returns {string|null}
 */
export function parseScan(raw) {
  if (raw === null || raw === undefined) return null;
  const matches = String(raw).match(UUID_RE);
  return matches ? matches[matches.length - 1].toLowerCase() : null;
}

/** Initial scan-session state. `checkDate` is the day being checked (ISO), or null. */
export function initialScanState(checkDate = null) {
  return { targetCrate: null, checkDate, entries: [], lastScan: null, seq: 0 };
}

/**
 * Scan session as a reducer: scanning a crate's QR makes it the target,
 * scanning a bag or find then queues a check-in into it. Each scan adds an
 * entry with an `outcome` the UI turns into a sound and a colour:
 *
 *   'crate'     target crate set
 *   'queued'    check-in queued into the target crate
 *   'moved'     queued, and this session had already put it in another crate
 *   'duplicate' already queued into this crate in this session — no new row
 *   'no-crate'  an item scanned before any crate — nothing queued
 *   'unknown'   the code is no bag, find or crate we know
 *
 * An item from another day than `checkDate` is still queued — the bag is in
 * front of the manager, and refusing it helps nobody — but flagged `offDay`.
 *
 * Events:
 *   { type: 'scanned', uuid, lookup, at }   lookup = lookup row or null; at = ms
 *   { type: 'setCrate', crate }             crate = lookup row of kind 'crate', or null
 *   { type: 'sent', ids }                   those entries' check-ins were saved
 *   { type: 'failed', ids, error }          saving them failed; they stay pending
 *   { type: 'setCheckDate', checkDate }     another day; crate and entries kept
 *   { type: 'reset' }
 *
 * Every entry has its own `id`. Saves are reported by entry, not by item:
 * a bag moved again while its first check-in is still being saved has two
 * entries, and the first save's "sent" must not mark the second as sent.
 *
 * @param {ReturnType<typeof initialScanState>} state
 * @param {object} event
 */
export function scanReducer(state, event) {
  switch (event.type) {
    case 'scanned':
      return reduceScan(state, event);
    case 'setCrate':
      return { ...state, targetCrate: event.crate ?? null };
    case 'sent':
      return markSend(state, event.ids, 'sent', null);
    case 'failed':
      return markSend(state, event.ids, 'failed', event.error ?? 'failed');
    case 'setCheckDate':
      return { ...state, checkDate: event.checkDate ?? null };
    case 'reset':
      return initialScanState(state.checkDate);
    default:
      return state;
  }
}

function reduceScan(state, { uuid, lookup, at }) {
  const last = state.lastScan;
  if (last && last.uuid === uuid && at - last.at < REPEAT_WINDOW_MS) {
    // The same code still in front of the camera: keep the window sliding,
    // so a bag held there for five seconds is still one scan.
    return { ...state, lastScan: { uuid, at } };
  }
  const next = { ...state, lastScan: { uuid, at } };
  const base = {
    uuid,
    kind: lookup?.kind ?? null,
    identifier: lookup?.identifier ?? null,
    summary: lookup?.summary ?? null,
    contextText: lookup?.context_text ?? null,
    at,
  };

  if (!lookup) return withEntry(next, { ...base, outcome: 'unknown' });

  if (lookup.kind === 'crate') {
    return withEntry({ ...next, targetCrate: lookup }, { ...base, outcome: 'crate' });
  }

  if (!state.targetCrate) return withEntry(next, { ...base, outcome: 'no-crate' });

  const crate = state.targetCrate.uuid;
  const earlier = latestQueued(state.entries, uuid);
  if (earlier && earlier.crate === crate) {
    return withEntry(next, { ...base, crate, outcome: 'duplicate' });
  }
  const offDay = Boolean(state.checkDate && lookup.date_collected && lookup.date_collected !== state.checkDate);
  return withEntry(next, {
    ...base,
    crate,
    outcome: earlier ? 'moved' : 'queued',
    offDay,
    sendState: 'pending',
    error: null,
  });
}

const QUEUING = new Set(['queued', 'moved']);

function latestQueued(entries, uuid) {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].uuid === uuid && QUEUING.has(entries[i].outcome)) return entries[i];
  }
  return null;
}

function withEntry(state, entry) {
  const seq = state.seq + 1;
  return { ...state, seq, entries: [...state.entries, { ...entry, id: seq }] };
}

function markSend(state, ids, sendState, error) {
  const set = new Set(ids);
  return {
    ...state,
    entries: state.entries.map((e) => (QUEUING.has(e.outcome) && e.sendState !== 'sent' && set.has(e.id)
      ? { ...e, sendState, error }
      : e)),
  };
}

/**
 * Entries whose check-in still has to be saved: queued or moved, and not yet
 * sent (pending, or failed and due a retry). If the session moved an item
 * twice before saving, only its latest entry counts — saving both would
 * write a pointless intermediate crate.
 *
 * @param {ReturnType<typeof initialScanState>} state
 */
export function pendingEntries(state) {
  const latest = new Map();
  for (const e of state.entries) {
    if (QUEUING.has(e.outcome)) latest.set(e.uuid, e);
  }
  return [...latest.values()].filter((e) => e.sendState !== 'sent');
}

/**
 * Rows for one POST to api.edit_checkin (PostgREST takes a JSON array).
 *
 * @param {Array<{uuid: string, kind: string}>} items Bags/finds to check in.
 * @param {object} opts
 * @param {'present'|'absent'} opts.status
 * @param {string|null} [opts.crate] Required for present, must be empty for absent.
 * @param {string|null} [opts.reason] checkin_reason term — absent only.
 * @param {string|null} [opts.comment]
 * @param {'scan'|'manual'|'bulk'} opts.method
 * @param {string} opts.actor prod.actor uuid of the person checking.
 * @param {() => Date} opts.now
 * @param {() => string} opts.newUuid
 * @returns {object[]}
 */
export function buildCheckins(items, { status, crate = null, reason = null, comment = null, method, actor, now, newUuid }) {
  if (status !== 'present' && status !== 'absent') throw new Error(`Unknown check-in status: ${status}`);
  if (status === 'present' && !crate) throw new Error('A present check-in needs a crate');
  if (status === 'absent' && crate) throw new Error('An absent check-in has no crate');
  if (reason && status !== 'absent') throw new Error('A reason is only given for an absent item');
  if (!CHECKIN_METHODS.has(method)) throw new Error(`Unknown check-in method: ${method}`);
  if (!actor) throw new Error('A check-in needs the actor doing it');

  // Two rows for one item in one batch share a timestamp, so which is
  // "latest" would be arbitrary. Refuse instead of guessing.
  const seen = new Set();
  for (const item of items) {
    if (!ITEM_KINDS.has(item.kind)) throw new Error(`Cannot check in a ${item.kind ?? 'record of unknown kind'}`);
    if (seen.has(item.uuid)) throw new Error(`Item ${item.uuid} appears twice in one batch`);
    seen.add(item.uuid);
  }

  const checkedAt = now().toISOString();
  return items.map((item) => ({
    uuid: newUuid(),
    bag: item.kind === 'bag' ? item.uuid : null,
    find: item.kind === 'find' ? item.uuid : null,
    crate: status === 'present' ? crate : null,
    status,
    reason: status === 'absent' ? reason || null : null,
    comment: comment || null,
    method,
    checked_at: checkedAt,
    checked_by: actor,
  }));
}

/**
 * Item rows with freshly saved check-ins laid over them, so the list updates
 * at once without refetching the whole day. `crates` maps crate uuid → the
 * crate's lookup row, for the identifier column.
 *
 * @param {object[]} items Rows of api.list_apothiki_items.
 * @param {object[]} checkins Rows as built by buildCheckins (and saved).
 * @param {Map<string, {identifier?: string}>} [crates]
 */
export function applyCheckins(items, checkins, crates = new Map()) {
  const byItem = new Map(checkins.map((c) => [c.bag ?? c.find, c]));
  return items.map((item) => {
    const c = byItem.get(item.uuid);
    if (!c) return item;
    return {
      ...item,
      checkin: c.uuid,
      checkin_status: c.status,
      checkin_reason: c.reason,
      checkin_comment: c.comment,
      checkin_method: c.method,
      checked_at: c.checked_at,
      checked_by: c.checked_by,
      crate: c.crate,
      crate_identifier: c.crate ? crates.get(c.crate)?.identifier ?? null : null,
      first_present_at: item.first_present_at ?? (c.status === 'present' ? c.checked_at : null),
    };
  });
}

/**
 * What the manager hears and sees for a scan. They are looking at the bag
 * in their hand, not the screen, so every outcome has a distinct tone: a
 * short high beep for a good check-in, two low ones for anything that needs
 * a second look. The message is for the large banner on the check page.
 *
 * @param {object} entry A scan-session entry (see scanReducer).
 * @param {object|null} targetCrate The session's crate after this scan.
 * @returns {{ tone: 'ok'|'crate'|'warn'|'error', message: string }}
 */
export function scanFeedback(entry, targetCrate) {
  const what = entry?.identifier
    ? `${entry.kind === 'find' ? 'Find' : 'Bag'} ${entry.identifier}`
    : 'This item';
  const crate = targetCrate?.identifier ? `crate ${targetCrate.identifier}` : 'the crate';
  switch (entry?.outcome) {
    case 'crate':
      return { tone: 'crate', message: `Crate ${entry.identifier}: now scan its bags and finds` };
    case 'queued':
      return entry.offDay
        ? { tone: 'warn', message: `${what} → ${crate}, but it is not from the day being checked` }
        : { tone: 'ok', message: `${what} → ${crate}` };
    case 'moved':
      return { tone: 'warn', message: `${what} moved → ${crate}` };
    case 'duplicate':
      return { tone: 'warn', message: `${what} is already in ${crate}` };
    case 'no-crate':
      return { tone: 'error', message: 'Scan a crate first' };
    case 'unknown':
    default:
      return { tone: 'error', message: 'Not a bag, find or crate in IKAROS' };
  }
}

/**
 * Pending scan entries grouped by crate, for one POST per crate (buildCheckins
 * takes a single crate).
 *
 * @param {object[]} entries From pendingEntries().
 * @returns {Map<string, object[]>}
 */
export function groupByCrate(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (!groups.has(e.crate)) groups.set(e.crate, []);
    groups.get(e.crate).push(e);
  }
  return groups;
}

/**
 * A lookup row (as api.apothiki_lookup would return) built from rows the page
 * already holds, so scanning the day's own bags needs no request. Null when
 * the uuid isn't among them — the caller then asks the server.
 *
 * @param {string} uuid
 * @param {object[]} items Rows of api.list_apothiki_items.
 * @param {object[]} crates Rows of api.list_crates.
 */
export function localLookup(uuid, items, crates) {
  const item = items.find((i) => i.uuid === uuid);
  if (item) {
    return {
      uuid, kind: item.kind, identifier: item.identifier, summary: item.category_text,
      trench_text: item.trench_text, context_text: item.context_text, date_collected: item.date_collected,
    };
  }
  const crate = crates.find((c) => c.uuid === uuid);
  return crate ? { uuid, kind: 'crate', identifier: crate.identifier, summary: crate.title } : null;
}

// ---------------------------------------------------------------------------
// Locations and crates (pages under /Apothiki)
// ---------------------------------------------------------------------------

/** Location levels, top-down, with the kind each may sit in (mirrors 072's trigger). */
export const LOCATION_KINDS = [
  { value: 'building', label: 'Building', parentKind: null },
  { value: 'room', label: 'Room', parentKind: 'building' },
  { value: 'stack', label: 'Stack', parentKind: 'room' },
];

/** Walls a stack can stand against (CHECK constraint on apothiki.location). */
export const WALLS = [
  { value: 'N', label: 'North' },
  { value: 'E', label: 'East' },
  { value: 'S', label: 'South' },
  { value: 'W', label: 'West' },
];

/**
 * Locations a location of `kind` may be placed in, sorted by path. A room's
 * building is optional, but a stack must be in a room; a building has none.
 * The location itself is never offered, nor anything below it — moving a room
 * into its own stack is impossible by kind, so excluding `self` is enough.
 *
 * @param {object[]} locations Rows of api.list_locations.
 * @param {string} kind
 * @param {string} [selfUuid]
 */
export function parentOptions(locations, kind, selfUuid) {
  const parentKind = LOCATION_KINDS.find((k) => k.value === kind)?.parentKind;
  if (!parentKind) return [];
  return byPath(locations.filter((l) => l.kind === parentKind && l.uuid !== selfUuid));
}

/**
 * Where a crate can go: active rooms and stacks, sorted by path. The crate's
 * current location stays in the list even if since deactivated, or the field
 * would show blank on the crate's own record.
 *
 * @param {object[]} locations Rows of api.list_locations.
 * @param {string} [currentUuid]
 */
export function crateLocationOptions(locations, currentUuid) {
  return byPath(locations.filter((l) => (l.kind === 'room' || l.kind === 'stack')
    && (l.active !== false || l.uuid === currentUuid)));
}

function byPath(locations) {
  return [...locations].sort((a, b) => String(a.path ?? a.name).localeCompare(String(b.path ?? b.name)));
}

/**
 * The project a new crate starts with, or null to leave it for the user.
 *
 * In order: the user's single scoped project, if they have exactly one; else
 * the excavation project whose fieldwork period contains `today`. With several
 * scoped projects, or none running, there is no safe guess — a crate filed
 * under the wrong project prints that project on its label.
 *
 * @param {object[]} projects Rows of api.list_projects
 *   ({ uuid, project_type, fieldwork_period: "[2025-04-28,2029-06-15)" }).
 * @param {string[]} [scopeProjects] userSettings.scopeProjects (uuids).
 * @param {string} today ISO date.
 */
export function defaultCrateProject(projects, scopeProjects = [], today) {
  if (scopeProjects?.length === 1 && projects.some((p) => p.uuid === scopeProjects[0])) return scopeProjects[0];
  if (scopeProjects?.length > 1) return null;
  const running = projects.filter((p) => p.project_type === 'excavation' && periodContains(p.fieldwork_period, today));
  return running.length === 1 ? running[0].uuid : null;
}

/** Does a Postgres daterange literal such as "[2025-04-28,2029-06-15)" contain `day`? */
export function periodContains(range, day) {
  const m = /^([[(])([^,]*),([^\])]*)([\])])$/.exec(String(range ?? '').trim());
  if (!m || !day) return false;
  const [, open, lo, hi, close] = m;
  if (lo && (open === '[' ? day < lo : day <= lo)) return false;
  if (hi && (close === ']' ? day > hi : day >= hi)) return false;
  return true;
}

/**
 * Name for a new child location: one past the highest "<Label> <n>" among
 * its siblings ("Stack 3" after Stack 1 and Stack 2, even if Stack 1 was
 * renamed or deleted). Names must be unique within a parent (072), so
 * counting siblings would collide after a deletion; taking the max doesn't.
 *
 * @param {Array<{name?: string}>} siblings
 * @param {string} label "Room" or "Stack".
 */
export function nextChildName(siblings, label) {
  const re = new RegExp(`^${label}\\s+(\\d+)$`, 'i');
  const highest = siblings.reduce((max, s) => {
    const n = Number(re.exec(String(s?.name ?? '').trim())?.[1]);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  return `${label} ${highest + 1}`;
}

/**
 * Level for a crate added to a stack: on top of the highest one there.
 *
 * @param {Array<{level?: number|string|null}>} crates Crates in the stack.
 */
export function nextLevel(crates) {
  // PostgREST sends numbers, but a level typed into a form can be a string.
  const levels = crates.map((c) => Number(c?.level)).filter((n) => Number.isFinite(n) && n > 0);
  return levels.length ? Math.max(...levels) + 1 : 1;
}

/**
 * How a crate reads in a picker: "0042 · Pottery A — Store › Room 1 › Stack 2".
 * The identifier leads because it's what is printed large on the label.
 *
 * @param {{identifier?: string, title?: string, location_path?: string}} crate
 */
export function crateOptionLabel(crate) {
  const head = [crate?.identifier, crate?.title].filter(Boolean).join(' · ');
  return crate?.location_path ? `${head} — ${crate.location_path}` : head;
}

/**
 * The right-hand sheets a location page shows, in order, with their menu
 * titles. Shared by the page's sheet menu and the sheets themselves, so the
 * menu never offers a sheet that isn't there (a stack has no sub-locations).
 *
 * @param {string} kind 'building' | 'room' | 'stack'
 * @returns {Array<{id: string, title: string}>}
 */
export function locationSheets(kind) {
  switch (kind) {
    case 'building':
      return [{ id: 'children', title: 'Rooms' }, { id: 'crates', title: 'Crates' }];
    case 'room':
      return [{ id: 'children', title: 'Stacks' }, { id: 'walls', title: 'Room plan' }, { id: 'crates', title: 'Crates' }];
    case 'stack':
      return [{ id: 'walls', title: 'Along the wall' }, { id: 'crates', title: 'Crates' }];
    default:
      return [];
  }
}

/**
 * A room's crates laid out by wall, for the schematic "where is it" view: the
 * walls in compass order, the stacks along each in `wall_order`, and each
 * stack's crates by level. Stacks not yet given a wall come last; crates in
 * the room but in no stack are listed separately as `loose`.
 *
 * Every stack gets the same number of levels — the tallest in the room — so
 * the columns line up like the real stacks do. A level holds an array: two
 * crates entered at the same level are both shown, not one silently hidden.
 * Crates in a stack with no level go to that stack's `unlevelled`.
 *
 * @param {object[]} stacks list_locations rows (kind 'stack') of one room.
 * @param {object[]} crates list_crates rows of that room (incl. its stacks).
 * @param {string} roomUuid
 * @returns {{ height: number, walls: Array<{ wall: string|null, label: string,
 *   stacks: Array<{ stack: object, levels: object[][], unlevelled: object[] }> }>,
 *   loose: object[] }}
 */
export function wallLayout(stacks, crates, roomUuid) {
  const level = (c) => {
    const n = Number(c?.level);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const height = Math.max(0, ...crates.map((c) => level(c) ?? 0));

  const columns = [...stacks]
    .sort((a, b) => (a.wall_order ?? Infinity) - (b.wall_order ?? Infinity)
      || String(a.name).localeCompare(String(b.name)))
    .map((stack) => {
      const mine = crates.filter((c) => c.location === stack.uuid);
      const levels = Array.from({ length: height }, (_, i) => mine.filter((c) => level(c) === i + 1));
      return { stack, levels, unlevelled: mine.filter((c) => level(c) === null) };
    });

  const walls = [...WALLS, { value: null, label: 'Not on a wall' }]
    .map(({ value, label }) => ({
      wall: value,
      label,
      stacks: columns.filter((col) => (col.stack.wall ?? null) === value),
    }))
    .filter((w) => w.stacks.length > 0);

  return { height, walls, loose: crates.filter((c) => c.location === roomUuid) };
}

/**
 * The walls to draw: every wall, one named wall, or only the wall the given
 * stack stands on (a bag's Apothiki sheet shows just its own stack's wall).
 * Pure; `walls` is wallLayout(...).walls.
 *
 * @param {object[]} walls
 * @param {{onlyWall?: string|null, stackUuid?: string}} [options] `onlyWall`
 *   undefined means "not filtering by wall name"; null picks the stacks not on
 *   a wall.
 */
export function wallsToShow(walls, { onlyWall, stackUuid } = {}) {
  if (stackUuid) return walls.filter((w) => w.stacks.some((col) => col.stack.uuid === stackUuid));
  if (onlyWall === undefined) return walls;
  return walls.filter((w) => w.wall === onlyWall);
}

/**
 * Label fields for a crate (helpers/label.js, kind 'crate'). The QR carries
 * the crate's UUID — the same thing a bag label's QR carries for a bag, which
 * is what lets one scan resolve either (api.apothiki_lookup).
 *
 * @param {object} crate Row of api.edit_crate or api.list_crates.
 * @param {Array<{uuid: string, title: string}>} projects
 */
export function crateLabelFields(crate, projects = []) {
  const projectText = crate?.project_text ?? projects.find((p) => p.uuid === crate?.project)?.title ?? '';
  return {
    kind: 'crate',
    itemNumber: crate?.identifier ?? '',
    projectText,
    year: crate?.year ?? '',
    title: crate?.title ?? '',
    qrData: crate?.uuid ?? '',
  };
}

/**
 * Would these two sets of label fields print the same label? Compared as
 * printed text, so a year that came back from PostgREST as 2026 matches the
 * "2026" a form produced.
 *
 * @param {object} a
 * @param {object} b
 */
export function sameLabel(a, b) {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const key of keys) {
    if (String(a?.[key] ?? '').trim() !== String(b?.[key] ?? '').trim()) return false;
  }
  return true;
}

/**
 * Where a bag or find row's record page is: bags live under their category
 * ("/Bag/AnimalBone", spelt by helpers/recordRoutes.js), finds under
 * "/Find". A bag with no category gets "/Bag", whose redirect opens it in
 * the generic view. Feeds RenderInternalLink, which appends the uuid. Null
 * when the row can't be placed.
 *
 * @param {{kind?: string, category_text?: string}} row
 */
export function itemRecordPath(row) {
  if (row?.kind === 'find') return '/Find';
  if (row?.kind === 'bag') return linkBasePath('/Bag', row.category_text);
  return null;
}

/**
 * A location record as PATCHed to api.edit_location. The point is left out:
 * PostgREST returns it as GeoJSON, which the geometry column won't take back,
 * so it is edited separately (as Trench does with its geom).
 *
 * @param {object} record Row of api.edit_location.
 */
export function locationForSave(record) {
  if (!record) return record;
  const { geom, ...rest } = record;
  // Only stacks stand against a wall (CHECK location_wall_only_on_stack):
  // switching a stack to a room must drop its wall, or the save fails.
  const out = rest.kind === 'stack' ? rest : { ...rest, wall: null, wall_order: null };
  // A building has no parent (072's trigger), and the form hides the field,
  // so a stale parent would fail the save with nothing on screen to fix.
  return out.kind === 'building' ? { ...out, parent: null } : out;
}

/**
 * Counts for the daily check's summary bar, and the items still unchecked
 * (what "Finish" offers to mark absent).
 *
 * @param {object[]} items Rows of api.list_apothiki_items for the day.
 */
export function dailyCheckSummary(items) {
  const summary = { total: items.length, present: 0, absent: 0, unchecked: 0, uncheckedItems: [] };
  for (const item of items) {
    if (item.checkin_status === 'present') summary.present += 1;
    else if (item.checkin_status === 'absent') summary.absent += 1;
    else {
      summary.unchecked += 1;
      summary.uncheckedItems.push(item);
    }
  }
  return summary;
}

/**
 * What a bag's or find's Storage panel says: where the item is now, and
 * when it was last checked.
 *
 * `row` is the item's row of api.list_apothiki_items, or null/undefined
 * when there is none. `history` is its rows of api.list_checkins, newest
 * first, and is used for one thing only. A check-in carries a crate only
 * when it says "present" (CHECK checkin_crate_iff_present). So once an item
 * is marked absent, its current check-in no longer names a crate, and the
 * crate it was last seen in has to come from the history.
 *
 * The location is the crate's location **now**. A check-in records the
 * crate, not where the crate stood at the time, because crates move by
 * UPDATE (072).
 *
 * @param {object|null|undefined} row
 * @param {object[]} [history]
 * @returns {{
 *   state: 'unchecked'|'present'|'absent',
 *   crate: {uuid: string, identifier: string, title: string|null}|null,
 *   location: {uuid: string, path: string|null, room: string|null}|null,
 *   lastSeenIn: {uuid: string, identifier: string, title: string|null, checkedAt: string}|null,
 *   checkedAt: string|null, checkedBy: string|null,
 *   reason: string|null, comment: string|null, firstPresentAt: string|null,
 * }}
 */
export function storageStatus(row, history = []) {
  const status = row?.checkin_status;
  const state = status === 'present' || status === 'absent' ? status : 'unchecked';
  const crate = state === 'present' && row.crate
    ? { uuid: row.crate, identifier: row.crate_identifier, title: row.crate_title ?? null }
    : null;
  const location = crate && row.location
    ? { uuid: row.location, path: row.location_path ?? null, room: row.room ?? null }
    : null;
  let lastSeenIn = null;
  if (state === 'absent') {
    const seen = history.find((h) => h.status === 'present' && h.crate);
    if (seen) {
      lastSeenIn = { uuid: seen.crate, identifier: seen.crate_identifier, title: seen.crate_title ?? null, checkedAt: seen.checked_at };
    }
  }
  return {
    state,
    crate,
    location,
    lastSeenIn,
    checkedAt: state === 'unchecked' ? null : row.checked_at ?? null,
    checkedBy: state === 'unchecked' ? null : row.checked_by_text ?? null,
    reason: state === 'absent' ? row.checkin_reason_text ?? row.checkin_reason ?? null : null,
    comment: state === 'unchecked' ? null : row.checkin_comment ?? null,
    firstPresentAt: row?.first_present_at ?? null,
  };
}

/** Most rows the "Add items to crate" dialog asks for at once. */
export const ADD_ITEMS_LIMIT = 500;

/**
 * The api.list_apothiki_items query behind "Add items to crate". It needs a
 * trench, so a dialog never pulls in every bag on the project.
 *
 * `onlyUnstored` keeps items that are in no crate: never checked in, or last
 * marked absent. Those have a NULL crate (CHECK checkin_crate_iff_present).
 *
 * @param {{trench?: string|null, date?: string|null, onlyUnstored?: boolean}} filters
 * @returns {string|null} The table plus query, or null when no trench is set.
 */
export function addItemsQuery({ trench, date = null, onlyUnstored = false } = {}) {
  if (!trench) return null;
  const parts = [`trench=eq.${trench}`];
  if (date) parts.push(`date_collected=eq.${date}`);
  if (onlyUnstored) parts.push('crate=is.null');
  parts.push('order=kind,identifier', `limit=${ADD_ITEMS_LIMIT}`);
  return `list_apothiki_items?${parts.join('&')}`;
}

/**
 * The rows the dialog offers: everything except what is already in this crate.
 * Checking those in again would only add a duplicate history row. The current
 * crate is only set when the latest check-in is "present"
 * (CHECK checkin_crate_iff_present), so comparing crates is enough.
 *
 * @param {object[]} rows Rows of api.list_apothiki_items.
 * @param {string} crateUuid
 */
export function addableItems(rows, crateUuid) {
  return rows.filter((r) => r.crate !== crateUuid);
}

/**
 * How the Bag check's picker lists a bag or find: "Bag 245 · Pottery · A 12⚹2".
 * Parts that are missing are left out rather than shown as blanks.
 *
 * @param {object|null} item Row of api.list_apothiki_items.
 */
export function itemOptionLabel(item) {
  if (!item) return '';
  const head = `${item.kind === 'find' ? 'Find' : 'Bag'} ${item.identifier ?? ''}`.trim();
  return [head, item.category_text, item.context_text].filter((p) => p && String(p).trim()).join(' · ');
}
