// ─── restoredSeats — seat-ownership rebuild + expiry helpers (Phase 2 round 4, Fix 7) ───
// Chip model (verified against both engines): the WALLET is the bank. A seat's
// stack is a view onto it — funding never debits the wallet; per-hand syncs
// move the wallet by each hand's delta, and a leave settles the unsynced
// remainder (chips − chipsAtHandStart) through syncPlayerLeaveDelta. A restored
// stack therefore carries no money of its own: its owner is rebuilt so the seat
// can be reclaimed, is visible to the cross-table guard, and is settled through
// the same leave contract when it expires (normally a zero delta — restore
// voids the interrupted hand and returns its bets).

export interface ActiveTableOccupant {
  playerId: string;
  tableId: string;
  seatId: string | null;
  modeId: string | null;
  chipBalance: number;
}

export interface RestorableSeat {
  id: string;
  presence?: string;
  chips: number;
}

export interface RestoredSeatAdoption {
  seat: string;
  identityId: string;
  /** Restored stack, clamped to the owner's current wallet. */
  stack: number;
  /** wallet − stack, exactly as ensure*SeatFunded records seatBankroll. */
  bankroll: number;
  /** True when the restored stack exceeded the wallet and was cut to it. */
  clamped: boolean;
}

/**
 * Which active-table records may own which restored seats. Adopted: the record
 * names a seat that exists, is still 'human', and no other record claims.
 * Stale: everything else (missing/released/bot seat, contested seat, unusable
 * wallet) — the caller clears those records conditionally.
 * Bot-presence seats are never adopted: a bot keeps playing hands, and an
 * owner mapping would sync the bot's results into a human wallet.
 */
export function planRestoredSeatAdoption(
  players: readonly RestorableSeat[],
  occupants: readonly ActiveTableOccupant[],
): { adopt: RestoredSeatAdoption[]; stale: ActiveTableOccupant[] } {
  const claims = new Map<string, number>();
  for (const o of occupants) if (o.seatId) claims.set(o.seatId, (claims.get(o.seatId) ?? 0) + 1);

  const adopt: RestoredSeatAdoption[] = [];
  const stale: ActiveTableOccupant[] = [];
  for (const o of occupants) {
    const player = o.seatId ? players.find(p => p.id === o.seatId) : undefined;
    const contested = !!o.seatId && (claims.get(o.seatId) ?? 0) > 1;
    if (!player || player.presence !== 'human' || contested ||
        !Number.isFinite(o.chipBalance) || !Number.isFinite(player.chips)) {
      stale.push(o);
      continue;
    }
    const wallet = Math.max(0, Math.floor(o.chipBalance));
    const stack = Math.max(0, Math.min(player.chips, wallet));
    adopt.push({ seat: player.id, identityId: o.playerId, stack, bankroll: wallet - stack, clamped: stack !== player.chips });
  }
  return { adopt, stale };
}

/**
 * The active-table records that may own seats on one restored table: same
 * table id, and the same mode (or no recorded mode — pre-mode records).
 * Kept here, not inline in the engines, so mode comparisons stay out of the
 * common generic runtime (tests/keptModeEngines.test.ts).
 */
export function occupantsForTable(
  occupants: readonly ActiveTableOccupant[],
  tableId: string,
  modeId: string,
): ActiveTableOccupant[] {
  return occupants.filter(o => o.tableId === tableId && (o.modeId === modeId || o.modeId === null));
}

/** Remove every session mapping that still points at a settled seat. */
export function dropSeatSessions(sessionToSeat: Map<string, string>, seat: string): void {
  for (const [sid, held] of sessionToSeat) if (held === seat) sessionToSeat.delete(sid);
}

/** Retry schedule for a failed expiry settlement: 30 s doubling, capped at 5 min, never abandoned. */
export const EXPIRY_SETTLE_RETRY_BASE_MS = 30_000;
export const EXPIRY_SETTLE_RETRY_MAX_MS = 5 * 60_000;
export function expiryRetryDelayMs(attempt: number): number {
  return Math.min(EXPIRY_SETTLE_RETRY_MAX_MS, EXPIRY_SETTLE_RETRY_BASE_MS * 2 ** Math.max(0, attempt));
}
