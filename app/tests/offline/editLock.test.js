import { describe, it, expect } from 'vitest';
import { applyOfflineEditLock, offlineAccess } from '../../src/offline/editLock';

describe('applyOfflineEditLock', () => {
  it('going offline locks editing and remembers the user\'s setting', () => {
    expect(applyOfflineEditLock({ offline: true, editMode: true, saved: null })).toEqual({ editMode: false, saved: true });
  });

  it('remembers "off" too — a user who had editing off must not get it switched on at reconnect', () => {
    const offline = applyOfflineEditLock({ offline: true, editMode: false, saved: null });
    expect(offline).toEqual({ editMode: false, saved: false });
    expect(applyOfflineEditLock({ offline: false, ...offline })).toEqual({ editMode: false, saved: null });
  });

  it('staying offline keeps the first remembered value, not the (locked) current one', () => {
    expect(applyOfflineEditLock({ offline: true, editMode: false, saved: true })).toEqual({ editMode: false, saved: true });
  });

  it('coming back online restores the remembered value', () => {
    expect(applyOfflineEditLock({ offline: false, editMode: false, saved: true })).toEqual({ editMode: true, saved: null });
  });

  it('online with nothing remembered changes nothing (the role effect and Edit switch stay in charge)', () => {
    expect(applyOfflineEditLock({ offline: false, editMode: true, saved: null })).toEqual({ editMode: true, saved: null });
    expect(applyOfflineEditLock({ offline: false, editMode: false, saved: null })).toEqual({ editMode: false, saved: null });
  });
});

describe('offlineAccess (Phase I.2)', () => {
  const base = { offlineAuthoring: true, group: 'bag', itemAccess: 'edit', roleCanEdit: true };

  it('offline, an editing user may create bags', () => {
    expect(offlineAccess(base)).toEqual({ canCreate: true, canEditRecord: false });
  });

  it('may edit a bag only while it is pending', () => {
    expect(offlineAccess({ ...base, record: { uuid: 'p1', _pending: 'p1' } }).canEditRecord).toBe(true);
    expect(offlineAccess({ ...base, record: { uuid: 's1' } }).canEditRecord).toBe(false);
  });

  it.each([
    ['online (the normal rules apply)', { offlineAuthoring: false }],
    ['a type not creatable offline (trench is out of v1)', { group: 'trench' }],
    ["the user's own setting is view", { itemAccess: 'view' }],
    ['the role cannot write', { roleCanEdit: false }],
  ])('nothing when %s', (_name, over) => {
    expect(offlineAccess({ ...base, record: { _pending: 'p1' }, ...over }))
      .toEqual({ canCreate: false, canEditRecord: false });
  });
});
