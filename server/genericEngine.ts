// ─── Generic Server-Authoritative Game Engine ─────────────────────────────────
// Shared table runtime; Flushed Up and Box Chevy own their mechanics.
// Same seat/session model as the Badugi engine, parameterized by GameMode.

import type { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import type { GameState, Player, CardType, GamePhase, PlayerStatus, Declaration, ChatMessage, ReactionEvent, GameMode } from '../shared/gameTypes';
import { FlushedUpEngine } from './flushedUpEngine';
import { BoxChevyEngine } from './boxChevyEngine';
import type { ModeEngine } from './modeEngine';
import { engineLog } from './engineLog';
import { applyRake } from './utils/rake';
import { applyGenericDraw } from './utils/genericDraw';
import { availableStreakSeat, claimSeatStreak, confirmedWinStreaks, releaseSeatStreak } from './utils/tableWinStreaks';
import { takeAnte } from '../shared/engine/botUtils';
import { sidePotsForShowdown } from '../shared/engine/sidePots';
import { actionableBettingPlayerId } from '../shared/engine/bettingTurns';
import { canStartNextHand, hasFundedHuman } from '../shared/tableStartEligibility';
import {
  scheduleGenericSave,
  loadPersistedGenericTables,
  deletePersistedGenericTable,
  type RestoredGenericTable,
} from './tablePersistence';
import { planRestoredSeatAdoption, dropSeatSessions, expiryRetryDelayMs, occupantsForTable, type ActiveTableOccupant } from './restoredSeats';
import { storage } from './storage';
import { getModeBotThinkDelay, getBotName, botTier } from '../shared/engine/botUtils';
import { filterChatMessage } from './chatFilter';
import { secureShuffleInPlace } from './utils/secureShuffle';
import { makeBotPlayer } from './utils/botPlayer';
import { scheduleBotBanter } from './utils/botBanter';
import { clampBuyIn, getBuyInBounds, getStakeTier, getStakeTierId, meetsMinimumBet, type StakeTierId } from '../shared/stakeTiers';
import { resolveGiftSeats } from './personalChipGifts';
import {
  getTableRebuyBustEvent,
  markTableRebuyEventClaimed,
  markTableRebuyEventFunded,
  resolveLegacyTableRebuy,
  runIdempotentTableRebuyRequest,
  type TableRebuyBustEvent,
} from './tableRebuyRequests';

// ─── Mode registry ────────────────────────────────────────────────────────────

const MODE_REGISTRY: Record<string, ModeEngine> = {
  flushed_up: FlushedUpEngine,
  box_chevy: BoxChevyEngine,
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createDeck(): CardType[] {
  const suits: CardType['suit'][] = ['hearts', 'diamonds', 'clubs', 'spades'];
  const ranks: CardType['rank'][] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const deck: CardType[] = [];
  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ suit, rank, isHidden: false });
    }
  }
  return secureShuffleInPlace(deck);
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function addMsg(state: GameState, text: string, isResolution = false): GameState {
  return {
    ...state,
    messages: [...state.messages, { id: makeId(), text, time: Date.now(), isResolution }].slice(-10),
  };
}

// ─── Sole-survivor helper (Parts 3/5) ────────────────────────────────────────
function checkSoleSurvivor(players: Player[]): Player | null {
  const active = players.filter(p => p.status === 'active');
  return active.length === 1 ? active[0] : null;
}

function getDealerIndex(players: Player[]): number {
  const idx = players.findIndex(p => p.isDealer);
  return idx === -1 ? 0 : idx;
}

function getNextActivePlayerIndex(players: Player[], currentIndex: number, skipAllIn = true): number {
  let nextIdx = (currentIndex + 1) % players.length;
  let count = 0;
  while (count < players.length) {
    const p = players[nextIdx];
    if (p.status === 'active' && (!skipAllIn || p.chips > 0)) break;
    nextIdx = (nextIdx + 1) % players.length;
    count++;
  }
  // Exhausted all slots with skipAllIn=true: relax the all-in constraint and
  // try again so we never assign activePlayerId to a folded/sitting_out player.
  if (count >= players.length && skipAllIn) {
    nextIdx = (currentIndex + 1) % players.length;
    for (let i = 0; i < players.length; i++) {
      if (players[nextIdx].status === 'active') break;
      nextIdx = (nextIdx + 1) % players.length;
    }
  }
  return nextIdx;
}

function moveDealer(players: Player[]): Player[] {
  const cur = getDealerIndex(players);
  const next = getNextActivePlayerIndex(players, cur);
  return players.map((p, i) => ({ ...p, isDealer: i === next }));
}

// ─── Round-over check ─────────────────────────────────────────────────────────

function isPhaseRoundOver(state: GameState): boolean {
  const { phase, players, currentBet } = state;

  if (phase === 'ANTE') {
    return players.filter(p => p.status === 'active').every(p => p.hasActed);
  }

  if (phase.startsWith('DRAW') || phase === 'DECLARE') {
    return players.filter(p => p.status === 'active').every(p => p.hasActed);
  }

  // Betting rounds
  if (phase.startsWith('BET')) {
    const active = players.filter(p => p.status === 'active' && p.chips > 0);
    return active.every(p => p.hasActed) && active.every(p => p.bet === currentBet);
  }

  return false;
}

// ─── Join window ──────────────────────────────────────────────────────────────
const JOIN_WINDOW_MS = 30_000;
const RECONNECT_TIMEOUT_MS = 180_000; // Detroit 2026-10-18: was 60s — too short for phone hiccups. Industry standard is 2-5 min.
// Bot names: per-table, derived from tableId+seatId via getBotName().

// ─── Flushed Up bot names ─────────────────────────────────────────────────────

// ─── Initial state ────────────────────────────────────────────────────────────

function makeInitialPlayers(isClubTable = false): Player[] {
  const empty = isClubTable ? 'open' as const : 'reserved' as const;
  return [
    { id: 'p1', name: 'Open', presence: empty,   chips: 0, bet: 0, totalBet: 0, cards: [], status: 'sitting_out', isDealer: false, declaration: null, hasActed: false },
    { id: 'p2', name: 'Open', presence: empty,   chips: 10000, bet: 0, totalBet: 0, cards: [], status: 'sitting_out', isDealer: false, declaration: null, hasActed: false },
    { id: 'p3', name: 'Open', presence: empty,   chips: 10000, bet: 0, totalBet: 0, cards: [], status: 'sitting_out', isDealer: false, declaration: null, hasActed: false },
    { id: 'p4', name: 'Open', presence: empty,   chips: 10000, bet: 0, totalBet: 0, cards: [], status: 'sitting_out', isDealer: true,  declaration: null, hasActed: false },
    { id: 'p5', name: 'Open', presence: empty,   chips: 10000, bet: 0, totalBet: 0, cards: [], status: 'sitting_out', isDealer: false, declaration: null, hasActed: false },
  ];
}

function convertReservedToBots(table: GenericTable): void {
  if (table.crewId) return;
  if (!table.botsEnabled) return;
  const hasReserved = table.state.players.some(p => p.presence === 'reserved');
  if (!hasReserved) return;
  table.state = {
    ...table.state,
    players: table.state.players.map(p =>
      p.presence === 'reserved'
        ? makeFundedBotPlayer(p, getBotName(table.tableId, p.id), 'active')
        : p
    ),
  };
  table.joinWindowEndsAt = 0;
}

// Stranded-table healing (Detroit 2026-10-22): tables parked by the
// pre-repair settle semantics can hold funded, chipped players at
// 'sitting_out' with no path back in. Before the eligibility checks
// on the start paths, restore exactly the seats the eligibility rule
// itself accepts: parked BOT seats with chips (same gates as seat
// conversion — botsEnabled, non-club), and the requesting human's
// own seat when funded with chips (their DEAL ME IN tap is the
// opt-in). Nobody else is touched: other humans' sit-outs, unfunded
// seats, and chip-less seats stay parked.
function healStrandedSeats(table: GenericTable, requestingSeatId?: string): void {
  let changed = false;
  const players = table.state.players.map(p => {
    if (p.status !== 'sitting_out' || p.chips <= 0) return p;
    if (p.presence === 'bot' && table.botsEnabled && !table.crewId) {
      changed = true;
      return { ...p, status: 'active' as PlayerStatus };
    }
    if (requestingSeatId && p.id === requestingSeatId && p.presence === 'human' && table.fundedSeats.has(p.id)) {
      changed = true;
      return { ...p, status: 'active' as PlayerStatus };
    }
    return p;
  });
  if (changed) table.state = { ...table.state, players };
}

// Quick-fill: immediately seat bots up to the human-count-aware cap.
// 1 human → 2 bots; 2 humans → 1 bot; 3+ humans → 0 bots.
// Remaining reserved seats stay open so real players can join at any time.
/** Seat a bot WITH its stack at a LOBBY conversion (reserved seat →
 *  bot, between hands). makeBotPlayer spreads the seat as-is, and the
 *  seat template starts p1 at chips 0 (genericEngine makeInitialPlayers)
 *  — a bot converting onto p1 inherited 0 and broadcast it for the whole
 *  pre-hand window (chipstrace MVJEJZ7F: 81 snapshots at 0) until the
 *  hand-start sync restocked it to 10,000. Funding at conversion with
 *  that same standard stack is value-neutral — identical chips when
 *  the hand starts, so no hand's accounting changes; the 0 simply
 *  never shows. LOBBY SITES ONLY: the mid-hand takeover conversions
 *  (leave/disconnect handoffs) deliberately keep the seat's real stack,
 *  including a legitimate all-in 0. */
function makeFundedBotPlayer(p: Player, name: string, status?: Player['status']): Player {
  const bot = makeBotPlayer(p, name, status);
  return bot.chips > 0 ? bot : { ...bot, chips: 10000 };
}

function quickFillBots(table: GenericTable): void {
  console.log(`[quickFillBots] tableId: ${table.tableId} crewId: ${table.crewId ?? 'none'} botsEnabled: ${table.botsEnabled}`);
  if (table.crewId) return;
  if (!table.botsEnabled) return;
  const reserved = table.state.players.filter(p => p.presence === 'reserved');
  if (reserved.length === 0) return;
  const humanCount = table.state.players.filter(p => p.presence === 'human').length;
  const botCount   = table.state.players.filter(p => p.presence === 'bot').length;
  const maxBots    = humanCount >= 3 ? 0 : humanCount >= 2 ? 1 : 2;
  const allowedBots = Math.min(maxBots, Math.max(0, table.maxPlayers - humanCount - botCount));
  const toFill     = reserved.slice(0, allowedBots);
  if (toFill.length === 0) return;
  const fillIds = new Set(toFill.map(p => p.id));
  table.state = {
    ...table.state,
    players: table.state.players.map(p => {
      if (p.presence !== 'reserved' || !fillIds.has(p.id)) return p;
      return makeFundedBotPlayer(p, getBotName(table.tableId, p.id), 'active');
    }),
  };
  table.joinWindowEndsAt = 0;
}

// Convert exactly ONE reserved seat (lowest id) to a bot.
// Bot ceiling: 1 human → max 2 bots; 2 humans → max 1 bot; 3+ humans → 0 bots.
// Also respects botsEnabled and maxPlayers from host settings.
function convertOneReservedToBot(table: GenericTable): boolean {
  if (table.crewId) return false;
  if (!table.botsEnabled) return false;
  const reserved = table.state.players.filter(p => p.presence === 'reserved');
  if (reserved.length === 0) return false;
  const humanCount = table.state.players.filter(p => p.presence === 'human').length;
  const botCount   = table.state.players.filter(p => p.presence === 'bot').length;
  if (humanCount + botCount >= table.maxPlayers) return false;
  const maxBots    = humanCount >= 3 ? 0 : humanCount >= 2 ? 1 : 2;
  if (botCount >= maxBots) return false;
  const first = reserved[0];
  if (!first) return false;
  table.state = {
    ...table.state,
    players: table.state.players.map(p =>
      p.id === first.id
        ? makeFundedBotPlayer(p, getBotName(table.tableId, p.id), 'active')
        : p
    ),
  };
  return true;
}

// ─── Universal bot fill + auto-start ─────────────────────────────────────────
// Default bot-fill utility. Individual engines can supply their own scheduler:
//   8 s → seat first bot (or auto-start if 2+ players already present)
//   every 1.5 s → seat next bot until human-count cap is reached
//   2 s after cap → autoStartHand (which fills any remaining reserved seats)
// Uses table.botFillTimer so the human "Start" click can cancel it cleanly.
function scheduleUniversalBotFill(key: string): void {
  const t0 = tables.get(key);
  if (!t0) return;
  if (t0.botFillTimer) { clearTimeout(t0.botFillTimer); t0.botFillTimer = undefined; }

  const scheduleAutoStart = (t: GenericTable) => {
    const active = t.state.players.filter(p => p.presence === 'bot' || p.presence === 'human');
    if (active.length < 2) {
      // Not enough active players yet — try one more fill pass before giving up.
      // This guards against the case where convertOneReservedToBot returned false
      // on the previous tick (e.g. player disconnected mid-fill, changing humanCount).
      const hasReserved = t.state.players.some(p => p.presence === 'reserved');
      if (hasReserved && t.botsEnabled && !t.crewId) {
        t.botFillTimer = setTimeout(fillOne, 1_500);
      }
      return;
    }
    t.botFillTimer = setTimeout(() => {
      const t2 = tables.get(key);
      if (!t2 || t2.state.phase !== 'WAITING') return;
      t2.botFillTimer = undefined;
      autoStartHand(t2);
    }, 2_000);
  };

  const fillOne = () => {
    const t = tables.get(key);
    if (!t || t.state.phase !== 'WAITING' || t.crewId || !t.botsEnabled) return;

    const added = convertOneReservedToBot(t);
    if (added) broadcastState(t);

    // Check if we can still add another bot
    const reserved   = t.state.players.filter(p => p.presence === 'reserved');
    const humanCount = t.state.players.filter(p => p.presence === 'human').length;
    const botCount   = t.state.players.filter(p => p.presence === 'bot').length;
    const maxBots    = humanCount >= 3 ? 0 : humanCount >= 2 ? 1 : 2;
    const canAddMore = reserved.length > 0 && botCount < maxBots;

    if (canAddMore) {
      t.botFillTimer = setTimeout(fillOne, 1_500);
    } else {
      scheduleAutoStart(t);
    }
  };

  t0.botFillTimer = setTimeout(() => {
    const t = tables.get(key);
    if (!t || t.state.phase !== 'WAITING') return;
    const active = t.state.players.filter(p => p.presence === 'bot' || p.presence === 'human');
    if (active.length >= 2) {
      scheduleAutoStart(t);
    } else {
      fillOne();
    }
  }, 8_000);
}

// ─── Shared table auto-start ────────────────────────────────────────────────────
// Transitions a funded WAITING table straight into ANTE.
function autoStartHand(table: GenericTable): void {
  if (table.state.phase !== 'WAITING') return;
  if (table.actionLock || table.pendingFundingSeats.size > 0) {
    table.botFillTimer = setTimeout(() => {
      table.botFillTimer = undefined;
      autoStartHand(table);
    }, 100);
    return;
  }
  healStrandedSeats(table);
  if (!hasFundedHuman(table.state.players, table.fundedSeats)) return;
  convertReservedToBots(table);
  const freshPlayers = table.state.players;
  if (!canStartNextHand(freshPlayers, table.fundedSeats)) return;
  table.handId += 1;
  const dealerIdx   = getDealerIndex(freshPlayers);
  const firstActIdx = getNextActivePlayerIndex(freshPlayers, dealerIdx);
  table.state = addMsg(
    { ...table.state, phase: 'ANTE', activePlayerId: freshPlayers[firstActIdx].id },
    'Ante up!',
  );
  engineLog('TABLE_CREATE', `${table.modeId}:${table.tableId}`, { source: 'autoStart', handId: table.handId });
  broadcastState(table);
  scheduleNextBot(table);
  scheduleGenericSave(tableKey(table.modeId, table.tableId), table.state, table.handId);
}

// Bot fill following the Lady Luck pattern:
//   10 s → add 1 bot; then 1 bot every 2 s until all seats filled;
//   3 s after the table is full (or already has 2+ active players) → auto-start.
function scheduleModeBotFill(key: string): void {
  const table = tables.get(key);
  if (!table) return;
  if (table.engine.scheduleBotFill) {
    table.engine.scheduleBotFill(key, { getTable: key => tables.get(key), broadcast: broadcastState, startHand: autoStartHand });
  } else scheduleUniversalBotFill(key);
}

function makeInitialState(tableId: string, isClubTable = false, minBet = 50): GameState {
  return {
    tableId,
    phase: 'WAITING',
    winStreaks: {},
    seatStreakOwners: {},
    pot: 0,
    currentBet: 0,
    minBet,
    raisesThisRound: 0,
    activePlayerId: 'p1',
    players: makeInitialPlayers(isClubTable),
    communityCards: [],
    messages: [{ id: makeId(), text: 'Game ready. Press start.', time: Date.now() }],
    chatMessages: [],
    deck: [],
    discardPile: [],
  };
}

// ─── State masking ────────────────────────────────────────────────────────────

// publicCardIndicesPerPlayer: maps playerId → card indices that are face-up for ALL players.
// Public visibility metadata is generic wire masking, not mode mechanics.

