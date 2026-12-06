/**
 * Tests for the apothiki check-in rules (#55).
 *
 * The daily bag check is the event that certifies a bag came back from the
 * field, so these failures are quiet ones: a scan that queues nothing, a
 * duplicate that writes two rows, a bag recorded in the wrong crate. None of
 * them crashes anything — they just leave the record wrong.
 */
import { describe, it, expect } from 'vitest';
import {
  REPEAT_WINDOW_MS,
  applyCheckins,
  buildCheckins,
  crateLabelFields,
  crateLocationOptions,
  crateOptionLabel,
  dailyCheckSummary,
  groupByCrate,
  localLookup,
  scanFeedback,
  defaultCrateProject,
  initialScanState,
  itemRecordPath,
  locationForSave,
  locationSheets,
  nextChildName,
  nextLevel,
  parentOptions,
  parseScan,
  pendingEntries,
  periodContains,
  sameLabel,
  scanReducer,
  wallLayout,
} from '../../src/helpers/apothiki';

const BAG_UUID = '3f2a9c1e-8b4d-4e2f-9a6b-1c2d3e4f5a6b';
const FIND_UUID = '7d1e2f3a-4b5c-4d6e-8f9a-0b1c2d3e4f5a';
const CRATE_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const CRATE_B = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const ACTOR = 'cccccccc-3333-4333-8333-cccccccccccc';

const bag = { uuid: BAG_UUID, kind: 'bag', identifier: '245', summary: 'Pottery', context_text: 'A 12⚹2', date_collected: '2026-06-01' };
const find = { uuid: FIND_UUID, kind: 'find', identifier: '17', summary: 'Obsidian', context_text: 'A 12⚹2', date_collected: '2026-06-01' };
const crateA = { uuid: CRATE_A, kind: 'crate', identifier: '0001', summary: 'Pottery A' };
const crateB = { uuid: CRATE_B, kind: 'crate', identifier: '0002', summary: 'Pottery B' };

/** Feed a sequence of [lookupRow|null, atMs] scans through the reducer. */
function scanAll(scans, state = initialScanState('2026-06-01')) {
  return scans.reduce(
    (s, [lookup, at, uuid]) => scanReducer(s, { type: 'scanned', uuid: uuid ?? lookup.uuid, lookup, at }),
    state,
  );
}
const outcomes = (state) => state.entries.map((e) => e.outcome);

describe('parseScan', () => {
  it('reads a bare UUID, the label QR payload', () => {
    expect(parseScan(BAG_UUID)).toBe(BAG_UUID);
  });

  it('lower-cases, so the same bag scanned two ways is one bag', () => {
    expect(parseScan(BAG_UUID.toUpperCase())).toBe(BAG_UUID);
  });

  it('strips the Enter/Tab a keyboard-style scanner appends', () => {
    expect(parseScan(`${BAG_UUID}\r\n`)).toBe(BAG_UUID);
    expect(parseScan(`\t${BAG_UUID}\t`)).toBe(BAG_UUID);
  });

  it('takes the last UUID in a URL — the record, not a parent earlier in the path', () => {
    expect(parseScan(`https://ikaros.example.org/Project/${CRATE_A}/Bag/${BAG_UUID}?x=1`)).toBe(BAG_UUID);
  });

  it('returns null for anything without a UUID', () => {
    expect(parseScan('245')).toBeNull();
    expect(parseScan('')).toBeNull();
    expect(parseScan(null)).toBeNull();
    expect(parseScan(undefined)).toBeNull();
    // One hex digit short in the last group.
    expect(parseScan('3f2a9c1e-8b4d-4e2f-9a6b-1c2d3e4f5a6')).toBeNull();
  });
});

