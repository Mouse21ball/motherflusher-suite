// ─── Broke Rescue — pure eligibility rules (Phase 2 Batch 2, finding F1) ────
// A registered player whose server chip balance falls below the cheapest
// meaningful action has no way back except waiting on the hourly bonus.
// The broke rescue is a server-authoritative grant that closes that hole:
//
//   • 1,000 chips, claimable when the server balance is < 100
//   • at most once per 24 hours per account (anchored on lastRescueClaimAt,
//     mirroring the hourly reward's lastHourlyRewardAt machinery)
//   • guest accounts are NOT eligible: the 24h guest reset already refills a
//     broke guest to 25,000, so the rescue defers to that path instead of
//     double-granting (see evaluateRescue / GUEST_RESET below)
//
// This module is pure (no DB, no I/O) so the enforcement rules are unit
// tested directly; storage.claimBrokeRescue applies them inside the same
// row-locked transaction pattern as claimHourlyReward.

export const RESCUE_CHIPS = 1000;
export const RESCUE_BALANCE_THRESHOLD = 100; // claimable when balance < 100
export const RESCUE_COOLDOWN_MS = 24 * 3600 * 1000;

export type RescueBlockReason = 'balance_too_high' | 'cooldown' | 'guest_reset' | 'seated';

export interface RescueFacts {
  chipBalance: number;
  /** Guest = no email AND no password hash — the same predicate the guest
   *  reset job uses to decide an account is reset-covered. */
  isGuestAccount: boolean;
  lastRescueClaimAt: Date | null;
  /** activeTableId is set. Buy-ins debit the wallet, so a seated player can
   *  be wallet-broke while holding a full stack — not broke. */
  isSeated?: boolean;
}

export interface BrokeRescueStatus {
  /** Grant size if claimed. */
  chips: number;
  /** Balance must be strictly below this to claim. */
  balanceThreshold: number;
  /** True when the account class + balance qualify (ignores cooldown). */
  eligible: boolean;
  /** True when the grant can be claimed right now. */
  available: boolean;
  /** Why a claim would be refused right now; null when available. */
  blockedBy: RescueBlockReason | null;
  /** ISO time the cooldown ends (last claim + 24h); null if never claimed. */
  nextAt: string | null;
}

export function evaluateRescue(facts: RescueFacts, now: Date): BrokeRescueStatus {
  const nextAt = facts.lastRescueClaimAt
    ? new Date(facts.lastRescueClaimAt.getTime() + RESCUE_COOLDOWN_MS)
    : null;
  const base = {
    chips: RESCUE_CHIPS,
    balanceThreshold: RESCUE_BALANCE_THRESHOLD,
    nextAt: nextAt?.toISOString() ?? null,
  };

  // Guest accounts defer to the guest-reset path (25,000 refill) — the
  // rescue never double-grants on top of it.
  if (facts.isGuestAccount) {
    return { ...base, eligible: false, available: false, blockedBy: 'guest_reset' };
  }
  // Cooldown precedes the balance check: it is the idempotency guard. A
  // duplicate/concurrent claim right after a successful one must report the
  // cooldown (the hourly claim's ALREADY_CLAIMED semantics), not the
  // post-grant balance the first claim itself created.
  if (nextAt && now.getTime() < nextAt.getTime()) {
    return {
      ...base,
      eligible: facts.chipBalance < RESCUE_BALANCE_THRESHOLD,
      available: false,
      blockedBy: 'cooldown',
    };
  }
  if (facts.chipBalance >= RESCUE_BALANCE_THRESHOLD) {
    return { ...base, eligible: false, available: false, blockedBy: 'balance_too_high' };
  }
  // After the balance check so a seated player with a healthy wallet still
  // reads as "balance too high"; only a wallet-broke seated player sees this.
  if (facts.isSeated) {
    return { ...base, eligible: true, available: false, blockedBy: 'seated' };
  }
  return { ...base, eligible: true, available: true, blockedBy: null };
}

/** Error code a claim attempt must fail with, or null when it may proceed. */
export function rescueClaimErrorCode(facts: RescueFacts, now: Date): string | null {
  const status = evaluateRescue(facts, now);
  if (status.available) return null;
  switch (status.blockedBy) {
    case 'guest_reset': return 'GUEST_RESET';
    case 'balance_too_high': return 'BALANCE_TOO_HIGH';
    case 'cooldown': return 'ON_COOLDOWN';
    case 'seated': return 'SEATED';
    default: return 'NOT_ELIGIBLE';
  }
}