// Display-only side-pot tiers for outbound states, computed with the same
// sidePotsForShowdown helper the payout path uses so the breakdown can
// never diverge from the money. Present only when contributions diverge
// (>1 tier). Never fed back into resolution; stripped from inbound state
// by construction (masked copies are per-send only).
function sidePotsForDisplay(state: GameState): { amount: number; eligiblePlayerIds: string[] }[] | undefined {
  const eligibleIds = state.players.filter(p => p.status !== 'folded').map(p => p.id);
  const tiers = sidePotsForShowdown(state.players, state.pot ?? 0, eligibleIds);
  return tiers.length > 1 ? tiers.map(t => ({ amount: t.amount, eligiblePlayerIds: t.eligibleIds })) : undefined;
}

export function maskStateForPlayer(
  state: GameState,
  forPlayerId: string,
  publicCardIndicesPerPlayer: Record<string, number[]> = {},
): GameState {
  const isShowdown = state.phase === 'SHOWDOWN';
  const publicState = { ...state };
  delete publicState.seatStreakOwners;
  const displaySidePots = sidePotsForDisplay(state);
  return {
    ...publicState,
    sidePots: displaySidePots,
    deck: [],
    // Wire-only card backs: never serialize ranks/suits before the board reveals them.
    // The authoritative state keeps the real cards for evaluation and later reveals.
    communityCards: state.communityCards.map(c => c.isHidden === true ? { isHidden: true } as CardType : c),
    players: state.players.map(p => {
      if (p.id === forPlayerId) {
        // Hero always sees their own cards regardless of server-stored isHidden
        return { ...p, cards: p.cards.map(c => ({ ...c, isHidden: false })) };
      }
      // Detroit 2026-10-18 Stage 1 (revised per ChatGPT review):
      // At showdown, reveal cards ONLY for 'active' players (allowlist, not denylist).
      // Only active players contested the pot and earned showdown revelation.
      // Folded, sitting_out, and any unexpected/undefined status stay masked.
      // (Hero's own cards already returned unmasked above.)
      if (isShowdown) {
        if (p.status !== 'active') {
          return { ...p, cards: p.cards.map(() => ({ isHidden: true }) as CardType) };
        }
        return p;
      }
      // Opponents: only show cards at public indices; hide everything else
      const publicIndices = publicCardIndicesPerPlayer[p.id] ?? [];
      return {
        ...p,
        cards: p.cards.map((c, i) => publicIndices.includes(i)
          ? { ...c, isHidden: false }
          : { isHidden: true } as CardType),
      };
    }),
  };
}

// ─── Table record ─────────────────────────────────────────────────────────────

const SEAT_ORDER = ['p1', 'p2', 'p3', 'p4', 'p5'] as const;
type SeatId = typeof SEAT_ORDER[number];

interface SessionStat {
  startChips: number;        // chip balance when player joined this table session
  handsPlayed: number;       // hands played at this table in this session
  biggestPotWon: number;     // biggest pot the player won at this table
  winStreak: number;         // current consecutive-win streak at this table
  lossStreak: number;        // current consecutive-loss streak at this table
  sessionHighProfit: number; // highest netProfit reached this session (never DB)
  sessionLowProfit: number;  // lowest netProfit reached this session (never DB)
  recentDeltas: number[];    // last 3 per-hand chip deltas (for momentum/comeback)
}

export interface GenericTable {
  engine: ModeEngine;
  resolvedPot?: number;
  resolvedWinners?: string[];
  tableId: string;
  modeId: string;
  mode: GameMode;
  state: GameState;
  handId: number;
  actionLock: boolean;
  settlementPromise?: Promise<void>;
  showdownResolvePromise?: Promise<void>;
  leavePromises: Map<string, Promise<void>>;
  leavingSeats: Set<string>;
  settlementRetryTimer?: ReturnType<typeof setTimeout>;
  botTimers: Map<string, ReturnType<typeof setTimeout>>;
  connections: Map<string, WebSocket>;
  humanSeats: Set<string>;
  sessionToSeat: Map<string, string>;
  spectators: Map<string, { ws: WebSocket; name: string }>;
  // Card indices (per player) explicitly public to all connections.
  publicCardIndicesPerPlayer: Record<string, number[]>;
  // Maps game seat id → stable PlayerIdentity UUID (from client localStorage).
  seatToIdentityId: Map<string, string>;
  // Monotonic guard: stores handId (post-increment) at which each seat last had a
  // hand-end chip sync written. Disconnect syncs skip if handId matches.
  lastChipSyncHand: Map<string, number>;
  // Per-seat reconnect timers. Fired RECONNECT_TIMEOUT_MS after a disconnect if the
  // player has not returned. Releases the seat to bot/reserved so the table unblocks.
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  // Unix timestamp after which reserved seats convert to bots. 0 = window closed.
  joinWindowEndsAt: number;
  // Private tables are excluded from the live table listing and never auto-fill bots.
  isPrivate: boolean;
  // Host-configurable settings
  maxPlayers: number;   // 2-5: how many human seats are open
  botsEnabled: boolean; // false = no bots ever fill empty seats
  crewId?: string;      // club table — bots suppressed regardless of botsEnabled
  stakeTier: StakeTierId;
  // Detroit 2026-10-16: last activity timestamp for idle table cleanup.
  lastActivityAt: number;
  // Per-seat chip balance at the START of the current hand (for profit delta calculation).
  // Initialized when player first loads chips from DB; updated after each hand sync.
  chipsAtHandStart: Map<string, number>;
  /** One stable, server-owned rebuy claim per zero-stack bust episode. */
  rebuyBustEvents: Map<string, TableRebuyBustEvent>;
  // Per-seat session stats (in-memory, this table session only).
  sessionStats: Map<string, SessionStat>;
  // ── Buy-in Slider ─────────────────────────────────────────────────────────
  // Chips held outside the table (DB balance minus buyinChips) at the time the
  // player joined. Used only for the mid-session rebuy feature; no longer involved
  // in chip sync — syncPlayerChips now applies a relative per-hand delta so
  // out-of-band balance changes (admin grants, bonuses) are never overwritten.
  seatBankroll: Map<string, number>;
  seatLeaveIds: Map<string, string>;
  pendingFundingSeats: Set<string>;
  fundedSeats: Set<string>;
  fundingPromises: Map<string, Promise<boolean>>;
  // ── Time Bank ─────────────────────────────────────────────────────────────
  // Number of subscription time-bank uses consumed this session (gold_pro cap = 1).
  seatTimeBankSessionUsed: Map<string, number>;
  // Rate-limit key: "${handId}:${phase}:${seat}" — only 1 extension per turn.
  seatTimeBankLastTurnKey: Map<string, string>;
  // P4: Single per-table turn timer. Armed when active player is human and
  // the phase is interactive; cleared when the player acts or the phase
  // advances. Auto-acts (check/fold/stay) on expiry.
  turnTimer?: ReturnType<typeof setTimeout> | null;
  // Monotonic generation token: every armTurnTimer/clearTurnTimer increments
  // it. The fired callback only acts when its captured token still equals the
  // current one — kills any stale post-clear ghost timers (architect H-2).
  turnTimerGen?: number;
  // Flushed Up bot-fill / auto-start timer (mirrors LLTableMeta.botFillTimer).
  botFillTimer?: ReturnType<typeof setTimeout>;
}

// Indexed by `${modeId}:${tableId}`
const tables = new Map<string, GenericTable>();

function tableKey(modeId: string, tableId: string): string {
  return `${modeId}:${tableId}`;
}

// ─── Seat assignment ──────────────────────────────────────────────────────────

function assignSeat(table: GenericTable, sessionId: string, identityId?: string): SeatId | null {
  const existing = table.sessionToSeat.get(sessionId);
  if (existing && SEAT_ORDER.includes(existing as SeatId)) return existing as SeatId;
  // Enforce host-configured maxPlayers
  if (table.humanSeats.size >= table.maxPlayers) return null;
  // Detroit 2026-10-16: don't seat on a live player's mid-hand seat (bot or human).
  // Check both connections AND active players in state.
  const activeSeats = new Set(table.state.players.filter(p => p.status !== 'sitting_out').map(p => p.id));
  const combined = {
    has: (seatId: string) => table.connections.has(seatId) || activeSeats.has(seatId),
  };
  return availableStreakSeat(table.state, SEAT_ORDER, combined, identityId) as SeatId | null;
}

// ─── Session stats helper ─────────────────────────────────────────────────────
// Always returns a fully-populated stats object for a seat.
// Falls back to safe defaults if the seat has no stats yet (should not happen
// after the synchronous init added in addGenericConnection, but provides safety).

function buildSessionStats(table: GenericTable, seatId: string): {
  startChips: number; currentChips: number; netProfit: number;
  handsPlayed: number; biggestPotWon: number; winStreak: number; lossStreak: number;
  sessionHighProfit: number; sessionLowProfit: number;
  isHeater: boolean; isCold: boolean; isNearEven: boolean;
  comebackActive: boolean; momentum: 'up' | 'down' | 'flat';
  bankrollTier: 'LOW' | 'MID' | 'HIGH';
  tableStakes: 'LOW' | 'MID' | 'HIGH';
  dangerZone: boolean; lastStand: boolean;
  protectingLead: boolean; peakDrop: number;
  shouldLeaveSignal: boolean; shouldContinueSignal: boolean;
} {
  const ss = table.sessionStats.get(seatId);
  const currentChips = table.state.players.find(p => p.id === seatId)?.chips
    ?? ss?.startChips ?? 0;
  const startChips    = ss?.startChips ?? currentChips;
  const netProfit     = currentChips - startChips;
  const winStreak     = table.state.winStreaks?.[seatId] ?? 0;
  const lossStreak    = ss?.lossStreak   ?? 0;
  const handsPlayed   = ss?.handsPlayed  ?? 0;

  const sessionHighProfit = ss?.sessionHighProfit ?? 0;
  const sessionLowProfit  = ss?.sessionLowProfit  ?? 0;
  const recentDeltas      = ss?.recentDeltas ?? [];

  // Streak pressure
  const isHeater = winStreak >= 3;
  const isCold   = lossStreak >= 3;

  // Near-even: netProfit within ±5% of startChips (requires at least 1 hand played)
  const nearEvenBand = Math.max(1, Math.round(startChips * 0.05));
  const isNearEven   = handsPlayed > 0 && netProfit >= -nearEvenBand && netProfit <= nearEvenBand;

  // Comeback: was significantly down AND last 2+ hands were profitable
  const comebackThreshold = Math.max(5, Math.round(startChips * 0.05));
  const lastTwoPositive   = recentDeltas.length >= 2 && recentDeltas.slice(-2).every(d => d > 0);
  const comebackActive    = sessionLowProfit < -comebackThreshold
    && netProfit > sessionLowProfit
    && lastTwoPositive;

  // Momentum: direction of last 2+ hand deltas
  const momentum: 'up' | 'down' | 'flat' =
    recentDeltas.length < 2 ? 'flat'
    : recentDeltas.slice(-2).every(d => d > 0) ? 'up'
    : recentDeltas.slice(-2).every(d => d < 0) ? 'down'
    : 'flat';

  // ── Stakes + pressure signals ─────────────────────────────────────────────
  // Bankroll tier: player's current chip balance relative to health thresholds.
  const bankrollTier: 'LOW' | 'MID' | 'HIGH' =
    currentChips < 3000 ? 'LOW' : currentChips <= 10000 ? 'MID' : 'HIGH';

  // Table stakes: average chip balance of all seated (non-bot) players.
  const humanChips = table.state.players
    .filter(p => p.presence === 'human' && p.chips > 0)
    .map(p => p.chips);
  const avgTableChips = humanChips.length > 0
    ? Math.round(humanChips.reduce((a, b) => a + b, 0) / humanChips.length) : 10000;
  const tableStakes: 'LOW' | 'MID' | 'HIGH' =
    avgTableChips < 3000 ? 'LOW' : avgTableChips <= 10000 ? 'MID' : 'HIGH';

  // Loss pressure: net loss > 20% of start OR below LOW tier threshold.
  const dangerZone = netProfit < -(startChips * 0.20) || currentChips < 3000;

  // Last stand: chips are critically low — below hard floor.
  const lastStand = currentChips < 1500;

  // Win protection: player is profitable and not in a downswing.
  const protectingLead = netProfit > 0 && momentum !== 'down';

  // Peak drop: how far below the session high the player currently sits.
  const peakDrop = Math.max(0, sessionHighProfit - netProfit);

  // Exit pressure: leave signal when a large win or deep loss is locked in.
  const shouldLeaveSignal =
    netProfit > startChips * 0.30
    || (dangerZone && lossStreak >= 3);

  // Continue pressure: signal to keep playing when recovery/momentum is live.
  const shouldContinueSignal = comebackActive || isNearEven || isHeater;

  return {
    startChips,
    currentChips,
    netProfit,
    handsPlayed,
    biggestPotWon:    ss?.biggestPotWon ?? 0,
    winStreak,
    lossStreak,
    sessionHighProfit,
    sessionLowProfit,
    isHeater,
    isCold,
    isNearEven,
    comebackActive,
    momentum,
    bankrollTier,
    tableStakes,
    dangerZone,
    lastStand,
    protectingLead,
    peakDrop,
    shouldLeaveSignal,
    shouldContinueSignal,
  };
}

// ─── Broadcast ────────────────────────────────────────────────────────────────

// ─── P4: Turn timer (server-authoritative auto-action on expiry) ─────────────
export function hasGenericRewardedAdBust(modeId: string, tableId: string, identityId: string): boolean {
  const table = tables.get(tableKey(modeId, tableId));
  if (!table || table.actionLock || table.settlementPromise ||
      !['WAITING', 'ANTE'].includes(table.state.phase)) return false;
  return table.state.players.some(p => p.presence === 'human' && p.chips === 0 &&
    p.status !== 'active' && table.seatToIdentityId.get(p.id) === identityId &&
    table.fundedSeats.has(p.id) && !table.leavingSeats.has(p.id) &&
    !table.pendingFundingSeats.has(p.id) && table.connections.get(p.id)?.readyState === 1);
}

const TURN_TIMEOUT_MS = 30_000;

const INTERACTIVE_PHASES = new Set<GamePhase>([
  'ANTE', // Detroit 2026-10-16: added — prevents idle stall in ANTE.
  'BET_1','BET_2','BET_3','BET_4',
  'DRAW','DRAW_1','DRAW_2','DRAW_3',
  'DECLARE',
]);

function clearTurnTimer(table: GenericTable): void {
  // Bump the generation token so any already-queued callback bails out on
  // its stale-fire guard, even if clearTimeout missed it (architect H-2).
  table.turnTimerGen = (table.turnTimerGen ?? 0) + 1;
  if (table.turnTimer) { clearTimeout(table.turnTimer); table.turnTimer = null; }
  if (table.state.turnDeadline != null) {
    table.state = { ...table.state, turnDeadline: null };
  }
}

// All-in players skip betting, not required non-betting decisions.
function ensureBettingActor(table: GenericTable): boolean {
  const s = table.state;
  if (!s.phase.startsWith('BET')) return false;
  const next = actionableBettingPlayerId(s.players, s.currentBet, s.activePlayerId);
  if (next) {
    if (next !== s.activePlayerId) {
      clearTurnTimer(table);
      table.state = { ...table.state, activePlayerId: next };
    }
    return false;
  }
  clearTurnTimer(table);
  advanceToNextPhase(table);
  broadcastState(table);
  scheduleNextBot(table);
  return true;
}

function armTurnTimer(table: GenericTable): void {
  if (ensureBettingActor(table)) return;
  // Always clear (and bump gen) before re-arming.
  if (table.turnTimer) { clearTimeout(table.turnTimer); table.turnTimer = null; }
  table.turnTimerGen = (table.turnTimerGen ?? 0) + 1;
  const s = table.state;
  const seat = s.activePlayerId;
  if (!seat || !INTERACTIVE_PHASES.has(s.phase)) {
    if (s.turnDeadline != null) table.state = { ...s, turnDeadline: null };
    return;
  }
  const player = s.players.find(p => p.id === seat);
  if (!player || player.status !== 'active' || player.presence !== 'human') {
    // Bots have their own scheduling path; don't arm a timer for them.
    if (s.turnDeadline != null) table.state = { ...s, turnDeadline: null };
    return;
  }
  const deadline = Date.now() + TURN_TIMEOUT_MS;
  table.state = { ...s, turnDeadline: deadline };
  const handAtArm = table.handId;
  const phaseAtArm = s.phase;
  const seatAtArm = seat;
  const genAtArm = table.turnTimerGen;
  const fire = () => {
    // Stale-fire guard: gen token + hand/phase/seat + player still must-act.
    if (table.turnTimerGen !== genAtArm) return;     // armTurnTimer/clearTurnTimer was called since
    if (table.handId !== handAtArm) return;
    if (table.state.phase !== phaseAtArm) return;
    if (table.state.activePlayerId !== seatAtArm) return;
    const cur = table.state.players.find(p => p.id === seatAtArm);
    if (!cur || cur.status !== 'active') return;
    if (cur.hasActed && (!phaseAtArm.startsWith('BET') || cur.bet >= table.state.currentBet)) return;
    if (table.actionLock) {
      // Architect H-1: another action is being processed. Re-queue the firing
      // briefly so the timeout is never silently consumed mid-action.
      table.turnTimer = setTimeout(fire, 100);
      return;
    }
    autoActOnTimeout(table, seatAtArm);
  };
  table.turnTimer = setTimeout(fire, TURN_TIMEOUT_MS);
}