describe('scanReducer', () => {
  it('queues a bag into the crate scanned before it', () => {
    const s = scanAll([[crateA, 0], [bag, 5000]]);
    expect(outcomes(s)).toEqual(['crate', 'queued']);
    expect(s.entries[1]).toMatchObject({ uuid: BAG_UUID, crate: CRATE_A, sendState: 'pending', offDay: false });
  });

  it('queues nothing for an item scanned before any crate', () => {
    const s = scanAll([[bag, 0]]);
    expect(outcomes(s)).toEqual(['no-crate']);
    expect(pendingEntries(s)).toEqual([]);
  });

  it('records an unknown code without queueing it', () => {
    const s = scanAll([[crateA, 0], [null, 5000, FIND_UUID]]);
    expect(outcomes(s)).toEqual(['crate', 'unknown']);
    expect(pendingEntries(s)).toEqual([]);
  });

  it('ignores the same code repeated within the window — a camera reports every frame', () => {
    const s = scanAll([[crateA, 0], [bag, 5000], [bag, 5100], [bag, 5000 + REPEAT_WINDOW_MS - 1]]);
    expect(outcomes(s)).toEqual(['crate', 'queued']);
  });

  it('keeps the window sliding while the code stays in view', () => {
    // Each repeat is inside the window of the one before, though the last is
    // well past the first: still one bag held in front of the lens.
    const step = REPEAT_WINDOW_MS - 100;
    const s = scanAll([[crateA, 0], [bag, 5000], [bag, 5000 + step], [bag, 5000 + 2 * step], [bag, 5000 + 3 * step]]);
    expect(outcomes(s)).toEqual(['crate', 'queued']);
  });

  it('marks a deliberate rescan into the same crate a duplicate, which writes nothing new', () => {
    const s = scanAll([[crateA, 0], [bag, 5000], [find, 6000], [bag, 9000]]);
    expect(outcomes(s)).toEqual(['crate', 'queued', 'queued', 'duplicate']);
    expect(pendingEntries(s).map((e) => e.uuid)).toEqual([BAG_UUID, FIND_UUID]);
  });

  it('treats a bag scanned into a second crate as a move, saving only the latest', () => {
    const s = scanAll([[crateA, 0], [bag, 5000], [crateB, 9000], [bag, 13000]]);
    expect(outcomes(s)).toEqual(['crate', 'queued', 'crate', 'moved']);
    const pending = pendingEntries(s);
    expect(pending).toHaveLength(1);
    expect(pending[0].crate).toBe(CRATE_B);
  });

  it('accepts an item from another day but flags it', () => {
    const s = scanAll([[crateA, 0], [{ ...bag, date_collected: '2026-05-29' }, 5000]]);
    expect(s.entries[1]).toMatchObject({ outcome: 'queued', offDay: true });
  });

  it('does not flag off-day when no day is being checked', () => {
    const s = scanAll([[crateA, 0], [{ ...bag, date_collected: '2026-05-29' }, 5000]], initialScanState(null));
    expect(s.entries[1].offDay).toBe(false);
  });

  const idOf = (s, uuid) => s.entries.findLast((e) => e.uuid === uuid).id;

  it('keeps failed check-ins pending for a retry, and drops them once sent', () => {
    let s = scanAll([[crateA, 0], [bag, 5000], [find, 6000]]);
    s = scanReducer(s, { type: 'failed', ids: [idOf(s, BAG_UUID), idOf(s, FIND_UUID)], error: 'offline' });
    expect(pendingEntries(s).map((e) => [e.uuid, e.sendState])).toEqual([[BAG_UUID, 'failed'], [FIND_UUID, 'failed']]);
    s = scanReducer(s, { type: 'sent', ids: [idOf(s, BAG_UUID)] });
    expect(pendingEntries(s).map((e) => e.uuid)).toEqual([FIND_UUID]);
  });

  it('does not let a late "failed" undo a check-in already sent', () => {
    let s = scanAll([[crateA, 0], [bag, 5000]]);
    const id = idOf(s, BAG_UUID);
    s = scanReducer(s, { type: 'sent', ids: [id] });
    s = scanReducer(s, { type: 'failed', ids: [id], error: 'timeout' });
    expect(pendingEntries(s)).toEqual([]);
  });

  it('does not mark a move as sent when only the earlier check-in was saved', () => {
    // The first check-in is in flight when the bag is moved; its "sent" must
    // leave the move pending, or the move is never saved.
    let s = scanAll([[crateA, 0], [bag, 5000]]);
    const first = idOf(s, BAG_UUID);
    s = scanAll([[crateB, 9000], [bag, 13000]], s);
    s = scanReducer(s, { type: 'sent', ids: [first] });
    expect(pendingEntries(s)).toHaveLength(1);
    expect(pendingEntries(s)[0]).toMatchObject({ crate: CRATE_B, sendState: 'pending' });
  });

  it('gives every entry its own id', () => {
    const s = scanAll([[crateA, 0], [bag, 5000], [bag, 9000], [null, 12000, FIND_UUID]]);
    expect(new Set(s.entries.map((e) => e.id)).size).toBe(s.entries.length);
  });

  it('changes the day being checked without dropping the crate or the scans', () => {
    let s = scanAll([[crateA, 0], [bag, 5000]]);
    s = scanReducer(s, { type: 'setCheckDate', checkDate: '2026-06-02' });
    expect(s).toMatchObject({ checkDate: '2026-06-02', targetCrate: crateA });
    expect(s.entries).toHaveLength(2);
  });

  it('reset clears the session but keeps the day being checked', () => {
    const s = scanReducer(scanAll([[crateA, 0], [bag, 5000]]), { type: 'reset' });
    expect(s).toEqual(initialScanState('2026-06-01'));
  });
});

