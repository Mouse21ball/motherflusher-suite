// ─── Generic mode rules: the pure half of server/genericEngine.ts ────────────
// Wave 4. Every state transition Flushed Up and Box Chevy tables make — phase
// entry, the deal, a player's action, a bot's move, who acts next, fold wins
// and showdown state — lives here as a pure function of GameState. The
// server engine keeps everything that is not rules: locks, turn timers,
// broadcasts, rake, persistence and settlement. Client-local practice drives
// the same functions with local timers, so practice can never drift from the
// live game.
//
// Moved verbatim from server/genericEngine.ts (base 57d12b64); behaviour is
// pinned by the existing engine suites plus tests/w4GenericRules.test.ts.
// No Node, browser, storage or socket imports allowed here.

import type { CardType, Declaration, GameMode, GamePhase, GameState, Player } from '../gameTypes';
import { takeAnte } from './botUtils';
import { meetsMinimumBet } from '../stakeTiers';

/** The slice of a server ModeEngine the rules need (structural, so the
 *  server's FlushedUpEngine / BoxChevyEngine satisfy it unchanged). */
export interface RulesEngine {
  drawCap: (phase: any) => number | null;
  onPhaseEnter?: (state: GameState, addMsg: any) => GameState | undefined | void;
  canWinUncontested?: (winner: Player, state: GameState) => boolean;
  resolveUncontested?: (state: GameState, winner: Player, winnerPot: number) => GameState;
}

/** server/utils/genericDraw.ts applyGenericDraw, injected (server-side today). */
export type GenericDrawFn = (
  cards: CardType[], deck: CardType[], discardPile: CardType[], payload: unknown, drawCap: number,
) => any;

// ── Messages ──────────────────────────────────────────────────────────────────

export function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function addMsg(state: GameState, text: string, isResolution = false): GameState {
  return {
    ...state,
    messages: [...state.messages, { id: makeId(), text, time: Date.now(), isResolution }].slice(-10),
  };
}

// ── Seats ─────────────────────────────────────────────────────────────────────
// The server's versions. shared/engine/core.ts has older copies without the
// all-in fallback; these are the authoritative ones.

export function getDealerIndex(players: Player[]): number {
  const idx = players.findIndex(p => p.isDealer);
  return idx === -1 ? 0 : idx;
}