function autoActOnTimeout(table: GenericTable, seat: string): void {
  const s = table.state;
  const playerIdx = s.players.findIndex(p => p.id === seat);
  if (playerIdx === -1) return;
  const player = s.players[playerIdx];
  if (player.status !== 'active') return;
  const phase = s.phase;
  const callAmt = s.currentBet - player.bet;
  const newPlayers = [...s.players];
  let msg = '';
  if (phase === 'ANTE') {
    // Detroit 2026-10-16: auto-post ante on timeout (prevents idle stall).
    newPlayers[playerIdx] = { ...player, hasActed: true };
    msg = `${player.name} times out — ante posted`;
  } else if (phase.startsWith('DRAW')) {
    // Stand pat (no card swap).
    newPlayers[playerIdx] = { ...player, hasActed: true };
    msg = `${player.name} times out — stands pat`;
  } else if (phase === 'DECLARE') {
    newPlayers[playerIdx] = { ...player, declaration: 'FOLD', status: 'folded', hasActed: true };
    msg = `${player.name} times out — folds`;
  } else if (callAmt <= 0) {
    // Free check available — auto-check.
    newPlayers[playerIdx] = { ...player, hasActed: true };
    msg = `${player.name} times out — checks`;
  } else {
    // Owes chips — auto-fold.
    newPlayers[playerIdx] = { ...player, status: 'folded', hasActed: true };
    msg = `${player.name} times out — folds`;
  }
  table.state = addMsg({ ...s, players: newPlayers, turnDeadline: null }, msg);
  engineLog('TURN_TIMEOUT', `${table.modeId}:${table.tableId}`, { seat, phase, msg });
  table.turnTimer = null;
  afterHumanAction(table, false);
}

// Wire enrichment for outbound snapshots: attach identityId (seat→profile
// UUID, for the block feature) and `connected` (live socket presence, for
// the opponent disconnect indicator). Presentation-only — the enriched rows
// are per-send copies and are never written back into table.state.
function enrichPlayersForWire(table: GenericTable, players: Player[]): Player[] {
  return players.map(p => {
    const iid = table.seatToIdentityId.get(p.id);
    const connected = table.connections.get(p.id)?.readyState === 1;
    return { ...p, ...(iid ? { identityId: iid } : {}), connected };
  });
}

function broadcastState(table: GenericTable): void {
  // Detroit 2026-10-21: all generic modes are five-seat games now.
  // The 2026-10-15 Box Chevy broadcast trim (cut any 5th seat between
  // hands) is REMOVED — Box Chevy's five-seat phase was approved with
  // its own design (mockup v3, b9d8d5e0), so no mode trims here.
  const spectatorCount = table.spectators.size;
  const stateWithMeta = {
    ...table.state, handId: table.handId,
    ...(spectatorCount > 0 ? { spectatorCount } : {}),
  };
  const pub = table.publicCardIndicesPerPlayer;

  for (const [playerId, ws] of Array.from(table.connections.entries())) {
    if (ws.readyState !== 1) continue;
    try {
      let personalState = maskStateForPlayer(stateWithMeta, playerId, pub);
      if (table.state.phase === 'SHOWDOWN') {
        const prevChips = table.chipsAtHandStart.get(playerId);
        if (prevChips !== undefined) {
          const nowChips = table.state.players.find(p => p.id === playerId)?.chips ?? prevChips;
          personalState = { ...personalState, heroChipChange: nowChips - prevChips };
        }
      }
      // Enrich players with identityId so client can resolve seat→UUID for block feature
      const enrichedState = {
        ...personalState,
        players: enrichPlayersForWire(table, personalState.players),
      };
      ws.send(JSON.stringify({
        type: 'mode:snapshot',
        state: enrichedState,
        sessionStats: buildSessionStats(table, playerId),
        serverNow: Date.now(),
      }));
    } catch {}
  }
  // Spectators see only public face-up cards; all private hole cards hidden
  for (const [, spec] of Array.from(table.spectators.entries())) {
    if (spec.ws.readyState !== 1) continue;
    try {
      const spectatorView = maskStateForPlayer(stateWithMeta, '__spectator__', pub);
      spec.ws.send(JSON.stringify({ type: 'mode:snapshot', state: { ...spectatorView, players: enrichPlayersForWire(table, spectatorView.players) }, serverNow: Date.now() }));
    } catch {}
  }
  // Debounced persistence: write state ~2 s after last mutation
  scheduleGenericSave(tableKey(table.modeId, table.tableId), table.state, table.handId);
}

// ─── Phase advancement ────────────────────────────────────────────────────────

function advanceToNextPhase(table: GenericTable): void {
  const { state, mode } = table;
  const phases = mode.phases;
  const idx = phases.indexOf(state.phase);
  if (idx === -1 || state.phase === 'SHOWDOWN') return;

  // Part 5: belt-and-suspenders sole-survivor guard — catches any edge case where
  // a fold reduced the table to one active player between the setTimeout scheduling
  // this call and the call actually firing.
  if (resolveByFold(table)) return;

  let nextPhase = phases[(idx + 1) % phases.length] as GamePhase;

  // Let the individual mode own any phase override.
  if (mode.getNextPhase) {
    const modeNext = mode.getNextPhase(state.phase, state);
    if (modeNext) nextPhase = modeNext;
  }

  const isBetRound     = nextPhase.startsWith('BET');
  const isDrawRound    = nextPhase.startsWith('DRAW');
  const isDeclare      = nextPhase === 'DECLARE';
  const skipAllIn      = !isDeclare && !isDrawRound;

  const dealerIdx = getDealerIndex(state.players);
  let firstActIdx = getNextActivePlayerIndex(state.players, dealerIdx, skipAllIn);

  let nextPlayers: Player[] = state.players.map(p => ({
    ...p,
    hasActed: false,
    bet: (isBetRound || isDrawRound) ? 0 : p.bet,
  }));

  const prevPhase = state.phase;
  table.state = addMsg({
    ...state,
    phase: nextPhase,
    currentBet: isBetRound ? 0 : state.currentBet,
    raisesThisRound: isBetRound ? 0 : (state.raisesThisRound ?? 0),
    activePlayerId: nextPlayers[firstActIdx].id,
    players: nextPlayers,
  }, nextPhase.replace(/_/g, ' '));

  engineLog('PHASE', `${table.modeId}:${table.tableId}`, { from: prevPhase, to: nextPhase });

  const entered = table.engine.onPhaseEnter?.(table.state, addMsg) ?? table.state;
  if (entered !== table.state) {
    table.state = entered;
    if (isPhaseRoundOver(entered)) {
      const fenced = table.handId;
      const fencedPhase = entered.phase;
      setTimeout(() => {
        if (table.handId !== fenced || table.state.phase !== fencedPhase) return;
        advanceToNextPhase(table);
        broadcastState(table);
        scheduleNextBot(table);
      }, 450);
    }
  }

  // DEAL: auto-deal cards, then advance after brief pause
  if (nextPhase === 'DEAL') {
    dealCards(table);
    const fenced = table.handId;
    broadcastState(table);
    setTimeout(() => {
      if (table.handId !== fenced) return;
      advanceToNextPhase(table);
      broadcastState(table);
      scheduleNextBot(table);
    }, 250);
    return;
  }

  // SHOWDOWN: resolve
  if (nextPhase === 'SHOWDOWN') {
    resolveShowdown(table);
    return;
  }

  // ── All-in bypass: BET phases ─────────────────────────────────────────────
  // When every active player is already all-in (chips=0) entering a BET phase,
  // nobody can act. getNextActivePlayerIndex falls back to a seat that may be the
  // human hero — scheduleNextBot then exits immediately (human, not bot) and the
  // engine freezes. Detect this on entry and auto-advance after a brief display
  // delay, matching the same pattern used for the DECLARE all-fold case above.
  if (isBetRound && isPhaseRoundOver(table.state)) {
    const fencedHand  = table.handId;
    const fencedPhase = table.state.phase;
    setTimeout(() => {
      if (table.handId !== fencedHand || table.state.phase !== fencedPhase) return;
      advanceToNextPhase(table);
      broadcastState(table);
      scheduleNextBot(table);
    }, 400);
    return;
  }

  // P4: arm turn timer for the new active player once a phase advance has
  // settled (after all auto-advance / showdown / reveal early-returns above).
  armTurnTimer(table);
}

// ─── Deal cards ───────────────────────────────────────────────────────────────

function dealCards(table: GenericTable): void {
  table.handId += 1;
  const deck = createDeck();
  // Deal with '__server__' as myId: mode marks opponent private cards isHidden:true,
  // and any explicitly public cards as isHidden:false.
  const dealt = table.mode.deal(deck, table.state.players, '__server__');

  // Capture which card indices are public (face-up for ALL players) based on
  // what the mode's deal() reported as isHidden:false with myId='__server__'.
  // These survive maskStateForPlayer so all observers can see them.
  const publicCardIndicesPerPlayer: Record<string, number[]> = {};
  for (const p of dealt.players) {
    const pub: number[] = [];
    p.cards.forEach((c, i) => { if (!c.isHidden) pub.push(i); });
    publicCardIndicesPerPlayer[p.id] = pub;
  }
  table.publicCardIndicesPerPlayer = publicCardIndicesPerPlayer;

  table.state = {
    ...table.state,
    players: dealt.players.map(p => ({
      ...p,
      // Server stores real card values (isHidden:false); masking is done per-player
      // at broadcast time via maskStateForPlayer + publicCardIndicesPerPlayer.
      cards: p.cards.map(c => ({ ...c, isHidden: false })),
    })),
    // Community cards: PRESERVE the mode's isHidden flags.
    // REVEAL_* phases later flip individual cards to isHidden:false.
    // Forcing false here was the bug that exposed MF/SP boards immediately.
    communityCards: dealt.communityCards || [],
    deck: dealt.deck.map(c => ({ ...c, isHidden: false })),
    discardPile: [],
  };
}

// ─── Bot banter ───────────────────────────────────────────────────────────────
// Psychology-driven chat after showdown. Reinforces loss aversion, competitive
// identity, and table atmosphere. Keeps sessions alive and drives re-entry.

// ─── Showdown resolution ──────────────────────────────────────────────────────

function resolveShowdown(table: GenericTable): void {
  const fenced = table.handId;
  let resolvePending!: () => void;
  const pending = new Promise<void>(resolve => { resolvePending = resolve; });
  table.showdownResolvePromise = pending;
  setTimeout(() => {
    try {
    // A manual restart can resolve this hand while its settlement is pending.
    if (table.handId !== fenced || table.state.phase !== 'SHOWDOWN' || table.resolvedPot !== undefined) return;
    const s = table.state;
    const grossPot = s.pot;
    table.resolvedPot = grossPot;
    const { winnerPot, rake } = applyRake(grossPot);
    if (rake > 0) {
      storage.logHouseRake({
        tableId:      table.tableId,
        gameMode:     table.modeId,
        handOrRaceId: String(table.handId),
        grossPot,
        rakeAmount:   rake,
        netPot:       winnerPot,
      }).catch(console.error);
    }
    const result = table.mode.resolveShowdown(s.players, winnerPot, '__server__', s.communityCards);
    table.resolvedWinners = result.players.filter(p => p.isWinner).map(p => p.id);

    table.state = {
      ...s,
      players: result.players,
      winStreaks: confirmedWinStreaks(s, result.players),
      pot: result.pot,
      // Structured showdown summary (Detroit 2026-10-22): stamped
      // with the settled hand's id here, where the engine owns it.
      // Lives only for this SHOWDOWN — settleAndResetToAnte clears
      // it when the next hand begins.
      showdownSummary: result.summary ? { ...result.summary, handId: table.handId } : null,
      messages: [
        ...s.messages,
        ...result.messages.map(text => ({ id: makeId(), text, time: Date.now(), isResolution: true })),
      ].slice(-10),
    };

    broadcastState(table);

    // Schedule bot banter after showdown
    const winnerIds = result.players.filter(p => p.isWinner).map(p => p.id);
    scheduleBotBanter(table, winnerIds, () => broadcastState(table));

    const fenced2 = table.handId;
    setTimeout(() => {
      if (table.handId !== fenced2 || table.state.phase !== 'SHOWDOWN') return;
      advanceAfterSettlement(table);
    }, 5500);
    } finally {
      resolvePending();
      if (table.showdownResolvePromise === pending) table.showdownResolvePromise = undefined;
    }
  }, 650);
}

// ─── Terminal-state guard (win-by-fold / no-actors) ──────────────────────────
// Called after every human/bot action. If the hand has effectively ended
// because every opponent folded (or busted out of `active` status), award the
// pot to the lone survivor and transition cleanly to SHOWDOWN → next hand.
// If zero players remain active, close the hand cleanly (rollover) and reset.
// Returns true if the hand was resolved here; callers should bail out of any
// further phase advancement when true.

export function resolveByFold(table: GenericTable): boolean {
  const s = table.state;
  // Only fire mid-hand. WAITING/SHOWDOWN/ANTE/DEAL handle themselves.
  if (s.phase === 'WAITING' || s.phase === 'SHOWDOWN' || s.phase === 'ANTE' || s.phase === 'DEAL' || s.phase === 'DECLARE') {
    return false;
  }

  const nonFolded = s.players.filter(p => p.status === 'active');

  // ── Case A: lone survivor wins by fold ──────────────────────────────────
  if (nonFolded.length === 1) {
    const winner = nonFolded[0];
    const pot = s.pot;

    // Flushed Up requires a qualifying flush even when every opponent folds.
    // Resolve a lone non-flush through the mode's normal showdown path so its
    // post-rake pot rolls over instead of being awarded as a fold win.
    if (table.engine.canWinUncontested && !table.engine.canWinUncontested(winner, s)) {
      table.resolvedPot = pot;
      const { winnerPot, rake } = applyRake(pot);
      if (rake > 0) {
        storage.logHouseRake({
          tableId:      table.tableId,
          gameMode:     table.modeId,
          handOrRaceId: String(table.handId),
          grossPot:     pot,
          rakeAmount:   rake,
          netPot:       winnerPot,
        }).catch(console.error);
      }
      table.state = table.engine.resolveUncontested!(s, winner, winnerPot);

      for (const t of Array.from(table.botTimers.values())) clearTimeout(t);
      table.botTimers.clear();
      broadcastState(table);

      const fenced = table.handId;
      setTimeout(() => {
        if (table.handId !== fenced || table.state.phase !== 'SHOWDOWN') return;
        advanceAfterSettlement(table);
      }, 2500);
      return true;
    }

    table.resolvedPot = pot;
    const { winnerPot, rake } = applyRake(pot);
    if (rake > 0) {
      storage.logHouseRake({
        tableId:      table.tableId,
        gameMode:     table.modeId,
        handOrRaceId: String(table.handId),
        grossPot:     pot,
        rakeAmount:   rake,
        netPot:       winnerPot,
      }).catch(console.error);
    }
    const newPlayers = s.players.map(p =>
      p.id === winner.id
        ? { ...p, chips: p.chips + winnerPot, isWinner: true, hasActed: true }
        : { ...p, isWinner: false }
    );
    table.resolvedWinners = [winner.id];
    const winMsg = `${winner.name} wins $${winnerPot} (all opponents folded)`;
    table.state = {
      ...s,
      players: newPlayers,
      winStreaks: confirmedWinStreaks(s, newPlayers),
      pot: 0,
      phase: 'SHOWDOWN' as GamePhase,
      activePlayerId: winner.id,
      currentBet: 0,
      messages: [
        ...s.messages,
        { id: makeId(), text: winMsg, time: Date.now(), isResolution: true },
      ].slice(-10),
    };
    engineLog('PHASE', `${table.modeId}:${table.tableId}`, {
      from: s.phase, to: 'SHOWDOWN', reason: 'win-by-fold', winner: winner.id, pot: winnerPot,
    });
    console.log(`[CGP][server] win-by-fold ${table.modeId}:${table.tableId} winner=${winner.id} pot=$${winnerPot} (rake=$${rake}) from=${s.phase}`);

    // Cancel any pending bot timers — they would early-return on phase mismatch
    // anyway, but clearing prevents leaked timers in long-running tables.
    for (const t of Array.from(table.botTimers.values())) clearTimeout(t);
    table.botTimers.clear();

    broadcastState(table);

    const fenced = table.handId;
    setTimeout(() => {
      if (table.handId !== fenced || table.state.phase !== 'SHOWDOWN') return;
      advanceAfterSettlement(table);
    }, 2500);
    return true;
  }

  // ── Case B: no active players at all — close hand, rollover pot ─────────
  if (nonFolded.length === 0) {
    console.log(`[CGP][server] no-active-players ${table.modeId}:${table.tableId} pot=$${s.pot} from=${s.phase} — closing hand`);
    engineLog('PHASE', `${table.modeId}:${table.tableId}`, {
      from: s.phase, to: 'SHOWDOWN', reason: 'no-active-players', pot: s.pot,
    });
    table.state = addMsg({
      ...s,
      phase: 'SHOWDOWN' as GamePhase,
      currentBet: 0,
      // pot left as-is — resetToAnte detects pot>0 + no winner = rollover
    }, 'Hand closed — no eligible players');

    for (const t of Array.from(table.botTimers.values())) clearTimeout(t);
    table.botTimers.clear();
    broadcastState(table);

    const fenced = table.handId;
    setTimeout(() => {
      if (table.handId !== fenced || table.state.phase !== 'SHOWDOWN') return;
      advanceAfterSettlement(table);
    }, 1500);
    return true;
  }

  return false;
}