describe('buildCheckins', () => {
  const fixed = { method: 'scan', actor: ACTOR, now: () => new Date('2026-06-01T17:30:00Z') };
  const ids = () => {
    let n = 0;
    return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  };

  it('puts bags in `bag` and finds in `find`, never both', () => {
    const rows = buildCheckins([bag, find], { ...fixed, status: 'present', crate: CRATE_A, newUuid: ids() });
    expect(rows.map((r) => [r.bag, r.find])).toEqual([[BAG_UUID, null], [null, FIND_UUID]]);
    expect(rows.every((r) => r.crate === CRATE_A && r.checked_by === ACTOR && r.checked_at === '2026-06-01T17:30:00.000Z')).toBe(true);
    expect(new Set(rows.map((r) => r.uuid)).size).toBe(2);
  });

  it('writes an absent row with its reason and no crate', () => {
    const [row] = buildCheckins([bag], { ...fixed, method: 'manual', status: 'absent', reason: 'term-uuid', newUuid: ids() });
    expect(row).toMatchObject({ status: 'absent', crate: null, reason: 'term-uuid' });
  });

  it('refuses rows the database would reject', () => {
    const opts = { ...fixed, newUuid: ids() };
    expect(() => buildCheckins([bag], { ...opts, status: 'present' })).toThrow(/needs a crate/);
    expect(() => buildCheckins([bag], { ...opts, status: 'absent', crate: CRATE_A })).toThrow(/no crate/);
    expect(() => buildCheckins([bag], { ...opts, status: 'present', crate: CRATE_A, reason: 'x' })).toThrow(/only given for an absent/);
    expect(() => buildCheckins([bag], { ...opts, status: 'here', crate: CRATE_A })).toThrow(/status/);
    expect(() => buildCheckins([bag], { ...opts, status: 'present', crate: CRATE_A, method: 'telepathy' })).toThrow(/method/);
    expect(() => buildCheckins([bag], { ...opts, status: 'present', crate: CRATE_A, actor: null })).toThrow(/actor/);
    expect(() => buildCheckins([crateA], { ...opts, status: 'present', crate: CRATE_B })).toThrow(/Cannot check in a crate/);
  });

  it('refuses the same item twice in one batch, whose order would be arbitrary', () => {
    expect(() => buildCheckins([bag, bag], { ...fixed, status: 'present', crate: CRATE_A, newUuid: ids() })).toThrow(/twice/);
  });
});

