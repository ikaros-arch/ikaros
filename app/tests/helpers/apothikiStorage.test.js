/**
 * storageStatus (#55): what the Storage panel on a bag or find record says.
 * Rows are shaped like api.list_apothiki_items / api.list_checkins (072).
 */
import { describe, it, expect } from 'vitest';
import { storageStatus, addItemsQuery, addableItems, itemOptionLabel, wallsToShow, ADD_ITEMS_LIMIT } from '../../src/helpers/apothiki';

const CRATE_A = '11111111-1111-4111-8111-111111111111';
const CRATE_B = '22222222-2222-4222-8222-222222222222';
const STACK = '33333333-3333-4333-8333-333333333333';

const present = {
  uuid: 'bag-1', kind: 'bag',
  checkin_status: 'present', crate: CRATE_A, crate_identifier: '0001', crate_title: 'Pottery A',
  location: STACK, location_path: 'Apothiki › Room 1 › Stack 2', room: 'room-1',
  checked_at: '2026-11-07T15:00:00Z', checked_by_text: 'A. Person',
  checkin_comment: null, checkin_reason: null, checkin_reason_text: null,
  first_present_at: '2026-11-01T15:00:00Z',
};

const absent = {
  ...present,
  checkin_status: 'absent', crate: null, crate_identifier: null, crate_title: null,
  location: null, location_path: null,
  checkin_reason: 'in_lab', checkin_reason_text: 'In lab', checkin_comment: 'Drawing',
  checked_at: '2026-11-08T09:00:00Z',
};

describe('storageStatus', () => {
  it('says unchecked when the view has no row, or the row has no check-in', () => {
    for (const row of [null, undefined, { uuid: 'bag-1', kind: 'bag', checkin_status: null }]) {
      const s = storageStatus(row);
      expect(s.state).toBe('unchecked');
      expect(s.crate).toBeNull();
      expect(s.checkedAt).toBeNull();
      expect(s.checkedBy).toBeNull();
    }
  });

  it('names the crate and its location when present', () => {
    const s = storageStatus(present);
    expect(s.state).toBe('present');
    expect(s.crate).toEqual({ uuid: CRATE_A, identifier: '0001', title: 'Pottery A' });
    expect(s.location).toEqual({ uuid: STACK, path: 'Apothiki › Room 1 › Stack 2', room: 'room-1' });
    expect(s.checkedAt).toBe('2026-11-07T15:00:00Z');
    expect(s.checkedBy).toBe('A. Person');
    expect(s.reason).toBeNull();
    expect(s.lastSeenIn).toBeNull();
    expect(s.firstPresentAt).toBe('2026-11-01T15:00:00Z');
  });

  it('gives no location for a crate that is not placed anywhere', () => {
    const s = storageStatus({ ...present, location: null, location_path: null });
    expect(s.crate).not.toBeNull();
    expect(s.location).toBeNull();
  });

  it('gives the reason and comment when absent, and no current crate', () => {
    const s = storageStatus(absent);
    expect(s.state).toBe('absent');
    expect(s.crate).toBeNull();
    expect(s.location).toBeNull();
    expect(s.reason).toBe('In lab');
    expect(s.comment).toBe('Drawing');
  });

  it('falls back to the reason code when the vocabulary label is missing', () => {
    expect(storageStatus({ ...absent, checkin_reason_text: null }).reason).toBe('in_lab');
  });

  it('finds the crate an absent item was last seen in from the newest present check-in', () => {
    const history = [
      { status: 'absent', crate: null, checked_at: '2026-11-08T09:00:00Z' },
      { status: 'present', crate: CRATE_B, crate_identifier: '0002', crate_title: null, checked_at: '2026-11-07T15:00:00Z' },
      { status: 'present', crate: CRATE_A, crate_identifier: '0001', crate_title: 'Pottery A', checked_at: '2026-11-01T15:00:00Z' },
    ];
    expect(storageStatus(absent, history).lastSeenIn).toEqual({
      uuid: CRATE_B, identifier: '0002', title: null, checkedAt: '2026-11-07T15:00:00Z',
    });
  });

  it('has no last-seen crate for an item never checked in present', () => {
    expect(storageStatus(absent, [{ status: 'absent', crate: null }]).lastSeenIn).toBeNull();
  });

  it('does not offer a last-seen crate while the item is present', () => {
    const history = [{ status: 'present', crate: CRATE_B, crate_identifier: '0002', checked_at: '2026-11-01T00:00:00Z' }];
    expect(storageStatus(present, history).lastSeenIn).toBeNull();
  });

  it('ignores a stale crate on a row that is not present', () => {
    const s = storageStatus({ ...absent, crate: CRATE_A, crate_identifier: '0001', location: STACK, location_path: 'Room 1' });
    expect(s.crate).toBeNull();
    expect(s.location).toBeNull();
  });
});