// ─── Reset after showdown ─────────────────────────────────────────────────────

function advanceAfterSettlement(table: GenericTable): void {
  const handId = table.handId;
  void resetToAnte(table).then(() => {
    if (table.settlementRetryTimer) clearTimeout(table.settlementRetryTimer);
    table.settlementRetryTimer = undefined;
    broadcastState(table);
  }).catch(err => {
    console.error(`[genericEngine] hand settlement failed table=${table.tableId} hand=${handId}`, err);
    engineLog('ERROR', `${table.modeId}:${table.tableId}`, { msg: 'hand-settlement-failed', handId });
    if (!table.settlementRetryTimer) {
      table.settlementRetryTimer = setTimeout(() => {
        table.settlementRetryTimer = undefined;
        if (table.handId === handId && table.state.phase === 'SHOWDOWN') advanceAfterSettlement(table);
      }, 2000);
    }
  });
}

export function resetToAnte(table: GenericTable): Promise<void> {
  if (table.settlementPromise) return table.settlementPromise;
  const pending = settleAndResetToAnte(table);
  table.settlementPromise = pending;
  const clearPending = () => {
    if (table.settlementPromise === pending) table.settlementPromise = undefined;
  };
  void pending.then(clearPending, clearPending); // Preserve rejection for the caller's logged retry.
  return pending;
}

async function settleAndResetToAnte(table: GenericTable): Promise<void> {
  const s = table.state;
  const hadWinner  = s.players.some(p => p.isWinner);
  const isRollover = s.pot > 0 && !hadWinner;
  const basePlayers = isRollover ? s.players : moveDealer(s.players);

  let nextPlayers: Player[] = basePlayers.map(p => {
    // Restock bots that busted (chips <= 0 catches both the normal all-in case
    // and any persisted negative-chip state from prior bugs).
    const isBotBusted = p.presence === 'bot' && p.chips <= 0;
    const newChips = isBotBusted ? 10000 : Math.max(0, p.chips);
    return {
      ...p,
      cards: [],
      bet: 0,
      totalBet: 0,
      chips: newChips,
      hasActed: false,
      declaration: null as Declaration,
      isWinner: undefined,
      isLoser: undefined,
      score: undefined,
      // Per-hand draw-animation counters restart with the hand.
      lastDrawCount: undefined,
      drawSeq: 0,
      // Rollover participant rule (Detroit 2026-10-22, stabilization
      // package): a player who was DEALT INTO the completed hand
      // (status 'folded' or 'active' at settle — folded, auto-folded,
      // or still live) and still has chips returns to 'active' for
      // the next hand, human or bot. Humans must also be funded
      // (fundedSeats); a bot's stack is its funding (restocked
      // above). Players at 'sitting_out' when the hand settled did
      // not participate — intentional sit-outs, disconnected seats,
      // and unfunded players stay parked. The first version of this
      // repair reactivated only the human, which silenced the
      // zero-active safety below and stranded the table in WAITING
      // with one eligible player (Galaxy, 2026-10-22: hero active,
      // bots parked, "At least two active players are required").
      status: (isRollover
        ? ((p.status === 'folded' || p.status === 'active') && newChips > 0
          && (p.presence === 'bot' || (p.presence === 'human' && table.fundedSeats.has(p.id)))
          ? 'active' : 'sitting_out')
        : (newChips > 0 ? 'active' : 'sitting_out')) as PlayerStatus,
    };
  });

  // ── Safety: rollover with zero active players (no-actors close-out) ──────
  // Same eligibility rule as the participant rule above, applied as a
  // backstop: BOT seats with chips reactivate (a bot carries no
  // sit-out intent, and a live table should not die because every
  // participant busted or the only human is unfunded). Humans are
  // NEVER force-reactivated here — an intentional sit-out or an
  // unfunded seat stays parked even when nobody else is active
  // (the previous version of this safety reactivated sat-out humans).
  // canStartNextHand still requires a funded human, so a bots-only
  // recovery waits in WAITING for a funded human instead of dealing.
  if (isRollover && !nextPlayers.some(p => p.status === 'active')) {
    console.log(`[CGP][server] reset:no-active-after-rollover ${table.modeId}:${table.tableId} — reactivating eligible bot seats`);
    nextPlayers = nextPlayers.map(p => ({
      ...p,
      status: (p.presence === 'bot' && p.chips > 0 ? 'active' : p.status) as PlayerStatus,
    }));
  }

  const dealerIdx   = getDealerIndex(nextPlayers);
  const firstActIdx = getNextActivePlayerIndex(nextPlayers, dealerIdx);

  // ── Sync human chip balances + update session stats ───────────────────────
  // Do not advance handId, clear the resolved pot, or change the phase until
  // every human's idempotent DB settlement has completed.
  //
  // IMPORTANT: nextPlayers.map() already cleared isWinner to undefined on all
  // players. We must resolve winner status from s.players (SHOWDOWN state) BEFORE
  // iterating nextPlayers — otherwise `won` is always false and handsWon / winStreak
  // are never updated.
  const potWon = table.resolvedPot ?? s.pot;
  const completedHandId = String(table.handId);
  const winnerSeatIds = new Set(table.resolvedWinners ?? s.players.filter(p => p.isWinner).map(p => p.id));
  console.log(`[win-debug] table=${table.tableId} hand=${completedHandId} resolvedWinners=${JSON.stringify(table.resolvedWinners)} s.players.isWinner=${JSON.stringify(s.players.map(p => ({id: p.id, isWinner: p.isWinner})))} winnerSeatIds=${JSON.stringify([...winnerSeatIds])}`);
  table.resolvedWinners = undefined;

  const settlements: Array<{ player: Player; identityId: string; isWinner: boolean; deltaChips: number }> = [];
  for (const p of nextPlayers) {
    if (p.presence !== 'human' || table.leavingSeats.has(p.id)) continue;
    const identityId = table.seatToIdentityId.get(p.id);
    if (!identityId) continue;

    const isWinner = winnerSeatIds.has(p.id);

    // Per-hand profit delta: compare end-of-hand chips to recorded hand-start chips.
    const prevChips = table.chipsAtHandStart.get(p.id) ?? p.chips;
    const deltaChips = p.chips - prevChips;
    settlements.push({ player: p, identityId, isWinner, deltaChips });
    await storage.syncPlayerChips(identityId, deltaChips, { won: isWinner, deltaChips, gameId: table.tableId, handId: completedHandId, modeId: table.modeId, potSize: potWon });
  }

  // A failed write leaves the SHOWDOWN snapshot intact for an idempotent retry.
  for (const t of Array.from(table.botTimers.values())) clearTimeout(t);
  table.botTimers.clear();
  table.handId += 1;
  table.resolvedPot = undefined;
  table.publicCardIndicesPerPlayer = {};

  for (const { player: p, identityId, isWinner, deltaChips } of settlements) {
    // Update session stats (always present — initialized synchronously on join).
    const ss = table.sessionStats.get(p.id);
    if (ss) {
      ss.handsPlayed++;
      ss.winStreak = s.winStreaks?.[p.id] ?? 0;
      if (isWinner) {
        ss.lossStreak = 0;
        if (potWon > ss.biggestPotWon) ss.biggestPotWon = potWon;
      } else {
        ss.lossStreak++;
      }
      // Session pressure fields — never stored in DB, computed from live chip movement.
      const netProfit = p.chips - ss.startChips;
      if (netProfit > ss.sessionHighProfit) ss.sessionHighProfit = netProfit;
      if (netProfit < ss.sessionLowProfit)  ss.sessionLowProfit  = netProfit;
      ss.recentDeltas.push(deltaChips);
      if (ss.recentDeltas.length > 3) ss.recentDeltas.shift();
    }

    // Record starting chips for the NEXT hand.
    table.chipsAtHandStart.set(p.id, p.chips);

    table.lastChipSyncHand.set(p.id, table.handId);

    // Crew chip-win tracking + win-Stripes: accumulate only genuine gameplay wins (not bonuses).
    if (isWinner && deltaChips > 0) {
      storage.incrementCrewMemberChipsWon(identityId, deltaChips).catch(() => {});
      storage.awardWinStripes(identityId).catch(() => {});
    }
  }

  const canStartHand = canStartNextHand(nextPlayers, table.fundedSeats);
  table.state = {
    ...s,
    phase: canStartHand ? 'ANTE' : 'WAITING',
    currentBet: 0,
    raisesThisRound: 0,
    showdownSummary: null,
    heroChipChange: undefined,
    activePlayerId: canStartHand ? nextPlayers[firstActIdx].id : null,
    players: nextPlayers,
    deck: [],
    discardPile: [],
    communityCards: [],
    turnDeadline: null,
    messages: [{
      id: makeId(),
      text: canStartHand ? 'New hand.' : 'Hand settled. Rebuy before starting another hand.',
      time: Date.now(),
    }],
  };

  engineLog('PHASE', `${table.modeId}:${table.tableId}`, { from: 'SHOWDOWN', to: table.state.phase });
  if (canStartHand) scheduleNextBot(table);
}

// ─── Bot scheduling ───────────────────────────────────────────────────────────

function scheduleNextBot(table: GenericTable): void {
  if (ensureBettingActor(table)) return;
  const { state, handId } = table;
  if (!state.activePlayerId) return;

  const active = state.players.find(p => p.id === state.activePlayerId);

  // Safety net: if a human player is marked active but cannot act (all-in, chips=0)
  // in a BET phase, the normal bot-scheduling path exits here and nothing runs.
  // Catch that stall and auto-advance if the round is already complete.
  if (active && active.presence !== 'bot' && active.chips === 0 &&
      (state.phase.startsWith('BET')) &&
      isPhaseRoundOver(state)) {
    const fencedHand  = table.handId;
    const fencedPhase = table.state.phase;
    setTimeout(() => {
      if (table.handId !== fencedHand || table.state.phase !== fencedPhase) return;
      advanceToNextPhase(table);
      broadcastState(table);
      scheduleNextBot(table);
    }, 400);
    return;
  }

  if (!active || active.presence !== 'bot' || active.status !== 'active') return;
  if (table.humanSeats.has(active.id)) return;

  const botId          = active.id;
  const capturedHandId = handId;
  const capturedPhase  = state.phase;

  const existing = table.botTimers.get(botId);
  if (existing) clearTimeout(existing);

  const decisionType = capturedPhase.startsWith('BET') ? 'medium' as const : 'easy' as const;
  const thinkMs      = getModeBotThinkDelay(table.modeId, botTier(botId), decisionType);

  const timer = setTimeout(() => {
    table.botTimers.delete(botId);
    if (table.handId !== capturedHandId || table.state.phase !== capturedPhase) return;
    executeBotAction(table, botId);
  }, thinkMs);

  table.botTimers.set(botId, timer);
}

// ─── Seat release ─────────────────────────────────────────────────────────────
// "Between hands" = WAITING (lobby) OR the very start of ANTE before this player
// has posted their ante (they have not yet committed a chip to the hand).
// In both cases the seat is freed back to 'reserved' (open for a new player).
// Mid-hand: seat becomes a bot so the round completes cleanly.

function releaseSeat(table: GenericTable, seat: string): void {
  const phase      = table.state.phase;
  const seatPlayer = table.state.players.find(p => p.id === seat);
  const isBetweenHands = phase === 'WAITING' || (phase === 'ANTE' && !seatPlayer?.hasActed);

  table.state = {
    ...table.state,
    ...releaseSeatStreak(table.state, seat),
    players: table.state.players.map(p => {
      if (p.id !== seat) return p;
      if (isBetweenHands) {
        const emptyP = table.crewId ? 'open' as const : 'reserved' as const;
        return { ...p, presence: emptyP, status: 'sitting_out' as const, name: 'Open', cards: [], bet: 0, totalBet: 0 };
      }
      // Mid-hand: hand off to bot so the round completes cleanly.
      // Club tables have no bots — fold the seat instead so the hand advances.
      if (table.crewId) {
        return { ...p, presence: 'open' as const, status: 'folded' as const, name: 'Open', cards: [], bet: 0, totalBet: 0 };
      }
      return makeBotPlayer(p, getBotName(table.tableId, p.id));
    }),
  };

  if (!isBetweenHands) {
    if (table.crewId && table.state.activePlayerId === seat) {
      // Club table: the folded seat was the active player — advance past it.
      const myIdx  = table.state.players.findIndex(p => p.id === seat);
      const nextIdx = getNextActivePlayerIndex(table.state.players, myIdx, false);
      table.state = { ...table.state, activePlayerId: table.state.players[nextIdx].id };
    }
    broadcastState(table);
    scheduleNextBot(table);
  } else if (phase === 'ANTE' && table.state.activePlayerId === seat) {
    const myIdx  = table.state.players.findIndex(p => p.id === seat);
    const nextIdx = getNextActivePlayerIndex(table.state.players, myIdx, false);
    table.state = { ...table.state, activePlayerId: table.state.players[nextIdx].id };
    broadcastState(table);
    scheduleNextBot(table);
  } else {
    broadcastState(table);
  }
}

// ─── Bot action execution ─────────────────────────────────────────────────────

function executeBotAction(table: GenericTable, botId: string): void {
  if (table.humanSeats.has(botId)) return;

  if (table.actionLock) {
    const capturedHandId = table.handId;
    const capturedPhase  = table.state.phase;
    // Detroit 2026-10-16: track re-queue timer so it can be cleared (was untracked, caused double-actions).
    const existing = table.botTimers.get(`requeue:${botId}`);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      table.botTimers.delete(`requeue:${botId}`);
      if (table.handId !== capturedHandId || table.state.phase !== capturedPhase) return;
      // Detroit 2026-10-16: verify bot is still the active player before re-queueing.
      if (table.state.activePlayerId !== botId) return;
      const bot = table.state.players.find(p => p.id === botId);
      if (!bot || bot.status !== 'active' || bot.hasActed) return;
      executeBotAction(table, botId);
    }, 200);
    table.botTimers.set(`requeue:${botId}`, timer);
    return;
  }

  // Detroit 2026-10-16: verify bot is the active player and hasn't acted (prevents double-actions).
  if (table.state.activePlayerId !== botId) return;
  const botPlayer = table.state.players.find(p => p.id === botId);
  if (!botPlayer || botPlayer.status !== 'active' || botPlayer.hasActed) return;

  table.actionLock = true;

  try {
    const oldCurrentBet = table.state.currentBet;
    const result = table.mode.botAction(table.state, botId);
    if (!result) { table.actionLock = false; return; }

    const { stateUpdates, message, roundOver, nextPlayerId } = result;
    let newState: GameState = { ...table.state, ...stateUpdates };

    if (stateUpdates.players) {
      newState.players = newState.players.map(p => {
        const old = table.state.players.find(op => op.id === p.id);
        if (!old) return p;
        const chipLoss = Math.max(0, old.chips - p.chips);
        return { ...p, totalBet: (old.totalBet || 0) + chipLoss };
      });
    }

    if (message) newState = addMsg(newState, message);

    const wasRaise = (newState.currentBet ?? 0) > oldCurrentBet;
    if (wasRaise) {
      newState.players = newState.players.map(p =>
        p.id !== botId && p.status === 'active' ? { ...p, hasActed: false } : p
      );
    }

    engineLog('BOT', `${table.modeId}:${table.tableId}`, { bot: botId, action: message ?? '?', phase: table.state.phase });

    // Draw-animation transaction stamp for bot draws (same contract as
    // the human draw branch): count = slots whose card identity changed.
    if (table.state.phase.startsWith('DRAW')) {
      const oldBot = table.state.players.find(p => p.id === botId);
      const newBot = newState.players.find(p => p.id === botId);
      if (oldBot && newBot && newBot.hasActed) {
        const changed = newBot.cards.filter((c, i) => {
          const o = oldBot.cards[i];
          return !o || o.rank !== c.rank || o.suit !== c.suit;
        }).length;
        newState = {
          ...newState,
          players: newState.players.map(p => p.id === botId
            ? { ...p, lastDrawCount: changed, drawSeq: (oldBot.drawSeq ?? 0) + 1 }
            : p),
        };
      }
    }

    table.state = newState;
    table.actionLock = false;
    broadcastState(table);

    // Terminal-state guard (post-bot-action): same as afterHumanAction.
    if (resolveByFold(table)) return;
    if (table.state.phase.startsWith('BET') &&
        !table.state.players.some(p => p.status === 'active' && p.chips > 0)) {
      ensureBettingActor(table);
      return;
    }

    if (roundOver) {
      const capturedHandId = table.handId;
      const capturedPhase  = table.state.phase;
      setTimeout(() => {
        if (table.handId !== capturedHandId || table.state.phase !== capturedPhase) return;
        advanceToNextPhase(table);
        broadcastState(table);
        scheduleNextBot(table);
      }, wasRaise ? 500 : 350);
    } else if (nextPlayerId) {
      table.state = { ...table.state, activePlayerId: nextPlayerId };
      armTurnTimer(table); // P4: arm timer if next player is human
      broadcastState(table);
      scheduleNextBot(table);
    }
  } catch (err) {
    engineLog('ERROR', `${table.modeId}:${table.tableId}`, { msg: 'bot-action-threw', bot: botId });
    console.error('[genericEngine:ERROR] bot action error:', err);
    table.actionLock = false;
  }
}

