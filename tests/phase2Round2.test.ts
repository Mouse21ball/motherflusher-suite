import { describe, it, expect, vi, afterEach } from 'vitest';
import { evaluateRescue, rescueClaimErrorCode } from '../server/brokeRescue';
import { planLegacyIdReplacement, generateProfileId } from '../client/src/lib/persistence';
import { ProfileLoadError, classifyProfileLoadFailure } from '../client/src/lib/profileLoadError';
import { isChunkLoadError, reloadOnce } from '../client/src/lib/lazyWithRetry';
import { isNativeShell } from '../client/src/lib/nativeShell';
import {
  SocketLiveness, STALE_AFTER_MS, nextBackoffMs, nextGameBackoffMs, GAME_BACKOFF_MAX_MS,
  type LivenessSocket,
} from '../client/src/lib/socketLiveness';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

afterEach(() => { vi.unstubAllGlobals(); });

describe('SF1 — rescue refused while seated', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const broke = { chipBalance: 50, isGuestAccount: false, lastRescueClaimAt: null };

  it('wallet-broke + seated → SEATED, eligible but not available', () => {
    expect(evaluateRescue({ ...broke, isSeated: true }, now))
      .toMatchObject({ eligible: true, available: false, blockedBy: 'seated' });
    expect(rescueClaimErrorCode({ ...broke, isSeated: true }, now)).toBe('SEATED');
  });
  it('same player unseated (or flag omitted) may claim', () => {
    expect(rescueClaimErrorCode({ ...broke, isSeated: false }, now)).toBeNull();
    expect(rescueClaimErrorCode(broke, now)).toBeNull();
  });
  it('cooldown outranks seated (idempotency guard stays first)', () => {
    const last = new Date(now.getTime() - 3_600_000);
    expect(rescueClaimErrorCode({ ...broke, isSeated: true, lastRescueClaimAt: last }, now)).toBe('ON_COOLDOWN');
  });
  it('a seated player with a healthy wallet reads BALANCE_TOO_HIGH', () => {
    expect(rescueClaimErrorCode({ ...broke, chipBalance: 500, isSeated: true }, now)).toBe('BALANCE_TOO_HIGH');
  });
  it('guest outranks everything', () => {
    expect(rescueClaimErrorCode({ ...broke, isGuestAccount: true, isSeated: true }, now)).toBe('GUEST_RESET');
  });
});

describe('V3 — legacy ids are never destroyed client-side', () => {
  type Identity = NonNullable<Parameters<typeof planLegacyIdReplacement>[0]>;
  const legacy = { id: 'guest_1700000000000_ab12cd', name: 'Tammy', avatarSeed: 'guest_17', createdAt: 1 } as Identity;
  const uuid = '3f2b8c1e-9d4a-4b7e-8f21-0c6d5e4a3b2c';

  it('never replaces a UUID id, even if named', () => {
    expect(planLegacyIdReplacement({ ...legacy, id: uuid }, uuid)).toBeNull();
  });
  it('never replaces an id the server did not name (compare-and-swap)', () => {
    expect(planLegacyIdReplacement(legacy, 'some_other_id')).toBeNull();
  });
  it('replaces only the confirmed-unknown id, keeping every other field', () => {
    const next = planLegacyIdReplacement(legacy, legacy.id, () => uuid);
    expect(next).toEqual({ ...legacy, id: uuid });
  });
  it('no stored identity → nothing to replace', () => {
    expect(planLegacyIdReplacement(null, legacy.id)).toBeNull();
  });
  it('generateProfileId: v4 via randomUUID, getRandomValues, and last resort', () => {
    expect(generateProfileId()).toMatch(V4);
    vi.stubGlobal('crypto', { getRandomValues: (b: Uint8Array) => { b.fill(0xab); return b; } });
    expect(generateProfileId()).toMatch(V4);
    vi.stubGlobal('crypto', undefined);
    expect(generateProfileId()).toMatch(V4);
  });
});

