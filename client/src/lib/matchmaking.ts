/**
 * Matchmaking status (Dot P0 WS1): honest states for Quick Play /
 * auto-seat, driven by the real request lifecycle.
 *
 * SEARCHING — the /api/tables lookup is in flight.
 * MATCHED   — a real open table was found; counts come from the feed.
 * CREATED   — no open table; a fresh bot table code was generated
 *             client-side (the table itself exists only once the
 *             table page mounts and joins over the socket).
 * FAILED    — lookup timed out or errored; retry or open fresh.
 *
 * Cancel semantics: nothing is reserved server-side before navigation
 * (the seat is taken by the table page's socket join), so cancelling
 * in SEARCHING/MATCHED/CREATED simply abandons the attempt — no seat
 * to leave, no orphan reservation. The attempt id guards against a
 * late fetch resolution resurrecting a cancelled attempt.
 */

import { isYardHours } from '@shared/yardHours';

export type SeatedModeId = 'badugi' | 'flushed_up' | 'box_chevy';

export const SEATED_MODE_PATH: Record<SeatedModeId, string> = {
  badugi: '/badugi',
  flushed_up: '/flushedup',
  box_chevy: '/box-chevy',
};

export const SEATED_MODE_NAME: Record<SeatedModeId, string> = {
  badugi: 'Badugi',
  flushed_up: 'Flushed Up',
  box_chevy: 'Box Chevy',
};

/** Normalize card/engine ids ('flushedup', 'box-chevy') to engine ids. */
export function seatedModeId(value: unknown): SeatedModeId | null {
  switch (value) {
    case 'badugi': return 'badugi';
    case 'flushedup':
    case 'flushed_up': return 'flushed_up';
    case 'box-chevy':
    case 'box_chevy': return 'box_chevy';
    default: return null;
  }
}

// ── Last-mode memory (returning players only) ────────────────────────────────
// First-ever Quick Play keeps its current behavior (most-populated open
// table, fresh Badugi fallback) — D-02 is undecided, so no stored mode
// means no change. Once a player has seated in a mode, SIT DOWN targets
// that mode.

export const LAST_MODE_KEY = 'cgp_last_mode';

interface ModeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): ModeStorage | null {
  try { return localStorage; } catch { return null; }
}

export function readLastMode(storage: ModeStorage | null = defaultStorage()): SeatedModeId | null {
  if (!storage) return null;
  try { return seatedModeId(storage.getItem(LAST_MODE_KEY)); } catch { return null; }
}

export function recordLastMode(mode: unknown, storage: ModeStorage | null = defaultStorage()): void {
  const id = seatedModeId(mode);
  if (!id || !storage) return;
  try { storage.setItem(LAST_MODE_KEY, id); } catch {}
}

// ── Table selection ──────────────────────────────────────────────────────────

export interface MatchmakingTableLike {
  tableId: string;
  modeId: string;
  phase: string;
  humanCount: number;
  botCount?: number;
  playerCount?: number;
  maxPlayers?: number;
  isInviteOnly?: boolean;
}

function joinable<T extends MatchmakingTableLike>(tables: readonly T[], watching: boolean): T[] {
  return tables.filter(t =>
    seatedModeId(t.modeId) !== null &&
    (watching || t.phase === 'WAITING') &&
    t.humanCount > 0 &&
    (watching || t.humanCount < (t.maxPlayers ?? 5)) &&
    !t.isInviteOnly);
}

export interface PickTableOptions {
  /** Override the Yard Hours check (tests); defaults to the live ET window. */
  yardHours?: boolean;
}

/**
 * Table ordering. Outside Yard Hours: most humans first (unchanged).
 * During Yard Hours (8–10 PM ET): real PvP first — tables with ≥2 humans
 * outrank a lone human sitting with bots, then most humans, then fewest
 * bots, so prime-time arrivals concentrate at real tables.
 */
function compareTables(yardHours: boolean) {
  return (a: MatchmakingTableLike, b: MatchmakingTableLike): number => {
    if (yardHours) {
      const realA = a.humanCount >= 2 ? 1 : 0;
      const realB = b.humanCount >= 2 ? 1 : 0;
      if (realA !== realB) return realB - realA;
    }
    if (b.humanCount !== a.humanCount) return b.humanCount - a.humanCount;
    return yardHours ? (a.botCount ?? 0) - (b.botCount ?? 0) : 0;
  };
}

/** Best open table for one mode (most humans), or null. */
export function pickModeTable<T extends MatchmakingTableLike>(
  tables: readonly T[],
  mode: SeatedModeId,
  watching = false,
  opts: PickTableOptions = {},
): T | null {
  const yardHours = opts.yardHours ?? isYardHours();
  const best = joinable(tables, watching)
    .filter(t => seatedModeId(t.modeId) === mode)
    .sort(compareTables(yardHours));
  return best[0] ?? null;
}