// ─── After-human-action plumbing ──────────────────────────────────────────────

function afterHumanAction(table: GenericTable, wasRaise = false): void {
  // P4: clear any armed turn timer for the player who just acted.
  clearTurnTimer(table);
  broadcastState(table);

  // Terminal-state guard: lone survivor wins by fold, or zero actors → reset.
  // Must run BEFORE isPhaseRoundOver to short-circuit phase advancement.
  if (resolveByFold(table)) return;

  if (isPhaseRoundOver(table.state)) {
    if (table.state.phase.startsWith('BET') &&
        !table.state.players.some(p => p.status === 'active' && p.chips > 0)) {
      ensureBettingActor(table);
      return;
    }
    const capturedHandId = table.handId;
    const capturedPhase  = table.state.phase;
    setTimeout(() => {
      if (table.handId !== capturedHandId || table.state.phase !== capturedPhase) return;
      advanceToNextPhase(table);
      broadcastState(table);
      scheduleNextBot(table);
    }, wasRaise ? 500 : 350);
  } else {
    const s = table.state;
    const isDrawPhase    = s.phase.startsWith('DRAW');
    const isDeclarePhase = s.phase === 'DECLARE';
    const skipAllIn      = !isDrawPhase && !isDeclarePhase;
    const myIdx   = s.players.findIndex(p => p.id === s.activePlayerId);
    let nextIdx: number;
    if (s.phase === 'DECLARE') {
      // Advance to the next active player who has NOT yet declared / declared+bet.
      // This correctly skips all-in players that were auto-declared before the
      // human's turn, preventing the turn from cycling back to already-acted players.
      nextIdx = myIdx;
      for (let i = 1; i <= s.players.length; i++) {
        const idx = (myIdx + i) % s.players.length;
        if (s.players[idx].status === 'active' && !s.players[idx].hasActed) { nextIdx = idx; break; }
      }
    } else {
      nextIdx = getNextActivePlayerIndex(s.players, myIdx, skipAllIn);
    }
    table.state = { ...s, activePlayerId: s.players[nextIdx].id };
    armTurnTimer(table); // P4: arm timer if next player is human
    broadcastState(table);
    scheduleNextBot(table);
  }
}

// ─── Retired-mode compatibility shim ─────────────────────────────────────────
// The 9→4 lineup cut (Oct 2026) removed these modes from MODE_REGISTRY, but
// already-installed native clients bundle their UI locally and still render the
// old mode buttons. Instead of a cryptic unknown-mode rejection, retired modes
// get a graceful "update the app" response carrying both store listings so the
// client can render a one-tap Update button. No game logic is revived — this is
// a rejection with directions, same pattern as the legacy rebuy shim.
export const RETIRED_MODES: Record<string, string> = {
  dead7:        'Dead 7',
  fifteen35:    'Fifteen-Thirty-Five',
  suits_poker:  'Suits Poker',
  kamikaze:     'Kamikaze',
  bonecrusher:  'Bonecrusher',
};

const RETIRED_MODE_APP_STORE_URL = 'https://apps.apple.com/app/id6796398661';
const RETIRED_MODE_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.dgmentertainment.poker';

function sendRetiredModeResponse(ws: WebSocket, modeId: string): void {
  const modeName = RETIRED_MODES[modeId];
  try {
    ws.send(JSON.stringify({
      type: 'mode:retired',
      modeId,
      modeName,
      message: `${modeName} has been retired. Update the app to play the new lineup: Badugi, Flushed Up, Lady Luck, and Box Chevy.`,
      storeUrls: { ios: RETIRED_MODE_APP_STORE_URL, android: RETIRED_MODE_PLAY_STORE_URL },
    }));
  } catch { /* ignore — connection already dead */ }
}

// ─── Get or create table ─────────────────────────────────────────────────────

export function getOrCreateTable(
  modeId: string,
  tableId: string,
  isPrivate = false,
  quickPlay = false,
  options: { maxPlayers?: number; botsEnabled?: boolean; crewId?: string; stakeTier?: StakeTierId } = {}
): GenericTable | null {
  const engine = MODE_REGISTRY[modeId];
  const mode = engine?.mode;
  if (!mode) return null;

  const key = tableKey(modeId, tableId);
  if (!tables.has(key)) {
    // Detroit 2026-10-21: every generic mode seats 5 — Badugi (Phase 1),
    // Flushed Up (its five-seat phase), and Box Chevy (its own approved
    // five-seat phase, mockup v3). The 2026-10-15 four-seat caps are gone.
    const defaultMax = 5;
    const maxPlayers  = options.maxPlayers  ?? defaultMax;
    const botsEnabled = options.botsEnabled ?? !isPrivate;
    const stakeTier = getStakeTierId(options.stakeTier);
    const joinWindowEndsAt = isPrivate || quickPlay ? 0 : Date.now() + JOIN_WINDOW_MS;
    tables.set(key, {
      tableId,
      modeId,
      mode,
      engine,
      state: makeInitialState(tableId, !!options.crewId, getStakeTier(stakeTier).minBet),
      handId: 0,
      actionLock: false,
      leavePromises: new Map(),
      leavingSeats: new Set(),
      botTimers: new Map(),
      connections: new Map(),
      humanSeats: new Set(),
      sessionToSeat: new Map(),
      seatToIdentityId: new Map(),
      lastChipSyncHand: new Map(),
      spectators: new Map(),
      disconnectTimers: new Map(),
      publicCardIndicesPerPlayer: {},
      joinWindowEndsAt,
      isPrivate,
      maxPlayers,
      botsEnabled,
      crewId: options.crewId,
      stakeTier,
      lastActivityAt: Date.now(),
      chipsAtHandStart: new Map(),
      rebuyBustEvents: new Map(),
      sessionStats: new Map(),
      seatBankroll: new Map(),
      seatLeaveIds: new Map(),
      pendingFundingSeats: new Set(),
      fundedSeats: new Set(),
      fundingPromises: new Map(),
      seatTimeBankSessionUsed: new Map(),
      seatTimeBankLastTurnKey: new Map(),
    });
    engineLog('TABLE_CREATE', `${modeId}:${tableId}`, { source: 'new', mode: modeId, joinWindowMs: JOIN_WINDOW_MS, isPrivate, quickPlay, maxPlayers, botsEnabled });
    if (!isPrivate && !quickPlay && botsEnabled) {
      scheduleModeBotFill(key);
    }
  } else {
    // Refresh crewId and botsEnabled from options so a restored table (which
    // defaults to crewId=undefined, botsEnabled=true) picks up the correct
    // values as soon as the first player reconnects after a server restart.
    const t = tables.get(key)!;
    if (options.crewId !== undefined)     t.crewId     = options.crewId;
    if (options.botsEnabled !== undefined) t.botsEnabled = options.botsEnabled;
    if (options.stakeTier !== undefined) {
      t.stakeTier = getStakeTierId(options.stakeTier);
      t.state = { ...t.state, minBet: getStakeTier(t.stakeTier).minBet };
    }
  }
  return tables.get(key)!;
}

// ─── Public API ───────────────────────────────────────────────────────────────

function registerWalletSpectator(table: GenericTable, sessionId: string, ws: WebSocket, name?: string) {
  table.spectators.set(sessionId, { ws, name: name ?? 'Spectator' });
  try {
    const specInitState = maskStateForPlayer(table.state, '__spectator__', table.publicCardIndicesPerPlayer);
    ws.send(JSON.stringify({ type: 'mode:init', modeId: table.modeId, playerId: '__spectator__', role: 'spectator',
      state: { ...specInitState, handId: table.handId, players: enrichPlayersForWire(table, specInitState.players) }, serverNow: Date.now() }));
  } catch {}
  broadcastState(table);
}

async function ensureGenericSeatFunded(
  table: GenericTable,
  seat: string,
  identityId: string,
  playerName: string | undefined,
  buyinChips: number | undefined,
  isReconnect: boolean,
  hadSessionStats: boolean,
): Promise<boolean> {
  if (table.fundedSeats.has(seat)) return true;

  let fundingPromise = table.fundingPromises.get(seat);
  if (!fundingPromise) {
    table.pendingFundingSeats.add(seat);
    fundingPromise = (async (): Promise<boolean> => {
      try {
        const profile = await storage.getOrCreatePlayer(identityId, playerName);
        if (!profile || !Number.isFinite(profile.chipBalance)) {
          throw new Error('Wallet profile is unavailable.');
        }
        if (profile.chipBalance <= 0 && !isReconnect) {
          throw new Error('A positive wallet balance is required to join a table.');
        }
        if (tables.get(tableKey(table.modeId, table.tableId)) !== table ||
            table.seatToIdentityId.get(seat) !== identityId ||
            table.leavingSeats.has(seat)) return false;

        const player = table.state.players.find(p => p.id === seat);
        if (!player || player.presence !== 'human') return false;
        const isBetweenHands = table.state.phase === 'WAITING' || table.state.phase === 'ANTE';
        const preserveRestoredStack = isReconnect && !hadSessionStats && !isBetweenHands;
        if (!preserveRestoredStack) {
          const requestedBuyin = !isReconnect ? buyinChips ?? profile.chipBalance : profile.chipBalance;
          const effectiveStack = Math.min(clampBuyIn(requestedBuyin, table.state.minBet), profile.chipBalance);
          table.state = {
            ...table.state,
            players: table.state.players.map(p =>
              p.id === seat ? { ...p, chips: effectiveStack, subscriptionTier: profile.activeSubscriptionTier ?? null } : p
            ),
          };
          table.seatBankroll.set(seat, Math.max(0, profile.chipBalance - effectiveStack));
          table.chipsAtHandStart.set(seat, effectiveStack);
          table.sessionStats.set(seat, {
            startChips: effectiveStack,
            handsPlayed: 0,
            biggestPotWon: 0,
            winStreak: table.state.winStreaks?.[seat] ?? 0,
            lossStreak: 0,
            sessionHighProfit: 0,
            sessionLowProfit: 0,
            recentDeltas: [],
          });
        }

        try {
          await storage.setPlayerActiveTable(identityId, table.tableId, seat, table.modeId);
        } catch (error) {
          console.error(`[genericEngine] Failed to persist player active table: ${table.modeId}:${table.tableId}`, error);
        }
        table.fundedSeats.add(seat);
        broadcastState(table);
        return true;
      } catch (error) {
        const rejectionMessage = error instanceof Error && error.message === 'A positive wallet balance is required to join a table.'
          ? error.message
          : 'Unable to load your wallet. Please try again.';
        if (table.seatToIdentityId.get(seat) === identityId && !table.fundedSeats.has(seat)) {
          const currentWs = table.connections.get(seat);
          const currentSession = Array.from(table.sessionToSeat.entries()).find(([, heldSeat]) => heldSeat === seat)?.[0];
          for (const [sid, heldSeat] of table.sessionToSeat) {
            if (heldSeat === seat) table.sessionToSeat.delete(sid);
          }
          table.connections.delete(seat);
          table.humanSeats.delete(seat);
          table.seatToIdentityId.delete(seat);
          table.seatLeaveIds.delete(seat);
          table.sessionStats.delete(seat);
          table.chipsAtHandStart.delete(seat);
          table.lastChipSyncHand.delete(seat);
          table.seatBankroll.delete(seat);
          table.fundedSeats.delete(seat);
          releaseSeat(table, seat);
          if (rejectionMessage === 'A positive wallet balance is required to join a table.' && currentWs && currentSession) {
            registerWalletSpectator(table, currentSession, currentWs, playerName);
            return false;
          }
          try {
            currentWs?.send(JSON.stringify({ type: 'error', message: rejectionMessage }));
            currentWs?.close();
          } catch {}
        }
        console.error(`[genericEngine] Failed to load player wallet before seating: ${table.modeId}:${table.tableId}`, error);
        return false;
      }
    })();
    table.fundingPromises.set(seat, fundingPromise);
  }

  let funded = false;
  try {
    funded = await fundingPromise;
  } finally {
    if (table.fundingPromises.get(seat) === fundingPromise) {
      table.fundingPromises.delete(seat);
      table.pendingFundingSeats.delete(seat);
    }
  }
  return funded && table.fundedSeats.has(seat);
}

