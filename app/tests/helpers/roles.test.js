/**
 * The frontend's copy of the access ladder must agree with the grants in the
 * migrations, or users see Save buttons that fail (or miss ones that work).
 * These pin the cases where a child menu item has a different owner than its
 * parent — Apothiki locations are superuser/admin-only (072), while crates and
 * check-ins are open to "user" and specialist.
 */
import { describe, it, expect } from 'vitest';
import { groupForMenuId, roleCanEditMenuItem } from '../../src/config/roles';

describe('groupForMenuId', () => {
  it('lets a child listed on its own override its parent', () => {
    expect(groupForMenuId('apothiki.location')).toBe('structure');
    expect(groupForMenuId('apothiki.crate')).toBe('finds');
    expect(groupForMenuId('apothiki')).toBe('finds');
  });

  it('still resolves other children by their parent', () => {
    expect(groupForMenuId('bag.pottery')).toBe('finds');
    expect(groupForMenuId('analysis.obsidian')).toBe('analysis');
  });

  it('returns null for menus outside every group', () => {
    expect(groupForMenuId('settings')).toBeNull();
  });
});

describe('roleCanEditMenuItem — apothiki (migration 072)', () => {
  it.each([
    ['user', 'apothiki.crate', true],
    ['user', 'apothiki.check', true],
    ['specialist', 'apothiki.check', true],
    ['read_only', 'apothiki.check', false],
    ['specialist', 'apothiki.crate', true],
    ['user', 'apothiki.location', false],
    ['specialist', 'apothiki.location', false],
    ['superuser', 'apothiki.location', true],
    ['admin', 'apothiki.location', true],
    ['read_only', 'apothiki.crate', false],
  ])('%s on %s → %s', (role, id, expected) => {
    expect(roleCanEditMenuItem(role, id)).toBe(expected);
  });
});