describe('addItemsQuery', () => {
  it('asks for nothing without a trench', () => {
    expect(addItemsQuery({})).toBeNull();
    expect(addItemsQuery({ trench: null, date: '2026-06-01' })).toBeNull();
  });

  it("filters by trench, ordered, with a row limit", () => {
    expect(addItemsQuery({ trench: 't1' }))
      .toBe(`list_apothiki_items?trench=eq.t1&order=kind,identifier&limit=${ADD_ITEMS_LIMIT}`);
  });

  it('adds the collection date and the not-in-a-crate filter when asked', () => {
    const q = addItemsQuery({ trench: 't1', date: '2026-06-01', onlyUnstored: true });
    expect(q).toContain('date_collected=eq.2026-06-01');
    expect(q).toContain('crate=is.null');
  });
});

describe('addableItems', () => {
  it('leaves out only what is already present in this crate', () => {
    const rows = [
      { uuid: 'here', checkin_status: 'present', crate: CRATE_A },
      { uuid: 'elsewhere', checkin_status: 'present', crate: CRATE_B },
      { uuid: 'absent', checkin_status: 'absent', crate: null },
      { uuid: 'never', checkin_status: null, crate: null },
    ];
    expect(addableItems(rows, CRATE_A).map((r) => r.uuid)).toEqual(['elsewhere', 'absent', 'never']);
  });
});

describe('itemOptionLabel', () => {
  it('names the kind, number, category and context', () => {
    expect(itemOptionLabel({ kind: 'bag', identifier: 245, category_text: 'Pottery', context_text: 'A 12⚹2' }))
      .toBe('Bag 245 · Pottery · A 12⚹2');
    expect(itemOptionLabel({ kind: 'find', identifier: '17', category_text: 'Obsidian', context_text: 'B 3' }))
      .toBe('Find 17 · Obsidian · B 3');
  });

  it('leaves out missing parts', () => {
    expect(itemOptionLabel({ kind: 'bag', identifier: 9, category_text: null, context_text: ' ' })).toBe('Bag 9');
    expect(itemOptionLabel(null)).toBe('');
  });
});

describe('wallsToShow', () => {
  const walls = [
    { wall: 'N', stacks: [{ stack: { uuid: 's1' } }, { stack: { uuid: 's2' } }] },
    { wall: 'E', stacks: [{ stack: { uuid: 's3' } }] },
    { wall: null, stacks: [{ stack: { uuid: 's4' } }] },
  ];

  it('shows every wall by default', () => {
    expect(wallsToShow(walls)).toBe(walls);
  });

  it('shows one named wall, or the stacks on no wall', () => {
    expect(wallsToShow(walls, { onlyWall: 'E' }).map((w) => w.wall)).toEqual(['E']);
    expect(wallsToShow(walls, { onlyWall: null }).map((w) => w.wall)).toEqual([null]);
  });

  it("shows only the wall a stack stands on, whichever wall that is", () => {
    expect(wallsToShow(walls, { stackUuid: 's2' }).map((w) => w.wall)).toEqual(['N']);
    expect(wallsToShow(walls, { stackUuid: 's4' }).map((w) => w.wall)).toEqual([null]);
    expect(wallsToShow(walls, { stackUuid: 'gone' })).toEqual([]);
  });
});