export async function addGenericConnection(
  tableId: string,
  modeId: string,
  sessionId: string,
  ws: WebSocket,
  playerName?: string,
  isPrivate = false,
  quickPlay = false,
  identityId?: string,
  options: { maxPlayers?: number; botsEnabled?: boolean; crewId?: string; stakeTier?: StakeTierId; spectateOnly?: boolean } = {},
  buyinChips?: number
): Promise<string | null> {
  const key = tableKey(modeId, tableId);
  const isNew = !tables.has(key);
  const table = getOrCreateTable(modeId, tableId, isPrivate, quickPlay, options);
  if (!table) {
    if (RETIRED_MODES[modeId]) {
      // Graceful retired-mode response for clients that understand it (web +
      // future native builds). Old native clients don't know `mode:retired` and
      // would spin forever on it, so ALSO send the legacy `mode:error` they
      // already handle — that lands them on their connection-failed state
      // instead of a hang. No error codes are shown to the user either way.
      sendRetiredModeResponse(ws, modeId);
    }
    try { ws.send(JSON.stringify({ type: 'mode:error', reason: 'unknown-mode' })); } catch {}
    return null;
  }
  if (isNew && quickPlay && !options.spectateOnly) {
    quickFillBots(table);
  }

  const watchOnly = options.spectateOnly === true;
  let seat = watchOnly ? null : assignSeat(table, sessionId, identityId);
  if (!seat) {
    // Table full — register as spectator
    table.spectators.set(sessionId, { ws, name: playerName ?? 'Spectator' });
    engineLog('SPECTATOR_JOIN', `${modeId}:${tableId}`, { count: table.spectators.size });
    try {
      const specInitState = maskStateForPlayer(table.state, '__spectator__', table.publicCardIndicesPerPlayer);
      ws.send(JSON.stringify({
        type: 'mode:init',
        playerId: '__spectator__',
        modeId,
        role: 'spectator',
        state: { ...specInitState, handId: table.handId, players: enrichPlayersForWire(table, specInitState.players) },
        serverNow: Date.now(),
      }));
    } catch {}
    broadcastState(table);
    return '__spectator__';
  }
  if (!identityId) {
    try {
      ws.send(JSON.stringify({ type: 'error', message: 'An authenticated player identity is required to join.' }));
      ws.close();
    } catch {}
    return null;
  }
  if (table.leavingSeats.has(seat)) {
    try { ws.send(JSON.stringify({ type: 'error', message: 'This seat is currently leaving.' })); } catch {}
    return null;
  }

  // ── Multi-tab / duplicate identity guard ────────────────────────────────────
  if (identityId) {
    let foundSeat: string | null = null;
    for (const [s, id] of table.seatToIdentityId.entries()) {
      if (id === identityId && s !== seat) { foundSeat = s; break; }
    }
    if (foundSeat) {
      if (table.connections.has(foundSeat)) {
        // Second tab / device while first is active: take over the seat.
        let oldSessionId: string | null = null;
        for (const [sid, s] of table.sessionToSeat.entries()) {
          if (s === foundSeat) { oldSessionId = sid; break; }
        }
        if (oldSessionId) {
          const oldWs = table.connections.get(foundSeat);
          if (oldWs) {
            try { oldWs.send(JSON.stringify({ type: 'mode:superseded', reason: 'seat_taken_over' })); } catch {}
          }
          table.sessionToSeat.delete(oldSessionId);
          table.connections.delete(foundSeat);
          table.humanSeats.delete(foundSeat);
          const dt = table.disconnectTimers.get(foundSeat);
          if (dt) { clearTimeout(dt); table.disconnectTimers.delete(foundSeat); }
        }
        engineLog('SESSION_TAKEOVER', `${modeId}:${tableId}`, {
          seat: foundSeat,
        });
        seat = foundSeat as typeof seat;
      } else {
        // No active connection: reconnect from new tab/device.
        const dt = table.disconnectTimers.get(foundSeat);
        if (dt) { clearTimeout(dt); table.disconnectTimers.delete(foundSeat); }
        engineLog('RECONNECT_NEW_TAB', `${modeId}:${tableId}`, {
          reclaimedSeat: foundSeat,
        });
        seat = foundSeat as typeof seat;
      }
    }
  }

  // The identity's own seat may be mid-settlement (reconnect expiry or the idle
  // sweeper): reclaiming it now would race the settlement. The earlier
  // leavingSeats check saw the assignSeat result, not this foundSeat substitution.
  if (table.leavingSeats.has(seat)) {
    try { ws.send(JSON.stringify({ type: 'error', message: 'This seat is currently leaving.' })); } catch {}
    return null;
  }

  // Cancel any pending reconnect-expiry timer for this seat.
  const pendingDisconnect = table.disconnectTimers.get(seat);
  if (pendingDisconnect) { clearTimeout(pendingDisconnect); table.disconnectTimers.delete(seat); }

  const sameSession = table.sessionToSeat.get(sessionId) === seat;
  const mappedIdentity = table.seatToIdentityId.get(seat);
  if (identityId && mappedIdentity && mappedIdentity !== identityId) {
    try { ws.send(JSON.stringify({ type: 'error', message: 'This seat belongs to another account.' })); } catch {}
    return null;
  }
  const isReconnect = identityId
    ? mappedIdentity === identityId
    : sameSession && !mappedIdentity;
  const streakClaim = claimSeatStreak(table.state, seat, identityId, sameSession, mappedIdentity);
  if (!isReconnect) {
    for (const [oldSession, heldSeat] of table.sessionToSeat) {
      if (heldSeat === seat) table.sessionToSeat.delete(oldSession);
    }
  }
  table.sessionToSeat.set(sessionId, seat);
  table.connections.set(seat, ws);
  table.humanSeats.add(seat);

  // P4 (architect M-3): if this human reconnects into a seat that is the
  // active player in an interactive phase, the prior timer (set when the
  // seat was already 'human') is fine — but if the seat just transitioned
  // from 'reserved' or this is a restored table with no timer, we must arm.
  // armTurnTimer is idempotent (bumps gen + clears any existing handle).
  const willBeActiveHuman =
    table.state.activePlayerId === seat &&
    INTERACTIVE_PHASES.has(table.state.phase);

  const wasReserved = (p => p === 'reserved' || p === 'open')(table.state.players.find(p => p.id === seat)?.presence ?? '');
  table.state = {
    ...table.state,
    ...streakClaim,
    players: table.state.players.map(p => {
      if (p.id !== seat) return p;
      return {
        ...p,
        ...(playerName ? { name: playerName } : {}),
        presence: 'human' as const,
        ...(wasReserved ? { status: 'active' as const } : {}),
      };
    }),
  };

  // Restart the bot-fill + auto-start timer whenever a human joins or reconnects
  // to a WAITING table that has no active fill timer.  This covers:
  //   • tables restored after a server restart (timer never ran)
  //   • original timer already fired but game didn't start (edge-case: player
  //     disconnected mid-fill, changing humanCount and aborting scheduleAutoStart)
  //   • iOS Safari reconnects where a new sessionId is generated each time
  // We intentionally omit !isReconnect so returning players also get bots.
  if (
    !isNew &&
    !table.botFillTimer && table.state.phase === 'WAITING' &&
    !table.crewId && table.botsEnabled && !isPrivate
  ) {
    console.log(`[botFill] re-scheduling fill for ${modeId}:${tableId} isReconnect=${isReconnect}`);
    scheduleModeBotFill(key);
  }

  // ── Persist identity and load chips ────────────────────────────────────────
  if (identityId) {
    table.seatToIdentityId.set(seat, identityId);

    const hadSessionStats = table.sessionStats.has(seat);
    if (!hadSessionStats) {
      const placeholder = table.state.players.find(p => p.id === seat)?.chips ?? 1000;
      table.sessionStats.set(seat, {
        startChips: placeholder,
        handsPlayed: 0,
        biggestPotWon: 0,
        winStreak: table.state.winStreaks?.[seat] ?? 0,
        lossStreak: 0,
        sessionHighProfit: 0,
        sessionLowProfit: 0,
        recentDeltas: [],
      });
      table.chipsAtHandStart.set(seat, placeholder);
      table.lastChipSyncHand.set(seat, table.handId);
    }

    // Keep one idempotency key for this seat session and wait for canonical
    // wallet funding before dispatching the initialized seat.
    if (!isReconnect || !table.seatLeaveIds.has(seat)) {
      table.seatLeaveIds.set(seat, randomUUID());
    }
    if (!table.fundedSeats.has(seat) &&
        !await ensureGenericSeatFunded(table, seat, identityId, playerName, buyinChips, isReconnect, hadSessionStats)) {
      if (table.spectators.has(sessionId)) {
        return '__spectator__';
      }
      return null;
    }
  }

  if (
    !table.botFillTimer && table.state.phase === 'WAITING' &&
    !table.crewId && table.botsEnabled && !isPrivate && !quickPlay
  ) {
    scheduleModeBotFill(key);
  }

  // P4 (architect M-3): if this human is the active seat in an interactive
  // phase (restored table or post-reserved-flip mid-hand), arm the turn
  // timer now. armTurnTimer is idempotent — bumps gen + replaces any handle.
  if (willBeActiveHuman) {
    armTurnTimer(table);
  }

  engineLog(isReconnect ? 'RECONNECT' : 'PLAYER_JOIN', `${modeId}:${tableId}`, {
    player: seat,
    phase: table.state.phase,
    wasReserved,
    hasIdentity: !!identityId,
  });

  if (
    table.sessionToSeat.get(sessionId) !== seat ||
    table.connections.get(seat) !== ws ||
    table.seatToIdentityId.get(seat) !== identityId ||
    !table.fundedSeats.has(seat)
  ) return null;

  try {
    const initState = maskStateForPlayer(table.state, seat, table.publicCardIndicesPerPlayer);
    ws.send(JSON.stringify({
      type: 'mode:init',
      playerId: seat,
      modeId,
      // handId rides along exactly as broadcast snapshots carry it
      // (snapshot serializer spreads table.handId into the state). The
      // init payload used to omit it, so a reconnecting client's first
      // state had handId undefined — harmless to the client, but the
      // wire was inconsistent and hand-tracking checks sampled a
      // missing field (found 2026-10-21 via the fu5/bc5 harnesses).
      state: { ...initState, handId: table.handId, players: enrichPlayersForWire(table, initState.players) },
      sessionStats: buildSessionStats(table, seat),
      crewId: table.crewId ?? null,
      serverNow: Date.now(),
    }));
  } catch {}

  return seat;
}

// ─── Reconnect expiry (Phase 2 round 4, Fix 7) ────────────────────────────────
// Same contract as the Badugi helper: one timer per owned, unconnected seat;
// on expiry the seat settles through settleGenericLeave → syncPlayerLeaveDelta.
function armGenericReconnectExpiry(
  key: string,
  seat: string,
  capturedSession: string | null,
  delayMs: number = RECONNECT_TIMEOUT_MS,
  attempt = 0,
): void {
  const table = tables.get(key);
  if (!table) return;
  const prior = table.disconnectTimers.get(seat);
  if (prior) clearTimeout(prior);
  const timer = setTimeout(() => {
    if (table.disconnectTimers.get(seat) !== timer) return; // superseded or cancelled
    table.disconnectTimers.delete(seat);
    if (tables.get(key) !== table) return;                   // table swept/replaced
    if (table.connections.has(seat)) return;                 // owner is back
    engineLog('RECONNECT_EXPIRED', key, { player: seat });
    void settleExpiredGenericSeat(table, seat, capturedSession, attempt);
  }, delayMs);
  table.disconnectTimers.set(seat, timer);
}

/** Settle an owned, unconnected seat exactly once (see settleExpiredBadugiSeat). */
async function settleExpiredGenericSeat(
  table: GenericTable,
  seat: string,
  capturedSession: string | null,
  attempt = 0,
): Promise<void> {
  const inFlight = table.leavePromises.get(seat);
  if (inFlight) { await inFlight.catch(() => {}); return; }

  const identityId = table.seatToIdentityId.get(seat);
  if (!identityId) {
    dropSeatSessions(table.sessionToSeat, seat);
    releaseSeat(table, seat);
    return;
  }
  if (!table.seatLeaveIds.has(seat)) table.seatLeaveIds.set(seat, randomUUID());

  table.leavingSeats.add(seat);
  const pending = settleGenericLeave(table, table.modeId, capturedSession ?? '', seat);
  table.leavePromises.set(seat, pending);
  try {
    await pending;
    dropSeatSessions(table.sessionToSeat, seat);
  } catch (error) {
    table.leavingSeats.delete(seat);
    console.error(`[genericEngine] Expiry settlement failed for ${table.modeId}:${table.tableId}:${seat} (attempt ${attempt + 1}) — retrying`, error);
    const key = tableKey(table.modeId, table.tableId);
    if (tables.get(key) === table && table.seatToIdentityId.get(seat) === identityId && !table.connections.has(seat)) {
      armGenericReconnectExpiry(key, seat, capturedSession, expiryRetryDelayMs(attempt), attempt + 1);
    }
  } finally {
    if (table.leavePromises.get(seat) === pending) table.leavePromises.delete(seat);
  }
}

export function removeGenericConnection(tableId: string, sessionId: string, intentional = false): Promise<void> {
  if (!intentional) return removeGenericDisconnect(tableId, sessionId, false);
  for (const modeId of Object.keys(MODE_REGISTRY)) {
    const table = tables.get(tableKey(modeId, tableId));
    if (!table) continue;
    if (table.spectators.has(sessionId)) return removeGenericDisconnect(tableId, sessionId, false);
    const seat = table.sessionToSeat.get(sessionId);
    if (!seat) continue;
    const existing = table.leavePromises.get(seat);
    if (existing) return existing;
    table.leavingSeats.add(seat);
    const pending = settleGenericLeave(table, modeId, sessionId, seat);
    table.leavePromises.set(seat, pending);
    void pending.finally(() => {
      if (table.leavePromises.get(seat) === pending) table.leavePromises.delete(seat);
    }).catch(() => {});
    return pending;
  }
  return Promise.resolve();
}

async function settleGenericLeave(
  table: GenericTable,
  modeId: string,
  sessionId: string,
  seat: string,
): Promise<void> {
  while (table.actionLock) await new Promise(resolve => setTimeout(resolve, 5));
  table.actionLock = true;
  try {
    while (table.pendingFundingSeats.has(seat)) await new Promise(resolve => setTimeout(resolve, 5));
    if (table.showdownResolvePromise) await table.showdownResolvePromise;
    if (table.settlementPromise) await table.settlementPromise;
    if (table.state.phase === 'SHOWDOWN') await resetToAnte(table);
    if (table.settlementPromise) await table.settlementPromise;

    const identityId = table.seatToIdentityId.get(seat);
    if (identityId) {
      const player = table.state.players.find(p => p.id === seat);
      const baseline = player ? table.chipsAtHandStart.get(seat) ?? player.chips : 0;
      await storage.syncPlayerLeaveDelta(
        identityId,
        table.tableId,
        table.seatLeaveIds.get(seat) ?? sessionId,
        player ? player.chips - baseline : 0,
      );
      table.seatToIdentityId.delete(seat);
      table.fundedSeats.delete(seat);
      table.lastChipSyncHand.delete(seat);
      table.sessionStats.delete(seat);
      table.chipsAtHandStart.delete(seat);
      table.seatBankroll.delete(seat);
      table.seatLeaveIds.delete(seat);
      table.seatTimeBankSessionUsed.delete(seat);
      table.seatTimeBankLastTurnKey.delete(seat);
    }

    table.sessionToSeat.delete(sessionId);
    table.connections.delete(seat);
    table.humanSeats.delete(seat);
    table.actionLock = false;
    releaseSeat(table, seat);
    table.leavingSeats.delete(seat);
    engineLog('PLAYER_LEAVE', `${modeId}:${table.tableId}`, {
      player: seat,
      remaining: table.connections.size,
      intentional: true,
    });
  } finally {
    table.actionLock = false;
  }
}

async function removeGenericDisconnect(tableId: string, sessionId: string, intentional = false): Promise<void> {
  // Try all registered modes to find the table
  for (const modeId of Object.keys(MODE_REGISTRY)) {
    const key = tableKey(modeId, tableId);
    const table = tables.get(key);
    if (!table) continue;

    // Handle spectator disconnect
    if (table.spectators.has(sessionId)) {
      table.spectators.delete(sessionId);
    engineLog('SPECTATOR_LEAVE', `${modeId}:${tableId}`, { remaining: table.spectators.size });
      broadcastState(table);
      return;
    }

    const seat = table.sessionToSeat.get(sessionId);
    if (!seat) continue;

    // Complete any hand-end persistence before taking a final unsynced delta.
    // resetToAnte is idempotent, so leaving during showdown can safely wait.
    if (intentional && table.settlementPromise) await table.settlementPromise;

    table.connections.delete(seat);
    table.humanSeats.delete(seat);

    // On intentional leave: remove sessionToSeat so the seat can be reassigned.
    // On disconnect: keep it so a same-session refresh reclaims the same seat.
    if (intentional) {
      table.sessionToSeat.delete(sessionId);
    }

    const identityId = table.seatToIdentityId.get(seat);
    if (identityId && intentional) {
      const player = table.state.players.find(p => p.id === seat);
      const baseline = player ? table.chipsAtHandStart.get(seat) ?? player.chips : 0;
      await storage.syncPlayerLeaveDelta(
        identityId,
        table.tableId,
        table.seatLeaveIds.get(seat) ?? sessionId,
        player ? player.chips - baseline : 0,
      );
      table.seatToIdentityId.delete(seat);
      table.fundedSeats.delete(seat);
      table.lastChipSyncHand.delete(seat);
      table.sessionStats.delete(seat);
      table.chipsAtHandStart.delete(seat);
      table.seatBankroll.delete(seat);
      table.seatTimeBankSessionUsed.delete(seat);
      table.seatTimeBankLastTurnKey.delete(seat);
    }

    if (intentional) {
      releaseSeat(table, seat);
    } else {
      // Convert disconnected human to bot immediately so the game continues.
      // On reconnect the seat's presence is restored to 'human'.
      const phase = table.state.phase;
      const isMidHand = phase !== 'WAITING' && phase !== 'SHOWDOWN';
      const disconnectedPlayer = table.state.players.find(p => p.id === seat);
      if (isMidHand && disconnectedPlayer && disconnectedPlayer.presence === 'human') {
        table.state = {
          ...table.state,
          players: table.state.players.map(p =>
            p.id === seat ? makeBotPlayer(p, getBotName(table.tableId, p.id)) : p
          ),
        };
        broadcastState(table);
        scheduleNextBot(table);
      }

      // Give the player RECONNECT_TIMEOUT_MS to return; on expiry the seat is SETTLED, then released.
      armGenericReconnectExpiry(key, seat, sessionId);
    }

    engineLog(intentional ? 'PLAYER_LEAVE' : 'PLAYER_DISCONNECT', `${modeId}:${tableId}`, {
      player: seat,
      remaining: table.connections.size,
      intentional,
    });
    // Notify remaining clients immediately — without this, opponents only
    // learn of the disconnect on the next game action and presence-driven
    // UI (the DC indicator) goes stale for up to a full turn timer.
    broadcastState(table);
    return;
  }
}

// ─── Per-recipient chat broadcast (respects block lists) ─────────────────────
// Replaces broadcastState() for 'chat' actions.  For every human seat the
// sender's profile UUID is resolved via seatToIdentityId; if the recipient has
// blocked the sender, the new message is stripped from their snapshot.
// table.state.chatMessages is NOT mutated — filtering is presentation-only.
async function broadcastChatFiltered(table: GenericTable, senderSeat: string): Promise<void> {
  const senderProfileId = table.seatToIdentityId.get(senderSeat);
  const spectatorCount  = table.spectators.size;
  const stateWithMeta   = spectatorCount > 0
    ? { ...table.state, spectatorCount }
    : table.state;
  const pub = table.publicCardIndicesPerPlayer;

  for (const [recipientSeat, ws] of Array.from(table.connections.entries())) {
    if (ws.readyState !== 1) continue;
    const recipientProfileId = table.seatToIdentityId.get(recipientSeat);

    let baseState = stateWithMeta;
    if (senderProfileId && recipientProfileId && senderProfileId !== recipientProfileId) {
      try {
        const blocked = await storage.isBlocked(recipientProfileId, senderProfileId);
        if (blocked) {
          baseState = {
            ...stateWithMeta,
            chatMessages: stateWithMeta.chatMessages.filter(m => m.senderId !== senderSeat),
          };
        }
      } catch { /* degrade to unfiltered delivery on DB error */ }
    }

    try {
      let personalState = maskStateForPlayer(baseState, recipientSeat, pub);
      if (table.state.phase === 'SHOWDOWN') {
        const prevChips = table.chipsAtHandStart.get(recipientSeat);
        if (prevChips !== undefined) {
          const nowChips = table.state.players.find(p => p.id === recipientSeat)?.chips ?? prevChips;
          personalState = { ...personalState, heroChipChange: nowChips - prevChips };
        }
      }
      ws.send(JSON.stringify({
        type: 'mode:snapshot',
        state: { ...personalState, players: enrichPlayersForWire(table, personalState.players) },
        sessionStats: buildSessionStats(table, recipientSeat),
        serverNow: Date.now(),
      }));
    } catch {}
  }

  // Spectators are observers — no block filtering applied
  for (const [, spec] of Array.from(table.spectators.entries())) {
    if (spec.ws.readyState !== 1) continue;
    try {
      const spectatorView = maskStateForPlayer(stateWithMeta, '__spectator__', pub);
      spec.ws.send(JSON.stringify({ type: 'mode:snapshot', state: { ...spectatorView, players: enrichPlayersForWire(table, spectatorView.players) }, serverNow: Date.now() }));
    } catch {}
  }

  scheduleGenericSave(tableKey(table.modeId, table.tableId), table.state, table.handId);
}