describe('applyCheckins and dailyCheckSummary', () => {
  const day = [
    { uuid: BAG_UUID, kind: 'bag', checkin_status: null, first_present_at: null },
    { uuid: FIND_UUID, kind: 'find', checkin_status: null, first_present_at: null },
    { uuid: 'dddddddd-4444-4444-8444-dddddddddddd', kind: 'bag', checkin_status: 'absent', first_present_at: null },
  ];

  it('counts present, absent and unchecked, and lists the unchecked', () => {
    const s = dailyCheckSummary(day);
    expect(s).toMatchObject({ total: 3, present: 0, absent: 1, unchecked: 2 });
    expect(s.uncheckedItems.map((i) => i.uuid)).toEqual([BAG_UUID, FIND_UUID]);
  });

  it('lays saved check-ins over the list so the summary updates without a refetch', () => {
    const rows = buildCheckins([day[0]], {
      status: 'present', crate: CRATE_A, method: 'scan', actor: ACTOR,
      now: () => new Date('2026-06-01T17:30:00Z'), newUuid: () => 'new-row',
    });
    const updated = applyCheckins(day, rows, new Map([[CRATE_A, { identifier: '0001' }]]));
    expect(updated[0]).toMatchObject({ checkin_status: 'present', crate: CRATE_A, crate_identifier: '0001', first_present_at: '2026-06-01T17:30:00.000Z' });
    expect(updated[1]).toBe(day[1]);
    expect(dailyCheckSummary(updated)).toMatchObject({ present: 1, absent: 1, unchecked: 1 });
  });

  it('keeps the original certification time when an item is checked again', () => {
    const certified = { ...day[0], checkin_status: 'present', first_present_at: '2026-05-01T10:00:00.000Z' };
    const rows = buildCheckins([certified], {
      status: 'present', crate: CRATE_B, method: 'bulk', actor: ACTOR,
      now: () => new Date('2026-06-01T17:30:00Z'), newUuid: () => 'move-row',
    });
    expect(applyCheckins([certified], rows)[0].first_present_at).toBe('2026-05-01T10:00:00.000Z');
  });
});

describe('locations', () => {
  const locations = [
    { uuid: 'b1', name: 'Store', kind: 'building', path: 'Store', active: true },
    { uuid: 'r2', name: 'Room 2', kind: 'room', path: 'Store › Room 2', active: true },
    { uuid: 'r1', name: 'Room 1', kind: 'room', path: 'Store › Room 1', active: true },
    { uuid: 's1', name: 'Stack 1', kind: 'stack', path: 'Store › Room 1 › Stack 1', active: true },
    { uuid: 'r9', name: 'Old room', kind: 'room', path: 'Store › Old room', active: false },
  ];

  it('offers buildings for a room, rooms for a stack, nothing for a building', () => {
    expect(parentOptions(locations, 'room').map((l) => l.uuid)).toEqual(['b1']);
    expect(parentOptions(locations, 'stack').map((l) => l.uuid)).toEqual(['r9', 'r1', 'r2']);
    expect(parentOptions(locations, 'building')).toEqual([]);
  });

  it('never offers a location as its own parent', () => {
    expect(parentOptions(locations, 'room', 'b1')).toEqual([]);
  });

  it('puts crates in active rooms and stacks only, sorted by path', () => {
    expect(crateLocationOptions(locations).map((l) => l.uuid)).toEqual(['r1', 's1', 'r2']);
  });

  it("keeps a crate's own deactivated location, or its field would show blank", () => {
    expect(crateLocationOptions(locations, 'r9').map((l) => l.uuid)).toContain('r9');
  });

  it('leaves the point out of a save, and drops the wall when it is no longer a stack', () => {
    const stack = { uuid: 's1', kind: 'stack', wall: 'N', wall_order: 2, geom: { type: 'Point' } };
    expect(locationForSave(stack)).toEqual({ uuid: 's1', kind: 'stack', wall: 'N', wall_order: 2 });
    expect(locationForSave({ ...stack, kind: 'room' })).toEqual({ uuid: 's1', kind: 'room', wall: null, wall_order: null });
  });

  it('drops the parent of a location switched to a building, whose form hides that field', () => {
    expect(locationForSave({ uuid: 'r1', kind: 'building', parent: 'b1' }).parent).toBeNull();
    expect(locationForSave({ uuid: 'r1', kind: 'room', parent: 'b1' }).parent).toBe('b1');
  });
});

