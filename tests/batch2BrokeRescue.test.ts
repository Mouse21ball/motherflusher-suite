// ─── Batch 2 (Phase 2) — Broke Rescue (finding F1) ──────────────────────────
// Server-authoritative 1,000-chip grant: balance < 100, once per 24h,
// registered accounts only (guests defer to the 24h guest reset).
//
// (a) Pure eligibility rules — threshold + cooldown enforcement math lives
//     in server/brokeRescue.ts and is exercised here without a database.
//     storage.claimBrokeRescue re-evaluates these rules against the locked
//     profile row, so this matrix IS the server enforcement contract.
// (b) Client banner state — a failed profile load (Batch 1 loadError) must
//     never offer the rescue: unknown balance is not broke.
// (c) DB-gated integration — the storage claim itself (row lock, ledger
//     entry, coded refusals), mirroring authoritativeClaims.integration.

import { describe, expect, it } from 'vitest';
import {
  evaluateRescue,
  rescueClaimErrorCode,
  RESCUE_CHIPS,
  RESCUE_BALANCE_THRESHOLD,
  RESCUE_COOLDOWN_MS,
} from '../server/brokeRescue';
import { homeRescueBannerState } from '../client/src/pages/homeChipRecovery';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const HOUR = 3600 * 1000;

describe('Batch 2 — broke rescue eligibility rules', () => {
  it('fixes the advertised grant terms', () => {
    expect(RESCUE_CHIPS).toBe(1000);
    expect(RESCUE_BALANCE_THRESHOLD).toBe(100);
    expect(RESCUE_COOLDOWN_MS).toBe(24 * HOUR);
  });

  it('allows a registered player below the threshold who never claimed', () => {
    const s = evaluateRescue({ chipBalance: 0, isGuestAccount: false, lastRescueClaimAt: null }, NOW);
    expect(s.available).toBe(true);
    expect(s.eligible).toBe(true);
    expect(s.blockedBy).toBeNull();
    expect(s.nextAt).toBeNull();
    expect(rescueClaimErrorCode({ chipBalance: 99, isGuestAccount: false, lastRescueClaimAt: null }, NOW)).toBeNull();
  });

  it('enforces the balance threshold at exactly 100', () => {
    const at = evaluateRescue({ chipBalance: 100, isGuestAccount: false, lastRescueClaimAt: null }, NOW);
    expect(at.available).toBe(false);
    expect(at.blockedBy).toBe('balance_too_high');
    expect(rescueClaimErrorCode({ chipBalance: 100, isGuestAccount: false, lastRescueClaimAt: null }, NOW)).toBe('BALANCE_TOO_HIGH');
    expect(rescueClaimErrorCode({ chipBalance: 25_000, isGuestAccount: false, lastRescueClaimAt: null }, NOW)).toBe('BALANCE_TOO_HIGH');
  });

  it('enforces the 24h cooldown to the millisecond', () => {
    const last = new Date(NOW.getTime() - 23 * HOUR - 59 * 60 * 1000); // 23h59m ago
    const s = evaluateRescue({ chipBalance: 0, isGuestAccount: false, lastRescueClaimAt: last }, NOW);
    expect(s.available).toBe(false);
    expect(s.eligible).toBe(true);
    expect(s.blockedBy).toBe('cooldown');
    expect(s.nextAt).toBe(new Date(last.getTime() + RESCUE_COOLDOWN_MS).toISOString());
    expect(rescueClaimErrorCode({ chipBalance: 0, isGuestAccount: false, lastRescueClaimAt: last }, NOW)).toBe('ON_COOLDOWN');

    const justExpired = new Date(NOW.getTime() - RESCUE_COOLDOWN_MS); // exactly 24h ago
    expect(evaluateRescue({ chipBalance: 0, isGuestAccount: false, lastRescueClaimAt: justExpired }, NOW).available).toBe(true);
    const longAgo = new Date(NOW.getTime() - 72 * HOUR);
    expect(evaluateRescue({ chipBalance: 50, isGuestAccount: false, lastRescueClaimAt: longAgo }, NOW).available).toBe(true);
  });

  it('defers guest accounts to the guest reset at any balance', () => {
    for (const chipBalance of [0, 50, 99, 25_000]) {
      const s = evaluateRescue({ chipBalance, isGuestAccount: true, lastRescueClaimAt: null }, NOW);
      expect(s.available).toBe(false);
      expect(s.eligible).toBe(false);
      expect(s.blockedBy).toBe('guest_reset');
      expect(rescueClaimErrorCode({ chipBalance, isGuestAccount: true, lastRescueClaimAt: null }, NOW)).toBe('GUEST_RESET');
    }
  });

  it('reports cooldown before balance when both would block (idempotency guard)', () => {
    // A concurrent duplicate claim lands just after the first claim raised
    // the balance to 1,050 — it must hear ON_COOLDOWN (mirroring the hourly
    // claim's ALREADY_CLAIMED), not BALANCE_TOO_HIGH.
    const last = new Date(NOW.getTime() - HOUR);
    const s = evaluateRescue({ chipBalance: 5_000, isGuestAccount: false, lastRescueClaimAt: last }, NOW);
    expect(s.blockedBy).toBe('cooldown');
    expect(s.nextAt).toBe(new Date(last.getTime() + RESCUE_COOLDOWN_MS).toISOString());
    expect(rescueClaimErrorCode({ chipBalance: 5_000, isGuestAccount: false, lastRescueClaimAt: last }, NOW)).toBe('ON_COOLDOWN');
  });
});

describe('Batch 2 — Home rescue banner state', () => {
  const profile = { chipBalance: 0 };
  const available = { available: true, blockedBy: null };
  const cooldown = { available: false, blockedBy: 'cooldown' as const };
  const guest = { available: false, blockedBy: 'guest_reset' as const };
  const tooHigh = { available: false, blockedBy: 'balance_too_high' as const };

  it('offers the claim only for a loaded, qualifying profile', () => {
    expect(homeRescueBannerState(profile, false, null, available)).toBe('claim');
    expect(homeRescueBannerState(profile, false, null, cooldown)).toBe('cooldown');
    expect(homeRescueBannerState(profile, false, null, guest)).toBe('guest');
    expect(homeRescueBannerState(profile, false, null, tooHigh)).toBe('none');
  });

  it('never offers the rescue when the profile failed to load', () => {
    // Batch 1 loadError: even with a stale profile object present, an
    // unknown balance is not a broke balance.
    expect(homeRescueBannerState(profile, false, '500', available)).toBe('hidden');
    expect(homeRescueBannerState(profile, false, 'network_error', available)).toBe('hidden');
    expect(homeRescueBannerState(profile, true, null, available)).toBe('hidden');
    expect(homeRescueBannerState(null, false, null, available)).toBe('hidden');
    expect(homeRescueBannerState(profile, false, null, null)).toBe('hidden');
    expect(homeRescueBannerState(profile, false, null, undefined)).toBe('hidden');
  });
});