export function getNextActivePlayerIndex(players: Player[], currentIndex: number, skipAllIn = true): number {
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

// ── Round state ───────────────────────────────────────────────────────────────

export function isPhaseRoundOver(state: GameState): boolean {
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

// ── Start of a hand (WAITING → ANTE) ──────────────────────────────────────────

export function anteUpState(state: GameState): GameState {
  const players = state.players;
  const dealerIdx = getDealerIndex(players);
  const firstActIdx = getNextActivePlayerIndex(players, dealerIdx);
  return addMsg({ ...state, phase: 'ANTE', activePlayerId: players[firstActIdx].id }, 'Ante up!');
}

// ── Phase entry ───────────────────────────────────────────────────────────────

/** False when the table is not in one of the mode's phases, or is at SHOWDOWN. */
export function canEnterNextPhase(state: GameState, mode: GameMode): boolean {
  const idx = mode.phases.indexOf(state.phase);
  return idx !== -1 && state.phase !== 'SHOWDOWN';
}

/** What the driver must do once the new phase is set. */
export type PhaseFollowUp = 'deal' | 'showdown' | 'bet_all_in' | 'await_action';

export interface PhaseEntry {
  from: GamePhase;
  to: GamePhase;
  state: GameState;
  /** onPhaseEnter changed the state and that already ends the round → advance again after a pause. */
  enteredRoundOver: boolean;
  followUp: PhaseFollowUp;
}

/** The next phase's state. Caller has checked canEnterNextPhase and the fold guard. */
export function enterNextPhase(state: GameState, mode: GameMode, engine: RulesEngine): PhaseEntry {
  const phases = mode.phases;
  const idx = phases.indexOf(state.phase);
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
  const firstActIdx = getNextActivePlayerIndex(state.players, dealerIdx, skipAllIn);

  const nextPlayers: Player[] = state.players.map(p => ({
    ...p,
    hasActed: false,
    bet: (isBetRound || isDrawRound) ? 0 : p.bet,
  }));

  let next = addMsg({
    ...state,
    phase: nextPhase,
    currentBet: isBetRound ? 0 : state.currentBet,
    raisesThisRound: isBetRound ? 0 : (state.raisesThisRound ?? 0),
    activePlayerId: nextPlayers[firstActIdx].id,
    players: nextPlayers,
  }, nextPhase.replace(/_/g, ' '));

  let enteredRoundOver = false;
  const entered = engine.onPhaseEnter?.(next, addMsg) ?? next;
  if (entered !== next) {
    next = entered;
    enteredRoundOver = isPhaseRoundOver(entered);
  }

  let followUp: PhaseFollowUp = 'await_action';
  if (nextPhase === 'DEAL') followUp = 'deal';
  else if (nextPhase === 'SHOWDOWN') followUp = 'showdown';
  else if (isBetRound && isPhaseRoundOver(next)) followUp = 'bet_all_in';

  return { from: state.phase, to: nextPhase, state: next, enteredRoundOver, followUp };
}

// ── The deal ──────────────────────────────────────────────────────────────────

export function dealHandState(state: GameState, mode: GameMode, deck: CardType[]): {
  state: GameState;
  publicCardIndicesPerPlayer: Record<string, number[]>;
} {
  // Deal with '__server__' as myId: mode marks opponent private cards isHidden:true,
  // and any explicitly public cards as isHidden:false.
  const dealt = mode.deal(deck, state.players, '__server__');

  // Capture which card indices are public (face-up for ALL players) based on
  // what the mode's deal() reported as isHidden:false with myId='__server__'.
  const publicCardIndicesPerPlayer: Record<string, number[]> = {};
  for (const p of dealt.players) {
    const pub: number[] = [];
    p.cards.forEach((c, i) => { if (!c.isHidden) pub.push(i); });
    publicCardIndicesPerPlayer[p.id] = pub;
  }

  return {
    publicCardIndicesPerPlayer,
    state: {
      ...state,
      players: dealt.players.map(p => ({
        ...p,
        // Real card values (isHidden:false); masking happens per viewer.
        cards: p.cards.map(c => ({ ...c, isHidden: false })),
      })),
      // Community cards: PRESERVE the mode's isHidden flags.
      // REVEAL_* phases later flip individual cards to isHidden:false.
      communityCards: dealt.communityCards || [],
      deck: dealt.deck.map(c => ({ ...c, isHidden: false })),
      discardPile: [],
    },
  };
}

// ── A seated player's action ──────────────────────────────────────────────────

export type PlayerActionResult =
  | { kind: 'ignored'; error?: string; reason?: 'not-turn' }
  | {
      kind: 'applied';
      state: GameState;
      wasRaise: boolean;
      /** Bet-type actions check for a win-by-fold before the post-action plumbing. */
      foldCheckFirst: boolean;
      declaration?: string;
    };

/** ante / fold / check / call / raise / bet / draw on the player's turn, and the
 *  simultaneous DECLARE. start, restart, chat, reaction and rebuy are table
 *  operations the server handles before calling this. */
export function applyPlayerAction(
  s: GameState,
  engine: RulesEngine,
  playerId: string,
  action: string,
  payload: unknown,
  applyDraw: GenericDrawFn,
): PlayerActionResult {
  // ── declare (simultaneous: any active not-yet-declared player may declare) ──
  if (action === 'declare' && s.phase === 'DECLARE') {
    const meIdx = s.players.findIndex(p => p.id === playerId);
    if (meIdx === -1) return { kind: 'ignored' };
    const me = s.players[meIdx];
    if (me.hasActed || me.status !== 'active') return { kind: 'ignored' };
    const dec = typeof payload === 'string'
      ? payload
      : (typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).declaration as string : null) ?? null;
    const newPlayers = [...s.players];
    let declMsg = '';
    if (dec === 'FOLD') {
      newPlayers[meIdx] = { ...me, status: 'folded', declaration: null, hasActed: true };
      declMsg = `${me.name} declared FOLD`;
    } else {
      newPlayers[meIdx] = { ...me, declaration: dec as Declaration, hasActed: true };
      declMsg = `${me.name} declared ${dec}`;
    }
    return { kind: 'applied', state: addMsg({ ...s, players: newPlayers }, declMsg), wasRaise: false, foldCheckFirst: false, declaration: String(dec) };
  }

  // ── validate it's the player's turn ──────────────────────────────────────
  if (s.activePlayerId !== playerId) return { kind: 'ignored', reason: 'not-turn' };

  const playerIdx = s.players.findIndex(player => player.id === playerId);
  if (playerIdx < 0 || s.players[playerIdx].status !== 'active') return { kind: 'ignored' };
  const player = s.players[playerIdx];
  if (s.phase.startsWith('BET') &&
      ['fold', 'check', 'call', 'raise'].includes(action) && player.chips <= 0) {
    // All-ins retain showdown eligibility but must never take a betting turn.
    return {
      kind: 'applied',
      state: { ...s, players: s.players.map(p => p.id === playerId ? { ...p, hasActed: true } : p) },
      wasRaise: false,
      foldCheckFirst: false,
    };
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
    if (!Number.isFinite(amount) || amount <= 0) return { kind: 'ignored' };
    // Server-side raise cap
    const activeCount = s.players.filter(p => p.status === 'active').length;
    const raiseCap = activeCount <= 2 ? 4 : 3;
    if (newRaisesThisRound >= raiseCap) return { kind: 'ignored' };
    const raiseTotal = Math.min(amount, player.chips + player.bet);
    const isAllIn = raiseTotal === player.chips + player.bet;
    // Must be a real raise above currentBet (unless all-in)
    if (raiseTotal <= newCurrentBet && !isAllIn) return { kind: 'ignored' };
    if (!meetsMinimumBet(newCurrentBet, raiseTotal, isAllIn, s.minBet)) return { kind: 'ignored' };
    const chipCost = raiseTotal - player.bet;
    if (chipCost <= 0) return { kind: 'ignored' };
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
    const drawCap = engine.drawCap(s.phase);
    if (drawCap === null) return { kind: 'ignored', error: 'Draw is not available in this phase.' };
    const player = newPlayers[playerIdx];
    const drawn = applyDraw(player.cards, s.deck, s.discardPile || [], payload, drawCap);
    if (!drawn.ok) return { kind: 'ignored' };
    // Draw-animation transaction stamp: every accepted draw, stand-pat
    // included, bumps the per-hand monotonic drawSeq and records the count,
    // so clients animate each draw exactly once and reconnects never replay.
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
    return {
      kind: 'applied',
      state: addMsg(newState, drawn.count > 0 ? `${player.name} draws ${drawn.count}` : `${player.name} stands pat`),
      wasRaise: false,
      foldCheckFirst: false,
    };
  }

  else {
    // Unknown action
    return { kind: 'ignored' };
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
  return { kind: 'applied', state: newState, wasRaise, foldCheckFirst: true };
}

// ── After a player acted and the round is not over: who acts next ─────────────

export function nextActorState(s: GameState): GameState {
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
  return { ...s, activePlayerId: s.players[nextIdx].id };
}

// ── A bot's move ──────────────────────────────────────────────────────────────

export interface BotMoveResult {
  state: GameState;
  message?: string;
  wasRaise: boolean;
  roundOver: boolean;
  nextPlayerId?: string | null;
}

/** The mode's bot decision applied to the state, with the engine's chip
 *  accounting (totalBet), raise re-opening and draw stamp. null = no move. */
export function applyBotMove(state: GameState, mode: GameMode, botId: string): BotMoveResult | null {
  const oldCurrentBet = state.currentBet;
  const result = mode.botAction(state, botId);
  if (!result) return null;

  const { stateUpdates, message, roundOver, nextPlayerId } = result;
  let newState: GameState = { ...state, ...stateUpdates };

  if (stateUpdates.players) {
    newState.players = newState.players.map(p => {
      const old = state.players.find(op => op.id === p.id);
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

  // Draw-animation transaction stamp for bot draws (same contract as
  // the human draw branch): count = slots whose card identity changed.
  if (state.phase.startsWith('DRAW')) {
    const oldBot = state.players.find(p => p.id === botId);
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

  return { state: newState, message, wasRaise, roundOver: Boolean(roundOver), nextPlayerId };
}

// ── Win by fold / empty table ─────────────────────────────────────────────────

export type FoldOutcome =
  | { kind: 'none' }
  | { kind: 'lone_survivor'; winner: Player }
  | { kind: 'no_active' };

/** Mid-hand only: has the hand ended because at most one active player remains? */
export function foldOutcome(s: GameState): FoldOutcome {
  // Only fire mid-hand. WAITING/SHOWDOWN/ANTE/DEAL handle themselves.
  if (s.phase === 'WAITING' || s.phase === 'SHOWDOWN' || s.phase === 'ANTE' || s.phase === 'DEAL' || s.phase === 'DECLARE') {
    return { kind: 'none' };
  }
  const nonFolded = s.players.filter(p => p.status === 'active');
  if (nonFolded.length === 1) return { kind: 'lone_survivor', winner: nonFolded[0] };
  if (nonFolded.length === 0) return { kind: 'no_active' };
  return { kind: 'none' };
}

/** The lone survivor takes winnerPot (the server passes the post-rake pot). */
export function foldWinState(s: GameState, winner: Player, winnerPot: number): { state: GameState; players: Player[] } {
  const newPlayers = s.players.map(p =>
    p.id === winner.id
      ? { ...p, chips: p.chips + winnerPot, isWinner: true, hasActed: true }
      : { ...p, isWinner: false }
  );
  const winMsg = `${winner.name} wins $${winnerPot} (all opponents folded)`;
  return {
    players: newPlayers,
    state: {
      ...s,
      players: newPlayers,
      pot: 0,
      phase: 'SHOWDOWN' as GamePhase,
      activePlayerId: winner.id,
      currentBet: 0,
      messages: [
        ...s.messages,
        { id: makeId(), text: winMsg, time: Date.now(), isResolution: true },
      ].slice(-10),
    },
  };
}

/** Nobody active: close the hand; the pot stays for the next hand (rollover). */
export function closeHandNoActiveState(s: GameState): GameState {
  return addMsg({
    ...s,
    phase: 'SHOWDOWN' as GamePhase,
    currentBet: 0,
  }, 'Hand closed — no eligible players');
}

// ── Showdown ──────────────────────────────────────────────────────────────────

/** The mode's showdown applied to the state (the server adds win streaks and
 *  stamps the summary with its hand id). */
export function showdownState(s: GameState, mode: GameMode, winnerPot: number): {
  state: GameState;
  result: ReturnType<GameMode['resolveShowdown']>;
} {
  const result = mode.resolveShowdown(s.players, winnerPot, '__server__', s.communityCards);
  return {
    result,
    state: {
      ...s,
      players: result.players,
      pot: result.pot,
      messages: [
        ...s.messages,
        ...result.messages.map(text => ({ id: makeId(), text, time: Date.now(), isResolution: true })),
      ].slice(-10),
    },
  };
}
