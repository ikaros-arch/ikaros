import { describe, it, expect } from 'vitest';
import { sessionFromKeycloak, saveLastSession, loadLastSession, clearLastSession } from '../../src/offline/lastSession';

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
    raw: data,
  };
};

const CLIENTS = { kcRoleClient: 'ikaros', kcClient: 'ikaros-app' };

describe('sessionFromKeycloak', () => {
  const kc = (over = {}) => ({
    tokenParsed: { email: 'a@b.c', preferred_username: 'abc' },
    resourceAccess: { ikaros: { roles: ['editor'] }, 'ikaros-app': { roles: ['user'] } },
    ...over,
  });

  it('prefers the DB-role client\'s role (what PostgREST enforces)', () => {
    expect(sessionFromKeycloak(kc(), CLIENTS)).toEqual({ email: 'a@b.c', username: 'abc', roleClient: 'ikaros', role: 'editor' });
  });

  it('falls back to the login client when the DB-role client has no entry', () => {
    const k = kc({ resourceAccess: { 'ikaros-app': { roles: ['user'] } } });
    expect(sessionFromKeycloak(k, CLIENTS)).toMatchObject({ roleClient: 'ikaros-app', role: 'user' });
  });

  it('is null without an email or without any role — nothing worth resuming as', () => {
    expect(sessionFromKeycloak(kc({ tokenParsed: {} }), CLIENTS)).toBeNull();
    expect(sessionFromKeycloak(kc({ resourceAccess: {} }), CLIENTS)).toBeNull();
    expect(sessionFromKeycloak(undefined, CLIENTS)).toBeNull();
  });
});

describe('save / load / clear', () => {
  const session = { email: 'a@b.c', username: 'abc', roleClient: 'ikaros', role: 'editor' };

  it('round-trips a session', () => {
    const s = memoryStorage();
    saveLastSession(s, session);
    expect(loadLastSession(s)).toMatchObject(session);
  });

  it('stores no token material, only the identity fields', () => {
    const s = memoryStorage();
    saveLastSession(s, session);
    expect(Object.keys(JSON.parse(Object.values(s.raw)[0])).sort()).toEqual(['email', 'role', 'roleClient', 'savedAt', 'username', 'v']);
  });

  it('is null when nothing is saved, after clear, and for corrupt or foreign data', () => {
    const s = memoryStorage();
    expect(loadLastSession(s)).toBeNull();
    saveLastSession(s, session);
    clearLastSession(s);
    expect(loadLastSession(s)).toBeNull();
    expect(loadLastSession(memoryStorage({ 'ikaros-last-session': '{not json' }))).toBeNull();
    expect(loadLastSession(memoryStorage({ 'ikaros-last-session': JSON.stringify({ v: 99, email: 'x', roleClient: 'y', role: 'z' }) }))).toBeNull();
  });

  it('rejects a record missing a required field rather than resuming as half an identity', () => {
    const s = memoryStorage({ 'ikaros-last-session': JSON.stringify({ v: 1, email: 'a@b.c', roleClient: 'ikaros' }) });
    expect(loadLastSession(s)).toBeNull();
  });
});