describe('defaultCrateProject', () => {
  const projects = [
    { uuid: 'p-now', project_type: 'excavation', fieldwork_period: '[2025-04-28,2029-06-15)' },
    { uuid: 'p-old', project_type: 'excavation', fieldwork_period: '[2006-01-01,2009-01-01)' },
    { uuid: 'p-survey', project_type: 'survey', fieldwork_period: '[2026-01-01,2027-01-01)' },
  ];

  it("uses the user's single scoped project", () => {
    expect(defaultCrateProject(projects, ['p-old'], '2026-11-08')).toBe('p-old');
  });

  it('falls back to the excavation project running today, ignoring surveys', () => {
    expect(defaultCrateProject(projects, [], '2026-11-08')).toBe('p-now');
  });

  it('does not guess with several scoped projects, or none running', () => {
    expect(defaultCrateProject(projects, ['p-now', 'p-old'], '2026-11-08')).toBeNull();
    expect(defaultCrateProject(projects, [], '2030-01-01')).toBeNull();
  });

  it('reads range bounds the way Postgres does: [ inclusive, ) exclusive', () => {
    expect(periodContains('[2025-04-28,2029-06-15)', '2025-04-28')).toBe(true);
    expect(periodContains('[2025-04-28,2029-06-15)', '2029-06-15')).toBe(false);
    expect(periodContains('[2025-04-28,2029-06-15]', '2029-06-15')).toBe(true);
    expect(periodContains('(2025-04-28,2029-06-15)', '2025-04-28')).toBe(false);
    expect(periodContains('[2025-04-28,)', '2099-01-01')).toBe(true);
    expect(periodContains('not a range', '2026-01-01')).toBe(false);
  });
});

describe('itemRecordPath', () => {
  it('sends bags to their category page and finds to /Find', () => {
    expect(itemRecordPath({ kind: 'bag', category_text: 'Pottery' })).toBe('/Bag/Pottery');
    expect(itemRecordPath({ kind: 'find', category_text: 'Obsidian' })).toBe('/Find');
    // A label with a space gets the menus' spelling; no category gets the
    // bare /Bag, whose redirect opens the bag in the generic view (#60).
    expect(itemRecordPath({ kind: 'bag', category_text: 'Animal bone' })).toBe('/Bag/AnimalBone');
    expect(itemRecordPath({ kind: 'bag', category_text: null })).toBe('/Bag');
    expect(itemRecordPath({ kind: 'crate' })).toBeNull();
  });
});

describe('nextChildName', () => {
  it('continues from the highest number, not the count', () => {
    expect(nextChildName([{ name: 'Stack 1' }, { name: 'Stack 4' }], 'Stack')).toBe('Stack 5');
  });

  it('ignores siblings named otherwise and starts at 1', () => {
    expect(nextChildName([{ name: 'Pottery wall' }, { name: null }], 'Stack')).toBe('Stack 1');
    expect(nextChildName([], 'Room')).toBe('Room 1');
  });

  it('matches regardless of case and spacing, so it never proposes a taken name', () => {
    expect(nextChildName([{ name: ' stack  2 ' }], 'Stack')).toBe('Stack 3');
  });
});

describe('crateOptionLabel', () => {
  it('leads with the printed identifier, then title and place', () => {
    expect(crateOptionLabel({ identifier: '0042', title: 'Pottery A', location_path: 'Store › Room 1' })).toBe('0042 · Pottery A — Store › Room 1');
    expect(crateOptionLabel({ identifier: '0043' })).toBe('0043');
  });
});

describe('nextLevel', () => {
  it('puts a new crate on top of the stack', () => {
    expect(nextLevel([{ level: 1 }, { level: 3 }])).toBe(4);
  });

  it('starts at 1, ignoring crates with no level', () => {
    expect(nextLevel([])).toBe(1);
    expect(nextLevel([{ level: null }, {}])).toBe(1);
  });

  it('reads a level that arrives as a string', () => {
    expect(nextLevel([{ level: '2' }])).toBe(3);
  });
});

