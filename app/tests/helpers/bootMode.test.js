import { describe, it, expect } from 'vitest';
import { decideBoot } from '../../src/helpers/bootMode';

const SESSION = { email: 'a@b.c', role: 'editor' };

describe('decideBoot', () => {
  it('browser/PWA always starts normally, whatever the network says', () => {
    expect(decideBoot({ native: false, reachable: false, hasSnapshot: true, session: SESSION })).toBe('online');
  });

  it('a reachable server starts normally, even with a snapshot and a remembered session', () => {
    expect(decideBoot({ native: true, reachable: true, hasSnapshot: true, session: SESSION })).toBe('online');
  });

  it('native + unreachable + snapshot + remembered session resumes offline', () => {
    expect(decideBoot({ native: true, reachable: false, hasSnapshot: true, session: SESSION })).toBe('offline-session');
  });

  it('native + unreachable without a snapshot, or without a remembered session, is unavailable (not a stuck spinner)', () => {
    expect(decideBoot({ native: true, reachable: false, hasSnapshot: false, session: SESSION })).toBe('offline-unavailable');
    expect(decideBoot({ native: true, reachable: false, hasSnapshot: true, session: null })).toBe('offline-unavailable');
  });
});