export async function rebuyGenericSeat(
  modeId: string,
  tableId: string,
  seat: string,
  identityId: string,
  requestId: string,
  kind: 'free' | 'reserve' | 'borrow' | 'legacy',
  amount?: number,
): Promise<{ chips: number; walletBalance: number }> {
  const requestKey = `${modeId}:${identityId}:${tableId}:${seat}:${requestId}`;
  return runIdempotentTableRebuyRequest(requestKey, async () => {
    const table = tables.get(tableKey(modeId, tableId));
    if (!table || table.modeId !== modeId) throw new Error('This table is no longer available.');

    let acquiredLock = false;
    for (let attempt = 0; attempt < 400; attempt++) {
      if (table.leavingSeats.has(seat)) throw new Error('You are leaving this table.');
      const funding = table.fundingPromises.get(seat);
      if (funding) {
        if (!await funding) throw new Error('Your table buy-in could not be confirmed.');
        continue;
      }
      if (table.pendingFundingSeats.has(seat) || !table.fundedSeats.has(seat)) {
        throw new Error('Your table buy-in is not confirmed. Please reconnect.');
      }
      if (table.showdownResolvePromise) {
        await table.showdownResolvePromise;
        continue;
      }
      if (table.settlementPromise) {
        await table.settlementPromise;
        continue;
      }
      if (table.state.phase === 'SHOWDOWN') {
        await resetToAnte(table);
        continue;
      }
      if (table.actionLock) {
        await new Promise(resolve => setTimeout(resolve, 5));
        continue;
      }
      table.actionLock = true;
      acquiredLock = true;
      break;
    }
    if (!acquiredLock) throw new Error('The table is busy. Please try again.');
    try {
      if (table.leavingSeats.has(seat) || table.connections.get(seat)?.readyState !== 1 ||
          table.seatToIdentityId.get(seat) !== identityId || !table.fundedSeats.has(seat)) {
        throw new Error('Your player seat is no longer available.');
      }
      if (table.state.phase !== 'WAITING' && table.state.phase !== 'ANTE') {
        throw new Error('Wait until the current hand finishes before rebuying.');
      }
      const player = table.state.players.find(p => p.id === seat);
      if (!player || player.presence !== 'human' || player.status === 'active' || player.chips !== 0) {
        throw new Error('A rebuy is only available to your busted table seat.');
      }

      const handId = table.handId;
      const bustEvent = getTableRebuyBustEvent(table.rebuyBustEvents, seat, identityId);
      if (bustEvent.claimed) {
        throw new Error('A rebuy has already been used for this bust event.');
      }
      const eventId = bustEvent.eventId;
      const baseline = table.chipsAtHandStart.get(seat) ?? 0;
      const { minBuyin, maxBuyin } = getBuyInBounds(table.state.minBet);
      const profile = await storage.getPlayerProfile(identityId);
      if (!profile) throw new Error('Your chip balance could not be loaded.');

      const availableReserve = Math.max(0, profile.chipBalance - baseline);
      const maxTransfer = Math.min(maxBuyin - player.chips, availableReserve);
      let rebuyKind = kind;
      let rebuyAmount = amount;
      if (kind === 'legacy') {
        const resolved = resolveLegacyTableRebuy(
          amount,
          availableReserve,
          maxTransfer,
          minBuyin,
          table.state.minBet * 100,
          (profile.chipLoanBalance ?? 0) > 0,
        );
        rebuyKind = resolved.kind;
        rebuyAmount = resolved.amount;
      }

      let creditAmount: number;
      let walletBalance = profile.chipBalance;
      if (rebuyKind === 'free') {
        creditAmount = 1000;
        if (creditAmount > maxBuyin) throw new Error('This free rebuy exceeds the table stack limit.');
        const grant = await storage.claimFreeTableRebuy(identityId, `${modeId}:${tableId}`, eventId);
        if (!grant.granted) throw new Error('The free rebuy for this hand has already been used.');
        markTableRebuyEventClaimed(bustEvent);
        walletBalance = grant.chipBalance;
      } else if (rebuyKind === 'borrow') {
        if (rebuyAmount !== undefined && rebuyAmount !== 1000) throw new Error('Borrowing always adds exactly 1,000 chips.');
        creditAmount = 1000;
        if (creditAmount > maxBuyin) throw new Error('This borrowed rebuy exceeds the table stack limit.');
        const grant = await storage.grantTableChipLoan(
          identityId,
          `${modeId}:${tableId}`,
          eventId,
        );
        if (!grant.success || grant.newBalance === undefined) {
          const messages: Record<string, string> = {
            existing_loan: 'Repay your current chip loan before borrowing again.',
            not_broke: 'Borrowing is only available when your wallet has 500 chips or less.',
            player_not_found: 'Your chip balance could not be loaded.',
          };
          throw new Error(messages[grant.error ?? ''] ?? 'The chip loan could not be granted.');
        }
        markTableRebuyEventClaimed(bustEvent);
        walletBalance = grant.newBalance;
      } else {
        creditAmount = rebuyAmount == null
          ? Math.min(Math.max(minBuyin, table.state.minBet * 100), maxTransfer)
          : rebuyAmount;
        if (!Number.isSafeInteger(creditAmount) || creditAmount < minBuyin) {
          throw new Error(`Choose at least ${minBuyin.toLocaleString()} available chips to rebuy.`);
        }
        if (creditAmount > maxTransfer) throw new Error('That rebuy exceeds your available wallet reserve or table stack limit.');
      }

      if (table.handId !== handId) throw new Error('The hand changed before your rebuy completed.');
      const startChips = table.chipsAtHandStart.get(seat) ?? player.chips;
      const newChips = player.chips + creditAmount;
      table.chipsAtHandStart.set(seat, startChips + creditAmount);
      table.seatBankroll.set(seat, Math.max(0, walletBalance - (startChips + creditAmount)));
      markTableRebuyEventFunded(bustEvent);
      table.state = addMsg({
        ...table.state,
        players: table.state.players.map(p => p.id === seat ? {
          ...p, chips: newChips, status: table.state.phase === 'WAITING' ? 'active' : p.status, hasActed: false,
        } : p),
      }, `${player.name} rebuys ${creditAmount.toLocaleString()} chips`);
      const result = { chips: newChips, walletBalance };
      broadcastState(table);
      return result;
    } finally {
      table.actionLock = false;
      scheduleNextBot(table);
      armTurnTimer(table);
    }
  });
}

export function handleGenericAction(tableId: string, playerOrSessionId: string, action: string, payload: unknown): string | void {
  // Find which mode table this player belongs to.
  // `playerOrSessionId` is either:
  //   - A session UUID (used for join/leave via sessionToSeat map), OR
  //   - A seat ID (p1-p5) sent by the client in mode:action messages.
  // Both cases are handled below so the lookup succeeds either way.
  let table: GenericTable | undefined;
  for (const modeId of Object.keys(MODE_REGISTRY)) {
    const key = tableKey(modeId, tableId);
    const t = tables.get(key);
    if (!t) continue;
    if (t.sessionToSeat.has(playerOrSessionId) || t.connections.has(playerOrSessionId)) {
      table = t;
      break;
    }
  }

  if (!table) {
    console.warn('[CGP][server] handleGenericAction: NO TABLE FOUND', { tableId, action });
    return;
  }
  // Detroit 2026-10-16: touch activity for idle sweeper.
  table.lastActivityAt = Date.now();
  const targetSeat = table.sessionToSeat.get(playerOrSessionId) || playerOrSessionId;
  if (table.pendingFundingSeats.has(targetSeat)) return 'Wallet funding is still in progress.';
  if (table.leavingSeats.has(targetSeat)) return;
  if (table.actionLock) {
    console.warn('[CGP][server] handleGenericAction: actionLock held — DROPPING', { tableId, action });
    return;
  }

  table.actionLock = true;

  try {
    const s = table.state;
    // Resolve seat: if playerOrSessionId is a UUID, map via sessionToSeat;
    // if it's already a seatId (p1-p5), fall back to it directly.
    const playerId = table.sessionToSeat.get(playerOrSessionId) || playerOrSessionId;
    console.log('[CGP][server] handleGenericAction enter', {
      mode: table.modeId, tableId, action, hasSessionMapping: table.sessionToSeat.has(playerOrSessionId), phase: s.phase,
    });

    // ── start: WAITING → ANTE ────────────────────────────────────────────────
    if (action === 'start' && s.phase === 'WAITING') {
      if (table.pendingFundingSeats.size > 0) {
        table.actionLock = false;
        return;
      }
      healStrandedSeats(table, playerId);
      if (!hasFundedHuman(table.state.players, table.fundedSeats)) {
        table.actionLock = false;
        return 'Rebuy before starting a new hand.';
      }
      // Cancel any pending Flushed Up bot-fill / auto-start timer
      if (table.botFillTimer) { clearTimeout(table.botFillTimer); table.botFillTimer = undefined; }
      // Close join window — fill any still-open seats with bots before the hand starts.
      // Club tables keep reserved seats open; all starts still require a funded human
      // and at least one additional active participant.
      convertReservedToBots(table);
      const freshPlayers = table.state.players;
      if (!canStartNextHand(freshPlayers, table.fundedSeats)) {
        table.actionLock = false;
        return 'At least two active players are required to start.';
      }
      table.handId += 1;
      const dealerIdx   = getDealerIndex(freshPlayers);
      const firstActIdx = getNextActivePlayerIndex(freshPlayers, dealerIdx);
      table.state = addMsg({ ...table.state, phase: 'ANTE', activePlayerId: freshPlayers[firstActIdx].id }, 'Ante up!');
      console.log('[CGP][server] start ACCEPTED', { mode: table.modeId, tableId, nextPhase: 'ANTE', activePlayerId: freshPlayers[firstActIdx].id, handId: table.handId });
      table.actionLock = false;
      broadcastState(table);
      scheduleNextBot(table);
      return;
    }

    // Log rejected start so we can see why
    if (action === 'start') {
      console.warn('[CGP][server] start REJECTED', { mode: table.modeId, tableId, currentPhase: s.phase, reason: 'phase!=WAITING' });
    }

    // ── restart: SHOWDOWN → ANTE ─────────────────────────────────────────────
    if (action === 'restart' && s.phase === 'SHOWDOWN') {
      if (!hasFundedHuman(s.players, table.fundedSeats)) {
        table.actionLock = false;
        return 'Rebuy before starting a new hand.';
      }
      // Guard: if restart fires within the 650ms resolve window, resolveShowdown
      // hasn't run yet — resolve synchronously so resetToAnte sees the correct
      // winner/pot state and never shows a false rollover message.
      const resolved = s.messages.some(m => m.isResolution);
      if (!resolved && table.resolvedPot === undefined) {
        table.resolvedPot = s.pot;
        const result = table.mode.resolveShowdown(s.players, s.pot, '__server__', s.communityCards);
        table.state = {
          ...table.state,
          players: result.players,
          winStreaks: confirmedWinStreaks(s, result.players),
          pot: result.pot,
        };
      }
      for (const t of Array.from(table.botTimers.values())) clearTimeout(t);
      table.botTimers.clear();
      table.actionLock = false;
      advanceAfterSettlement(table);
      return;
    }

    // Rebuys must arrive through the authenticated, confirmed rebuy request path.
    if (action === 'rebuy') {
      table.actionLock = false;
      return 'Use the confirmed table rebuy request.';
    }

    // ── chat ─────────────────────────────────────────────────────────────────
    if (action === 'chat') {
      const rawText = typeof payload === 'string' ? payload.trim().slice(0, 150) : '';
      if (!rawText) { table.actionLock = false; return; }
      const sender = s.players.find(p => p.id === playerId);
      if (!sender) { table.actionLock = false; return; }
      const { filtered: text, hadProfanity } = filterChatMessage(rawText);
      if (hadProfanity) console.log(`[CHAT_FILTER] player=${playerId} table=${table.tableId} hadProfanity=true`);
      const msg: ChatMessage = { id: makeId(), senderId: playerId, senderName: sender.name, text, time: Date.now() };
      table.state = { ...s, chatMessages: [...s.chatMessages.slice(-49), msg] };
      table.actionLock = false;
      broadcastChatFiltered(table, playerId).catch(() => {});
      return;
    }

    // ── reaction ─────────────────────────────────────────────────────────────
    if (action === 'reaction') {
      const emoji = typeof payload === 'string' ? payload : '';
      if (!emoji) { table.actionLock = false; return; }
      const sender = s.players.find(p => p.id === playerId);
      if (!sender) { table.actionLock = false; return; }
      const now = Date.now();
      const event: ReactionEvent = { id: makeId(), playerId, playerName: sender.name, emoji, time: now };
      const liveReactions = [...(s.liveReactions ?? []).filter(r => now - r.time < 6000).slice(-14), event];
      table.state = { ...s, liveReactions };
      table.actionLock = false;
      broadcastState(table);
      return;
    }

    // ── declare (simultaneous: any active not-yet-declared player may declare) ──
    // DECLARE is logically simultaneous. Placing this BEFORE the activePlayerId
    // turn guard prevents silent drops when two humans click at the same time or
    // their messages arrive out of network order.
    if (action === 'declare' && s.phase === 'DECLARE') {
      const meIdx = s.players.findIndex(p => p.id === playerId);
      if (meIdx === -1) { table.actionLock = false; return; }
      const me = s.players[meIdx];
      if (me.hasActed || me.status !== 'active') { table.actionLock = false; return; }
      const dec = typeof payload === 'string'
        ? payload
        : (typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).declaration as string : null) ?? null;
      let newPlayers = [...s.players];
      let declMsg = '';
      if (dec === 'FOLD') {
        newPlayers[meIdx] = { ...me, status: 'folded', declaration: null, hasActed: true };
        declMsg = `${me.name} declared FOLD`;
      } else {
        newPlayers[meIdx] = { ...me, declaration: dec as Declaration, hasActed: true };
        declMsg = `${me.name} declared ${dec}`;
      }
      engineLog('ACTION', `${table.modeId}:${table.tableId}`, { player: playerId, action: 'declare', accepted: true, declaration: String(dec) });
      table.state = addMsg({ ...s, players: newPlayers }, declMsg);
      table.actionLock = false;
      afterHumanAction(table, false);
      return;
    }

    // ── validate it's the player's turn ──────────────────────────────────────
    if (s.activePlayerId !== playerId) {
      engineLog('ACTION', `${table.modeId}:${table.tableId}`, { player: playerId, action, accepted: false, reason: 'not-turn' });
      table.actionLock = false;
      return;
    }

    const playerIdx = s.players.findIndex(player => player.id === playerId);
    if (playerIdx < 0 || s.players[playerIdx].status !== 'active') {
      table.actionLock = false;
      return;
    }
    const player = s.players[playerIdx];
    if (s.phase.startsWith('BET') &&
        ['fold', 'check', 'call', 'raise'].includes(action) && player.chips <= 0) {
      // All-ins retain showdown eligibility but must never take a betting turn.
      table.state = {
        ...s,
        players: s.players.map(p => p.id === playerId ? { ...p, hasActed: true } : p),
      };
      table.actionLock = false;
      afterHumanAction(table);
      return;
    }
    let newPlayers = [...s.players];
    let newPot = s.pot;
    let newCurrentBet = s.currentBet;
    let newRaisesThisRound = s.raisesThisRound ?? 0;
    let msg = '';
    let wasRaise = false;

    // ── ante ─────────────────────────────────────────────────────────────────
    if (action === 'ante' && s.phase === 'ANTE') {
      const player = newPlayers[playerIdx];
      const ante = takeAnte(player.chips, 25);
      newPlayers[playerIdx] = {
        ...player,
        chips: ante.chips,
        hasActed: true,
        totalBet: (player.totalBet || 0) + ante.contribution,
      };
      newPot += ante.contribution;
      msg = `${player.name} pays $${ante.contribution} Ante`;
    }

    // ── fold ─────────────────────────────────────────────────────────────────
    else if (action === 'fold') {
      const player = newPlayers[playerIdx];
      newPlayers[playerIdx] = { ...player, status: 'folded', hasActed: true };
      msg = `${player.name} folds`;
    }

    // ── check ─────────────────────────────────────────────────────────────────
    else if (action === 'check') {
      const player = newPlayers[playerIdx];
      newPlayers[playerIdx] = { ...player, hasActed: true };
      msg = `${player.name} checks`;
    }

    // ── call ─────────────────────────────────────────────────────────────────
    else if (action === 'call') {
      const player = newPlayers[playerIdx];
      const callAmount = Math.max(0, Math.min(newCurrentBet - player.bet, player.chips));
      newPlayers[playerIdx] = { ...player, chips: player.chips - callAmount, bet: player.bet + callAmount, hasActed: true };
      newPot += callAmount;
      msg = callAmount === 0 ? `${player.name} checks` : `${player.name} calls $${callAmount}`;
    }

    // ── raise/bet ─────────────────────────────────────────────────────────────
    else if (action === 'raise' || action === 'bet') {
      const player = newPlayers[playerIdx];
      const amount = typeof payload === 'number' ? payload : s.minBet;
      // Validate amount
      if (!Number.isFinite(amount) || amount <= 0) {
        table.actionLock = false; return;
      }
      // Server-side raise cap
      const activeCount = s.players.filter(p => p.status === 'active').length;
      const raiseCap = activeCount <= 2 ? 4 : 3;
      if (newRaisesThisRound >= raiseCap) {
        table.actionLock = false; return;
      }
      const raiseTotal = Math.min(amount, player.chips + player.bet);
      const isAllIn = raiseTotal === player.chips + player.bet;
      // Must be a real raise above currentBet (unless all-in)
      if (raiseTotal <= newCurrentBet && !isAllIn) {
        table.actionLock = false; return;
      }
      if (!meetsMinimumBet(newCurrentBet, raiseTotal, isAllIn, s.minBet)) {
        table.actionLock = false; return;
      }
      const chipCost = raiseTotal - player.bet;
      if (chipCost <= 0) {
        table.actionLock = false; return;
      }
      newPlayers[playerIdx] = { ...player, chips: player.chips - chipCost, bet: raiseTotal, hasActed: true };
      newPot += chipCost;
      newCurrentBet = raiseTotal;
      wasRaise = true;
      newRaisesThisRound = (newRaisesThisRound ?? 0) + 1;
      msg = `${player.name} raises to $${raiseTotal}`;
      // Re-open action for other players
      newPlayers = newPlayers.map(p =>
        p.id !== playerId && p.status === 'active' ? { ...p, hasActed: false } : p
      );
    }

    // ── draw ─────────────────────────────────────────────────────────────────
    else if (action === 'draw') {
      const drawCap = table.engine.drawCap(s.phase);
      if (drawCap === null) { table.actionLock = false; return 'Draw is not available in this phase.'; }
      const player = newPlayers[playerIdx];
      const drawn = applyGenericDraw(player.cards, s.deck, s.discardPile || [], payload, drawCap);
      if (!drawn.ok) { table.actionLock = false; return; }
      // Draw-animation transaction stamp (Detroit 2026-10-21, Flushed Up
      // Phase 3 — the Badugi architecture): every accepted draw, stand-pat
      // included, bumps the per-hand monotonic drawSeq and records the
      // count, so clients animate each draw exactly once and reconnects
      // never replay flights. The legacy engine has stamped these since
      // the Badugi P1 fixes; generic modes never did, which left the
      // Flushed Up / Box Chevy flight drivers keyed on a field that was
      // always undefined.
      newPlayers[playerIdx] = {
        ...player,
        cards: drawn.cards,
        hasActed: true,
        lastDrawCount: drawn.count,
        drawSeq: (player.drawSeq ?? 0) + 1,
      };
      const newState = {
        ...s,
        players: newPlayers,
        deck: drawn.deck,
        discardPile: drawn.discardPile,
        pot: newPot,
        currentBet: newCurrentBet,
      };
      table.state = addMsg(newState, drawn.count > 0 ? `${player.name} draws ${drawn.count}` : `${player.name} stands pat`);
      table.actionLock = false;
      afterHumanAction(table, false);
      return;
    }

    else {
      // Unknown action
      table.actionLock = false;
      return;
    }

    let newState: GameState = {
      ...s,
      players: newPlayers.map((p, i) => {
        if (i !== playerIdx) return p;
        const old = s.players[playerIdx];
        const chipLoss = Math.max(0, old.chips - p.chips);
        return { ...p, totalBet: (old.totalBet || 0) + chipLoss };
      }),
      pot: newPot,
      currentBet: newCurrentBet,
      raisesThisRound: newRaisesThisRound,
    };
    if (msg) newState = addMsg(newState, msg);

    table.state = newState;
    table.actionLock = false;
    // Part 4: sole-survivor early exit after any fold — resolveByFold handles award + broadcast
    if (resolveByFold(table)) return;
    afterHumanAction(table, wasRaise);
  } catch (err) {
    console.error('[genericEngine:ERROR] handleGenericAction failed');
    table.actionLock = false;
  }
}