describe('crateLabelFields', () => {
  const projects = [{ uuid: 'p1', title: 'Keros Project 2025-29' }];

  it('looks the project title up for an edit_crate row, and encodes the crate uuid', () => {
    expect(crateLabelFields({ uuid: CRATE_A, identifier: '0001', project: 'p1', year: 2026, title: 'Pottery' }, projects)).toEqual({
      kind: 'crate', itemNumber: '0001', projectText: 'Keros Project 2025-29', year: 2026, title: 'Pottery', qrData: CRATE_A,
    });
  });

  it("prefers a list_crates row's own project_text", () => {
    expect(crateLabelFields({ uuid: CRATE_A, identifier: '0001', project: 'p1', project_text: 'From the view' }, projects).projectText).toBe('From the view');
  });

  it('leaves an unknown project blank, so the label reports it missing instead of printing a wrong one', () => {
    expect(crateLabelFields({ uuid: CRATE_A, identifier: '0001', project: 'nope', year: 2026 }, projects).projectText).toBe('');
  });
});

describe('sameLabel', () => {
  const saved = { kind: 'crate', itemNumber: '0001', projectText: 'Keros Project 2025-29', year: 2026, title: 'Pottery', qrData: CRATE_A };

  it('matches a year that arrives as a number against one typed as text', () => {
    expect(sameLabel(saved, { ...saved, year: '2026' })).toBe(true);
  });

  it('treats a missing title and a blank one as the same printed label', () => {
    expect(sameLabel({ ...saved, title: null }, { ...saved, title: ' ' })).toBe(true);
  });

  it('catches any change that would print differently', () => {
    expect(sameLabel(saved, { ...saved, title: 'Obsidian' })).toBe(false);
    expect(sameLabel(saved, { ...saved, itemNumber: '0002' })).toBe(false);
    expect(sameLabel(saved, { ...saved, year: 2027 })).toBe(false);
  });

  it('catches a field present on only one side', () => {
    const { title, ...noTitle } = saved;
    expect(sameLabel(noTitle, saved)).toBe(false);
    expect(sameLabel(saved, noTitle)).toBe(false);
  });
});

describe('wallLayout', () => {
  const ROOM = 'room';
  const stacks = [
    // Names deliberately out of alphabetical order with wall_order, so the
    // ordering test can tell the two sorts apart.
    { uuid: 'n2', name: 'Alpha', wall: 'N', wall_order: 2 },
    { uuid: 'e1', name: 'Stack E', wall: 'E', wall_order: 1 },
    { uuid: 'n1', name: 'Zeta', wall: 'N', wall_order: 1 },
    { uuid: 'nx', name: 'Stack 3', wall: 'N', wall_order: null },
    { uuid: 'free', name: 'Middle', wall: null, wall_order: null },
  ];
  const crates = [
    { uuid: 'c1', location: 'n1', level: 1 },
    { uuid: 'c2', location: 'n1', level: 2 },
    { uuid: 'c3', location: 'n2', level: 3 },
    { uuid: 'c4', location: 'n1', level: 2 },
    { uuid: 'c5', location: 'n2', level: null },
    { uuid: 'c6', location: ROOM, level: null },
  ];
  const layout = wallLayout(stacks, crates, ROOM);
  const ids = (list) => list.map((c) => c.uuid);

  it('orders walls by compass and puts stacks with no wall last', () => {
    expect(layout.walls.map((w) => w.wall)).toEqual(['N', 'E', null]);
  });

  it('orders stacks along a wall by their order, unordered ones after', () => {
    expect(layout.walls[0].stacks.map((s) => s.stack.uuid)).toEqual(['n1', 'n2', 'nx']);
  });

  it('gives every stack the height of the tallest, so columns line up', () => {
    expect(layout.height).toBe(3);
    for (const wall of layout.walls) for (const col of wall.stacks) expect(col.levels).toHaveLength(3);
  });

  it('puts each crate at its level, keeping both when two share one', () => {
    const n1 = layout.walls[0].stacks[0];
    expect(ids(n1.levels[0])).toEqual(['c1']);
    expect(ids(n1.levels[1])).toEqual(['c2', 'c4']);
    expect(ids(layout.walls[0].stacks[1].levels[2])).toEqual(['c3']);
  });

  it('keeps crates with no level, and crates loose in the room, visible', () => {
    expect(ids(layout.walls[0].stacks[1].unlevelled)).toEqual(['c5']);
    expect(ids(layout.loose)).toEqual(['c6']);
  });

  it('reads a level that arrives as a string, and ignores nonsense levels', () => {
    const l = wallLayout([stacks[2]], [{ uuid: 'a', location: 'n1', level: '2' }, { uuid: 'b', location: 'n1', level: 0 }], ROOM);
    expect(ids(l.walls[0].stacks[0].levels[1])).toEqual(['a']);
    expect(ids(l.walls[0].stacks[0].unlevelled)).toEqual(['b']);
  });

  it('is empty for a room with no stacks or crates', () => {
    expect(wallLayout([], [], ROOM)).toEqual({ height: 0, walls: [], loose: [] });
  });
});