/**
 * SIT DOWN target from the live feed: returning players get their last
 * mode's best open table; first-ever players keep the most-populated
 * open table across seated modes.
 */
export function pickQuickJoinTable<T extends MatchmakingTableLike>(
  tables: readonly T[],
  lastMode: SeatedModeId | null,
  opts: PickTableOptions = {},
): T | null {
  const yardHours = opts.yardHours ?? isYardHours();
  if (yardHours) {
    // Prime time: a real table (≥2 humans) in any seated mode beats a
    // lone-human table in the player's last mode — concentration is the
    // whole point of the window. No real table anywhere → last-mode
    // behavior below, unchanged.
    const real = joinable(tables, false)
      .filter(t => t.humanCount >= 2)
      .sort(compareTables(true));
    if (real[0]) return real[0];
  }
  if (lastMode) return pickModeTable(tables, lastMode, false, { yardHours });
  const best = joinable(tables, false).sort(compareTables(yardHours));
  return best[0] ?? null;
}

// ── State machine ────────────────────────────────────────────────────────────

export type MatchmakingState =
  | { stage: 'idle' }
  | { stage: 'searching'; attempt: number; mode: SeatedModeId; watching: boolean }
  | { stage: 'matched'; attempt: number; mode: SeatedModeId; watching: boolean; tableId: string; humanCount: number; botCount: number; url: string }
  | { stage: 'created'; attempt: number; mode: SeatedModeId; watching: boolean; tableId: string; url: string }
  | { stage: 'failed'; attempt: number; mode: SeatedModeId; watching: boolean; reason: 'timeout' | 'error' };

export type MatchmakingEvent =
  | { type: 'start'; attempt: number; mode: SeatedModeId; watching: boolean }
  | { type: 'matched'; attempt: number; tableId: string; humanCount: number; botCount: number; url: string }
  | { type: 'created'; attempt: number; tableId: string; url: string }
  | { type: 'failed'; attempt: number; reason: 'timeout' | 'error' }
  | { type: 'cancel' };

export const MATCHMAKING_IDLE: MatchmakingState = { stage: 'idle' };

export function matchmakingReducer(state: MatchmakingState, event: MatchmakingEvent): MatchmakingState {
  switch (event.type) {
    case 'start':
      // Double-tap guard: a live attempt owns the overlay until it
      // resolves, fails, or is cancelled. Retry from failed is a start.
      if (state.stage !== 'idle' && state.stage !== 'failed') return state;
      return { stage: 'searching', attempt: event.attempt, mode: event.mode, watching: event.watching };
    case 'matched':
      if (state.stage !== 'searching' || state.attempt !== event.attempt) return state;
      return { ...state, stage: 'matched', tableId: event.tableId, humanCount: event.humanCount, botCount: event.botCount, url: event.url };
    case 'created':
      if ((state.stage !== 'searching' && state.stage !== 'failed') || state.attempt !== event.attempt) return state;
      return { stage: 'created', attempt: state.attempt, mode: state.mode, watching: state.watching, tableId: event.tableId, url: event.url };
    case 'failed':
      if (state.stage !== 'searching' || state.attempt !== event.attempt) return state;
      return { ...state, stage: 'failed', reason: event.reason };
    case 'cancel':
      return MATCHMAKING_IDLE;
  }
}

/** True while an attempt owns the overlay (blocks new starts). */
export function matchmakingBusy(state: MatchmakingState): boolean {
  return state.stage === 'searching' || state.stage === 'matched' || state.stage === 'created';
}

// ── Lookup resolution ────────────────────────────────────────────────────────

export type MatchmakingOutcome =
  | { kind: 'matched'; table: MatchmakingTableLike }
  | { kind: 'created' }
  | { kind: 'failed'; reason: 'timeout' | 'error' }
  | { kind: 'cancelled' };

export const MATCHMAKING_TIMEOUT_MS = 8000;

/**
 * Run the /api/tables lookup with a hard timeout. The injected fetch
 * receives an AbortSignal that fires on timeout or caller cancel.
 * A non-OK response is a failure (the old flow silently created a
 * table; the failure card now offers retry or an explicit fresh table).
 */
export async function resolveMatchmaking(
  mode: SeatedModeId,
  watching: boolean,
  fetchTables: (signal: AbortSignal) => Promise<MatchmakingTableLike[]>,
  opts: { timeoutMs?: number; signal?: AbortSignal; yardHours?: boolean } = {},
): Promise<MatchmakingOutcome> {
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? MATCHMAKING_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  try {
    const tables = await fetchTables(controller.signal);
    const table = pickModeTable(tables, mode, watching, { yardHours: opts.yardHours });
    return table ? { kind: 'matched', table } : { kind: 'created' };
  } catch {
    if (timedOut) return { kind: 'failed', reason: 'timeout' };
    if (opts.signal?.aborted) return { kind: 'cancelled' };
    return { kind: 'failed', reason: 'error' };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onCallerAbort);
  }
}