export function getGenericTablePhase(modeId: string, tableId: string): string | null {
  return tables.get(tableKey(modeId, tableId))?.state.phase ?? null;
}

/** Resolve a gift recipient from a live generic-mode human seat map. */
export function resolveGenericGiftRecipient(
  modeId: string,
  tableId: string,
  senderIdentityId: string,
  recipientSeatId: string,
): string | null {
  const table = tables.get(tableKey(modeId, tableId));
  if (!table || table.connections.size === 0) return null;
  return resolveGiftSeats(
    table.seatToIdentityId,
    table.humanSeats,
    new Set(table.connections.keys()),
    senderIdentityId,
    recipientSeatId,
  )?.recipientId ?? null;
}

export function updateGenericTableSettings(
  tableId: string,
  modeId: string,
  settings: { maxPlayers?: number; botsEnabled?: boolean }
): void {
  const table = tables.get(tableKey(modeId, tableId));
  if (!table) return;
  if (settings.maxPlayers  !== undefined) table.maxPlayers  = settings.maxPlayers;
  if (settings.botsEnabled !== undefined) table.botsEnabled = settings.botsEnabled;
}

export function getActiveGenericTables(): { tableId: string; modeId: string; humanCount: number; playerCount: number; phase: string }[] {
  const result: { tableId: string; modeId: string; humanCount: number; playerCount: number; phase: string }[] = [];
  for (const [, table] of Array.from(tables.entries())) {
    if (table.connections.size > 0 && !table.isPrivate) {
      result.push({
        tableId: table.tableId, modeId: table.modeId, humanCount: table.humanSeats.size,
        // Occupied seats (humans + bots) from live state — see legacy engine note.
        playerCount: table.state.players.filter(p => p.presence === 'human' || p.presence === 'bot').length,
        phase: table.state.phase,
      });
    }
  }
  return result;
}

export function getConnectedGenericPlayers(): Array<{ playerId: string; tableId: string; modeId: string }> {
  const result: Array<{ playerId: string; tableId: string; modeId: string }> = [];
  for (const [, table] of tables) {
    for (const seat of table.connections.keys()) {
      const playerId = table.seatToIdentityId.get(seat);
      if (playerId) result.push({ playerId, tableId: table.tableId, modeId: table.modeId });
    }
  }
  return result;
}

export function getPlayerGenericTablePhases(playerId: string): Array<{ tableId: string; modeId: string; phase: string }> {
  const result: Array<{ tableId: string; modeId: string; phase: string }> = [];
  for (const table of tables.values()) {
    if ([...table.seatToIdentityId.values()].includes(playerId)) {
      result.push({ tableId: table.tableId, modeId: table.modeId, phase: table.state.phase });
    }
  }
  return result;
}

export function getConnectedGenericIdentityIds(tableId: string, modeId: string): string[] {
  const table = tables.get(tableKey(modeId, tableId));
  if (!table) return [];
  return [...table.connections.keys()].map(seat => table.seatToIdentityId.get(seat)).filter((id): id is string => !!id);
}

// ─── Ticket-7 Public Exports ──────────────────────────────────────────────────

/** Returns the big-blind (= minBet) for the given generic table. */
export function getGenericTableMinBet(tableId: string, modeId: string): number | null {
  const t = tables.get(tableKey(modeId, tableId));
  return t ? t.state.minBet : null;
}

/**
 * Extends the turn timer for the active player by extraMs milliseconds.
 * Enforces: player must be active, it must be an interactive phase,
 * timer must be running, and only 1 extension per turn per player.
 */
export function extendGenericTurnTimer(
  tableId: string,
  modeId: string,
  identityId: string,
  extraMs: number,
): { success: boolean; newDeadline?: number; reason?: string } {
  const t = tables.get(tableKey(modeId, tableId));
  if (!t) return { success: false, reason: 'table_not_found' };
  const s = t.state;
  if (!INTERACTIVE_PHASES.has(s.phase)) return { success: false, reason: 'not_interactive_phase' };
  if (!s.turnDeadline || s.turnDeadline <= Date.now()) return { success: false, reason: 'timer_not_active' };

  // Find seat by identityId
  let foundSeat: string | null = null;
  for (const [seat, id] of t.seatToIdentityId.entries()) {
    if (id === identityId) { foundSeat = seat; break; }
  }
  if (!foundSeat) return { success: false, reason: 'player_not_at_table' };
  if (s.activePlayerId !== foundSeat) return { success: false, reason: 'not_your_turn' };

  // Rate limit: 1 time bank extension per turn
  const turnKey = `${t.handId}:${s.phase}:${foundSeat}`;
  if (t.seatTimeBankLastTurnKey.get(foundSeat) === turnKey) {
    return { success: false, reason: 'already_used_this_turn' };
  }
  t.seatTimeBankLastTurnKey.set(foundSeat, turnKey);

  // Extend deadline and re-arm timer
  const newDeadline = s.turnDeadline + extraMs;
  t.state = { ...s, turnDeadline: newDeadline };

  if (t.turnTimer) { clearTimeout(t.turnTimer); t.turnTimer = null; }
  t.turnTimerGen = (t.turnTimerGen ?? 0) + 1;
  const genAtArm   = t.turnTimerGen;
  const handAtArm  = t.handId;
  const phaseAtArm = s.phase;
  const seatAtArm  = foundSeat;
  const remaining  = newDeadline - Date.now();
  const fire = () => {
    if (t.turnTimerGen !== genAtArm) return;
    if (t.handId !== handAtArm) return;
    if (t.state.phase !== phaseAtArm) return;
    if (t.state.activePlayerId !== seatAtArm) return;
    const cur = t.state.players.find(p => p.id === seatAtArm);
    if (!cur || cur.status !== 'active' || cur.hasActed) return;
    if (t.actionLock) { t.turnTimer = setTimeout(fire, 100); return; }
    autoActOnTimeout(t, seatAtArm);
  };
  t.turnTimer = setTimeout(fire, Math.max(0, remaining));
  broadcastState(t);
  return { success: true, newDeadline };
}

/** Returns subscription time-bank uses consumed this session for a player. */
export function getGenericTimeBankSessionUsed(tableId: string, modeId: string, identityId: string): number {
  const t = tables.get(tableKey(modeId, tableId));
  if (!t) return 0;
  for (const [seat, id] of t.seatToIdentityId.entries()) {
    if (id === identityId) return t.seatTimeBankSessionUsed.get(seat) ?? 0;
  }
  return 0;
}

/** Increments subscription time-bank use counter for a player (called after successful use). */
export function incrementGenericTimeBankSessionUsed(tableId: string, modeId: string, identityId: string): void {
  const t = tables.get(tableKey(modeId, tableId));
  if (!t) return;
  for (const [seat, id] of t.seatToIdentityId.entries()) {
    if (id === identityId) {
      t.seatTimeBankSessionUsed.set(seat, (t.seatTimeBankSessionUsed.get(seat) ?? 0) + 1);
      return;
    }
  }
}

// ─── Startup restore ──────────────────────────────────────────────────────────
// Called once at server startup. Restores retained generic-runtime tables
// (Flushed Up and Box Chevy) from disk so active players reconnecting
// after a server restart find their table intact with chips preserved.

export async function initGenericEngine(): Promise<void> {
  const restored = await loadPersistedGenericTables();
  const keys: string[] = [];
  for (const { modeId, tableId, state, handId } of restored) {
    const key = registerRestoredGenericTable(modeId, tableId, state, handId);
    if (key) keys.push(key);
  }
  if (restored.length > 0) {
    console.log(`[modes] Restored ${restored.length} generic table(s) from disk.`);
  }
  // Fix 7: owners come back BEFORE the WS server opens.
  await adoptRestoredGenericOwners(keys);
}

/** Build one restored table's runtime shell; returns its key, or null if skipped (exported for restore tests). */
export function registerRestoredGenericTable(
  modeId: string,
  tableId: string,
  state: RestoredGenericTable['state'],
  handId: number,
): string | null {
  const engine = MODE_REGISTRY[modeId];
  const mode = engine?.mode;
  if (!mode) return null; // skip unknown modes (e.g. leftover from a removed mode)
  const key = tableKey(modeId, tableId);
  if (tables.has(key)) return null; // already in-memory (shouldn't happen at startup)
  tables.set(key, {
    tableId,
    modeId,
    mode,
    engine,
    state,
    handId,
    actionLock: false,
    leavePromises: new Map(),
    leavingSeats: new Set(),
    botTimers: new Map(),
    connections: new Map(),
    humanSeats: new Set(),
    sessionToSeat: new Map(),
    seatToIdentityId: new Map(),
    lastChipSyncHand: new Map(),
    spectators: new Map(),
    disconnectTimers: new Map(),
    publicCardIndicesPerPlayer: {},
    joinWindowEndsAt: 0, // join window closed for restored tables
    isPrivate: false,
    // Restored tables seat 5 in every generic mode (Detroit 2026-10-21).
    maxPlayers: 5,
    botsEnabled: true,
    crewId: undefined,
    stakeTier: getStakeTierId(undefined),
    lastActivityAt: Date.now(),
    chipsAtHandStart: new Map(),
    rebuyBustEvents: new Map(),
    sessionStats: new Map(),
    seatBankroll: new Map(),
    seatLeaveIds: new Map(),
    pendingFundingSeats: new Set(),
    fundedSeats: new Set(),
    fundingPromises: new Map(),
    seatTimeBankSessionUsed: new Map(),
    seatTimeBankLastTurnKey: new Map(),
  });
  engineLog('TABLE_CREATE', key, { source: 'restore', mode: modeId, phase: state.phase, handId });
  return key;
}

/** Fix 7: rebuild restored generic seats' owners (see adoptRestoredBadugiOwners). */
export async function adoptRestoredGenericOwners(keys: readonly string[]): Promise<void> {
  const restoredTables = keys.map(k => tables.get(k)).filter((t): t is GenericTable => !!t);
  if (restoredTables.length === 0) return;
  let occupants: ActiveTableOccupant[];
  try {
    occupants = await storage.getActiveTableOccupants(restoredTables.map(t => t.tableId));
  } catch (error) {
    console.error('[modes] Restore: could not load seat owners — restored seats stay unowned', error);
    return;
  }
  for (const table of restoredTables) {
    const key = tableKey(table.modeId, table.tableId);
    const mine = occupantsForTable(occupants, table.tableId, table.modeId);
    const { adopt, stale } = planRestoredSeatAdoption(table.state.players, mine);
    for (const a of adopt) {
      if (a.clamped) {
        table.state = {
          ...table.state,
          players: table.state.players.map(p => (p.id === a.seat ? { ...p, chips: a.stack } : p)),
        };
      }
      table.seatToIdentityId.set(a.seat, a.identityId);
      table.fundedSeats.add(a.seat);
      table.seatBankroll.set(a.seat, a.bankroll);
      table.chipsAtHandStart.set(a.seat, a.stack);
      table.lastChipSyncHand.set(a.seat, table.handId);
      table.seatLeaveIds.set(a.seat, randomUUID());
      table.sessionStats.set(a.seat, {
        startChips: a.stack,
        handsPlayed: 0,
        biggestPotWon: 0,
        winStreak: table.state.winStreaks?.[a.seat] ?? 0,
        lossStreak: 0,
        sessionHighProfit: 0,
        sessionLowProfit: 0,
        recentDeltas: [],
      });
      armGenericReconnectExpiry(key, a.seat, null);
      console.log(`[modes] Restore: ${key}:${a.seat} owned${a.clamped ? ' (stack clamped to wallet)' : ''}`);
    }
    for (const o of stale) storage.clearPlayerActiveTable(o.playerId, table.tableId).catch(() => {});
  }
}

// Detroit 2026-10-16: idle table sweeper — prevents unbounded memory growth.
// Tables with no connections and no activity for 30 minutes are removed.
const IDLE_TABLE_TTL_MS = 30 * 60 * 1000;

/**
 * Fix 7: a table is dropped only after every owned seat on it has settled
 * through the leave contract. If any settlement fails, the table is kept and
 * the next pass retries (the seat's own retry timer may also settle it first).
 * Returns the keys actually swept (exported for tests).
 */
export async function sweepIdleGenericTables(now: number = Date.now()): Promise<string[]> {
  const swept: string[] = [];
  for (const [key, table] of Array.from(tables.entries())) {
    if (table.connections.size > 0 || table.spectators.size > 0) continue;
    if (now - table.lastActivityAt <= IDLE_TABLE_TTL_MS) continue;

    const owned = Array.from(table.seatToIdentityId.keys());
    if (owned.length > 0) {
      for (const seat of owned) {
        const pending = table.disconnectTimers.get(seat);
        if (pending) { clearTimeout(pending); table.disconnectTimers.delete(seat); }
      }
      await Promise.all(owned.map(seat => settleExpiredGenericSeat(table, seat, null)));
      if (table.seatToIdentityId.size > 0) {
        console.warn(`[modes] Idle table ${key} kept: ${table.seatToIdentityId.size} seat(s) not yet settled`);
        continue;
      }
    }

    // Re-check after the awaits: someone may have joined while seats settled.
    if (tables.get(key) !== table || table.connections.size > 0 || table.spectators.size > 0) continue;
    for (const t of table.botTimers.values()) clearTimeout(t);
    for (const t of table.disconnectTimers.values()) clearTimeout(t);
    if (table.settlementRetryTimer) clearTimeout(table.settlementRetryTimer);
    tables.delete(key);
    swept.push(key);
    console.log(`[modes] Swept idle table ${key} (idle ${Math.round((now - table.lastActivityAt) / 60000)}m)`);
  }
  return swept;
}

// Detroit 2026-10-16: idle table sweeper — prevents unbounded memory growth.
// One pass at a time: a pass that is still settling seats is never overlapped.
let idleSweepRunning = false;
setInterval(() => {
  if (idleSweepRunning) return;
  idleSweepRunning = true;
  void sweepIdleGenericTables()
    .catch(error => console.error('[modes] Idle sweep failed', error))
    .finally(() => { idleSweepRunning = false; });
}, 5 * 60 * 1000); // Run every 5 minutes
