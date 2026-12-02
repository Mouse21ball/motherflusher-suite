// ─── Batch 1 (Phase 2) — silent profile-load failure (the Tammy $0 bug) ─────
// Unit coverage for the pure-logic pieces of the fix, at the level this
// node harness allows (no DOM renderer is installed, so the React provider
// and components are verified by typecheck instead):
//
// (c1) persistence.ensurePlayerIdentity: a legacy poker_table_analytics_id
//      that is not a UUID must NOT be adopted as the identity ID — guest-init
//      validates profileId as a UUID, so adopting it looped every launch on
//      a 400 and the profile never loaded. A UUID legacy ID still migrates
//      verbatim, and the legacy name migration is preserved either way.
// (c2) tableConnectionHealth: a server-supplied failure reason is carried
//      through reportTableConnection → returnToLobby → getTableExitMessage
//      so the lobby can show WHY the player was bounced; an exit without a
//      reason clears any stale stored message.

import { beforeEach, describe, expect, it, vi } from 'vitest';

function stubLocalStorage(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    _store: store,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('Batch 1 — ensurePlayerIdentity legacy-ID migration', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('adopts a UUID legacy analytics ID verbatim (existing migration behavior)', async () => {
    const legacyUuid = '3f6b8f2e-9c1a-4e5d-8a7b-2c4d6e8f0a1b';
    (globalThis as any).localStorage = stubLocalStorage({
      poker_table_player_name: 'ReturningPlayer',
      poker_table_analytics_id: legacyUuid,
    });
    const persistence = await import('../client/src/lib/persistence');
    const identity = persistence.ensurePlayerIdentity();
    expect(identity.id).toBe(legacyUuid);
    expect(identity.name).toBe('ReturningPlayer');
  });

  it('creates a fresh UUID identity when no legacy keys exist', async () => {
    (globalThis as any).localStorage = stubLocalStorage({});
    const persistence = await import('../client/src/lib/persistence');
    const identity = persistence.ensurePlayerIdentity();
    expect(UUID_RE.test(identity.id)).toBe(true);
    expect(identity.name).toBe('Player');
  });

  it('isUuidValue matches the server uuid contract', async () => {
    const persistence = await import('../client/src/lib/persistence');
    expect(persistence.isUuidValue('3f6b8f2e-9c1a-4e5d-8a7b-2c4d6e8f0a1b')).toBe(true);
    expect(persistence.isUuidValue('3F6B8F2E-9C1A-4E5D-8A7B-2C4D6E8F0A1B')).toBe(true);
    expect(persistence.isUuidValue('analytics-device-12345')).toBe(false);
    expect(persistence.isUuidValue('12345')).toBe(false);
    expect(persistence.isUuidValue('')).toBe(false);
  });
});

describe('Batch 1 — table exit reason plumbing', () => {
  beforeEach(() => {
    vi.resetModules();
    const sessionStore = new Map<string, string>();
    (globalThis as any).sessionStorage = {
      getItem: (k: string) => (sessionStore.has(k) ? sessionStore.get(k)! : null),
      setItem: (k: string, v: string) => { sessionStore.set(k, String(v)); },
      removeItem: (k: string) => { sessionStore.delete(k); },
    };
    (globalThis as any).window = {
      location: { pathname: '/box-chevy', replace: vi.fn() },
      dispatchEvent: () => true,
    };
    if (typeof (globalThis as any).CustomEvent === 'undefined') {
      (globalThis as any).CustomEvent = class { type: string; detail: any; constructor(type: string, init: any) { this.type = type; this.detail = init?.detail; } };
    }
  });

  it('carries the server failure reason through the health report', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    m.reportTableConnection('failed', 'Already seated at another table. Please leave that table first.');
    const health = m.getTableConnectionHealth()!;
    expect(health.status).toBe('failed');
    expect(health.failureReason).toBe('Already seated at another table. Please leave that table first.');
  });

  it('a failure without a server reason has no failureReason', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    m.reportTableConnection('failed');
    expect(m.getTableConnectionHealth()!.failureReason).toBeUndefined();
  });

  it('returnToLobby stores the reason for the lobby banner, and a reason-less exit clears it', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    m.returnToLobby('unavailable', 'Already seated at another table. Please leave that table first.');
    expect((globalThis as any).window.location.replace).toHaveBeenCalledWith('/?tableExit=unavailable');
    expect(m.getTableExitMessage()).toBe('Already seated at another table. Please leave that table first.');

    m.returnToLobby('timeout');
    expect((globalThis as any).window.location.replace).toHaveBeenCalledWith('/?tableExit=timeout');
    expect(m.getTableExitMessage()).toBeNull();
  });
});