describe('SF7 — loadError classified from HTTP status', () => {
  it('403 → guest_locked; just_logged_out → signed_out', () => {
    expect(classifyProfileLoadFailure(new ProfileLoadError(403, null, 'locked'))).toBe('guest_locked');
    expect(classifyProfileLoadFailure(new Error('just_logged_out'))).toBe('signed_out');
  });
  it('404 LEGACY_ID_UNKNOWN → legacy_unknown; plain 404 → error', () => {
    expect(classifyProfileLoadFailure(new ProfileLoadError(404, 'LEGACY_ID_UNKNOWN', 'x', 'id'))).toBe('legacy_unknown');
    expect(classifyProfileLoadFailure(new ProfileLoadError(404, null, 'x'))).toBe('error');
  });
  it('a leftover guest_locked flag no longer masks a 500 or a network failure', () => {
    vi.stubGlobal('localStorage', { getItem: () => '1', setItem() {}, removeItem() {} });
    expect(classifyProfileLoadFailure(new ProfileLoadError(500, null, 'boom'))).toBe('error');
    expect(classifyProfileLoadFailure(new TypeError('Failed to fetch'))).toBe('error');
  });
});

describe('B2 — chunk-load recovery', () => {
  it('recognises chunk failures across engines, not ordinary crashes', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Leaderboard-a1b2.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(false);
  });
  it('reloads once, then refuses inside the 60 s guard (no reload loop)', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    expect(reloadOnce(100_000)).toBe(true);
    expect(reloadOnce(130_000)).toBe(false);
    expect(reloadOnce(200_001)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
  it('storage unavailable → no reload (boundary shows manual RELOAD)', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('denied'); }, setItem() {} });
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    expect(reloadOnce()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('SF2 — native shell detection', () => {
  it('true only inside the native platform', () => {
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } });
    expect(isNativeShell()).toBe(true);
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => false } });
    expect(isNativeShell()).toBe(false);
    vi.stubGlobal('window', {});
    expect(isNativeShell()).toBe(false);
  });
});

describe('SF3/SF4 — watchdog abandons immediately; game backoff capped', () => {
  function fakeSocket(): LivenessSocket {
    return { readyState: 1, send: vi.fn(), close: vi.fn(), onopen: null, onmessage: null, onerror: null, onclose: null };
  }

  it('stale socket: handlers detached, host onclose runs once, synchronously, as 1006', () => {
    let t = 0;
    const s = fakeSocket();
    const hostClose = vi.fn();
    s.onclose = hostClose;
    s.onmessage = vi.fn();
    const live = new SocketLiveness({ now: () => t });
    live.attach(s);
    t = STALE_AFTER_MS;
    expect(live.checkNow()).toBe(true);
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(hostClose).toHaveBeenCalledTimes(1);
    expect(hostClose.mock.calls[0][0]).toMatchObject({ code: 1006, wasClean: false });
    expect(s.onclose).toBeNull();
    expect(s.onmessage).toBeNull();
    expect(live.checkNow()).toBe(false); // declared once
  });

  it('a fresh socket after reconnect gets a full stale window', () => {
    let t = 0;
    const live = new SocketLiveness({ now: () => t });
    live.attach(fakeSocket());
    t = STALE_AFTER_MS;
    live.checkNow();
    const next = fakeSocket();
    live.attach(next);
    t += STALE_AFTER_MS - 1;
    expect(live.checkNow()).toBe(false);
  });

  it('game backoff never exceeds 8 s; spectate keeps 30 s', () => {
    for (let a = 0; a <= 12; a++) expect(nextGameBackoffMs(a, () => 1)).toBeLessThanOrEqual(GAME_BACKOFF_MAX_MS);
    expect(nextGameBackoffMs(12, () => 0)).toBe(GAME_BACKOFF_MAX_MS / 2);
    expect(nextBackoffMs(12, () => 1)).toBe(30_000);
  });
});