describe('locationSheets', () => {
  const ids = (kind) => locationSheets(kind).map((s) => s.id);

  it('offers sub-locations only where there are any: never for a stack', () => {
    expect(ids('building')).toEqual(['children', 'crates']);
    expect(ids('room')).toEqual(['children', 'walls', 'crates']);
    expect(ids('stack')).toEqual(['walls', 'crates']);
  });

  it('names the sub-locations after what they are', () => {
    expect(locationSheets('building')[0].title).toBe('Rooms');
    expect(locationSheets('room')[0].title).toBe('Stacks');
  });

  it('offers nothing before a record is loaded', () => {
    expect(locationSheets(undefined)).toEqual([]);
  });
});

describe('scanFeedback', () => {
  const crate = { identifier: '0007' };

  it('gives a good check-in its own tone, naming the item and crate', () => {
    expect(scanFeedback({ outcome: 'queued', kind: 'bag', identifier: '245', offDay: false }, crate))
      .toEqual({ tone: 'ok', message: 'Bag 245 → crate 0007' });
    expect(scanFeedback({ outcome: 'queued', kind: 'find', identifier: '17' }, crate).message).toBe('Find 17 → crate 0007');
  });

  it('warns, not cheers, for anything worth a second look', () => {
    expect(scanFeedback({ outcome: 'queued', kind: 'bag', identifier: '245', offDay: true }, crate).tone).toBe('warn');
    expect(scanFeedback({ outcome: 'moved', kind: 'bag', identifier: '245' }, crate).tone).toBe('warn');
    expect(scanFeedback({ outcome: 'duplicate', kind: 'bag', identifier: '245' }, crate).tone).toBe('warn');
  });

  it('errors when nothing was checked in', () => {
    expect(scanFeedback({ outcome: 'no-crate' }, null)).toEqual({ tone: 'error', message: 'Scan a crate first' });
    expect(scanFeedback({ outcome: 'unknown' }, crate).tone).toBe('error');
  });

  it('marks a crate scan with its own tone', () => {
    expect(scanFeedback({ outcome: 'crate', identifier: '0007' }, crate).tone).toBe('crate');
  });
});

describe('groupByCrate', () => {
  it('splits pending entries into one batch per crate, keeping scan order', () => {
    const g = groupByCrate([
      { uuid: 'a', crate: CRATE_A }, { uuid: 'b', crate: CRATE_B }, { uuid: 'c', crate: CRATE_A },
    ]);
    expect([...g.keys()]).toEqual([CRATE_A, CRATE_B]);
    expect(g.get(CRATE_A).map((e) => e.uuid)).toEqual(['a', 'c']);
  });
});

describe('localLookup', () => {
  const items = [{ uuid: BAG_UUID, kind: 'bag', identifier: '245', category_text: 'Pottery', context_text: 'A 12', trench_text: 'A', date_collected: '2026-06-01' }];
  const crates = [{ uuid: CRATE_A, identifier: '0001', title: 'Pottery A' }];

  it("answers a scan of the day's own bags without asking the server", () => {
    expect(localLookup(BAG_UUID, items, crates)).toMatchObject({ uuid: BAG_UUID, kind: 'bag', identifier: '245', summary: 'Pottery', date_collected: '2026-06-01' });
  });

  it('knows the crates too', () => {
    expect(localLookup(CRATE_A, items, crates)).toMatchObject({ kind: 'crate', identifier: '0001' });
  });

  it('returns null for anything else, so the caller asks the server', () => {
    expect(localLookup(FIND_UUID, items, crates)).toBeNull();
  });
});
