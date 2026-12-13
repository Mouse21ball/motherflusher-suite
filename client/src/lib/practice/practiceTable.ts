// ─── Client-local practice table (wave 5) ────────────────────────────────────
// Drives Flushed Up and Box Chevy practice with the SAME rules the live server
// runs: shared/engine/genericRules (phase entry, deal, player actions, bot
// moves, fold wins, showdown, next hand, per-viewer masking) and
// shared/engine/modeRules (draw caps, declare auto-fold, uncontested wins).
// This class is only the table plumbing — the sequencing and delays of
// server/genericEngine.ts — without sockets, turn timers, rake, persistence,
// settlement or any network call (D-01: practice credits nothing).
//
// One human seat (p1) against four bots. Pure TypeScript with an injected
// scheduler, so tests can run whole hands deterministically.

import type { GameState, Player } from '@shared/gameTypes';
import {
  anteUpState, applyBotMove, applyPlayerAction, canEnterNextPhase, closeHandNoActiveState, dealHandState,
  enterNextPhase, foldOutcome, foldWinState, isPhaseRoundOver, maskStateForPlayer, nextActorState,
  nextHandPlayers, nextHandState, showdownState,
} from '@shared/engine/genericRules';
import type { ModeRules } from '@shared/engine/modeRules';
import { applyGenericDraw } from '@shared/engine/genericDraw';
import { actionableBettingPlayerId } from '@shared/engine/bettingTurns';
import { createDeck } from '@shared/engine/core';
import { getModeBotThinkDelay, botTier } from '@shared/engine/botUtils';
import { canStartNextHand } from '@shared/tableStartEligibility';

export const PRACTICE_HERO = 'p1';
export const PRACTICE_STACK = 10_000;
const BOT_NAMES = ['Slick', 'Vega', 'Rosie', 'Duke'];

export type Scheduler = (delayMs: number, run: () => void) => () => void;

export const browserScheduler: Scheduler = (delayMs, run) => {
  const t = setTimeout(run, delayMs);
  return () => clearTimeout(t);
};

function seat(id: string, name: string, presence: 'human' | 'bot', isDealer: boolean): Player {
  return {
    id, name, presence, chips: PRACTICE_STACK, bet: 0, totalBet: 0, cards: [],
    status: 'active', isDealer, declaration: null, hasActed: false, connected: true,
  } as Player;
}

export function initialPracticeState(modeId: string): GameState {
  return {
    tableId: `practice-${modeId}`,
    phase: 'WAITING',
    pot: 0,
    currentBet: 0,
    minBet: 50,
    raisesThisRound: 0,
    activePlayerId: null,
    players: [
      seat('p1', 'You', 'human', false),
      ...BOT_NAMES.map((n, i) => seat(`p${i + 2}`, n, 'bot', i === 2)),   // p4 deals first, like the server
    ],
    communityCards: [],
    messages: [],
    chatMessages: [],
    deck: [],
    discardPile: [],
    turnDeadline: null,
  };
}

export class PracticeTable {
  state: GameState;
  private handId = 0;
  private resolvedPot: number | undefined;
  private publicCardIndicesPerPlayer: Record<string, number[]> = {};
  private botTimer: (() => void) | null = null;
  private timers = new Set<() => void>();
  private disposed = false;
  private readonly funded = new Set([PRACTICE_HERO]);

  constructor(
    readonly rules: ModeRules,
    private readonly schedule: Scheduler = browserScheduler,
    private readonly onChange: (masked: GameState) => void = () => {},
  ) {
    this.state = initialPracticeState(rules.mode.id);
  }

  /** What the hero may see: the server's own per-viewer masking. */
  view(): GameState {
    return maskStateForPlayer(this.state, PRACTICE_HERO, this.publicCardIndicesPerPlayer);
  }

  dispose(): void {
    this.disposed = true;
    for (const cancel of this.timers) cancel();
    this.timers.clear();
  }

  /** Fresh practice stacks for everyone (the "reset" button; practice chips only). */
  resetStacks(): void {
    this.dispose();
    this.disposed = false;
    this.handId += 1;
    this.resolvedPot = undefined;
    this.publicCardIndicesPerPlayer = {};
    this.state = initialPracticeState(this.rules.mode.id);
    this.emit();
  }

  // ── Plumbing ──────────────────────────────────────────────────────────────
  private emit(): void { this.onChange(this.view()); }
  private set(s: GameState): void { this.state = s; }

  private later(ms: number, fence: 'hand' | 'hand+phase', run: () => void): () => void {
    const hand = this.handId;
    const phase = this.state.phase;
    let cancel: () => void = () => {};
    cancel = this.schedule(ms, () => {
      this.timers.delete(cancel);
      if (this.disposed || this.handId !== hand) return;
      if (fence === 'hand+phase' && this.state.phase !== phase) return;
      run();
    });
    this.timers.add(cancel);
    return cancel;
  }

  // ── The hero's action (server: handleGenericAction) ───────────────────────
  act(action: string, payload?: unknown): string | void {
    if (this.disposed) return;
    const s = this.state;
    if (action === 'start' && s.phase === 'WAITING') return this.start();
    if (action === 'restart' && s.phase === 'SHOWDOWN') return this.restart();
    if (['start', 'restart', 'rebuy', 'chat', 'reaction', 'sit_down'].includes(action)) return;

    const outcome = applyPlayerAction(s, this.rules, PRACTICE_HERO, action, payload, applyGenericDraw);
    if (outcome.kind === 'ignored') return outcome.error;
    this.set(outcome.state);
    if (outcome.foldCheckFirst && this.resolveByFold()) return;
    this.afterHumanAction(outcome.wasRaise);
  }

  private start(): string | void {
    if (!canStartNextHand(this.state.players, this.funded)) {
      return this.heroBusted() ? 'Out of practice chips — reset the table to keep practicing.' : 'At least two active players are required to start.';
    }
    this.handId += 1;
    this.set(anteUpState(this.state));
    this.emit();
    this.scheduleNextBot();
  }

  private restart(): void {
    if (this.resolvedPot === undefined && !this.state.messages.some(m => m.isResolution)) {
      // Restart inside the showdown's resolve window: resolve now (server parity).
      this.resolvedPot = this.state.pot;
      const r = this.rules.mode.resolveShowdown(this.state.players, this.state.pot, '__server__', this.state.communityCards);
      this.set({ ...this.state, players: r.players, pot: r.pot });
    }
    this.cancelBot();
    this.nextHand();
  }

  heroBusted(): boolean {
    const hero = this.state.players.find(p => p.id === PRACTICE_HERO);
    return !hero || hero.chips <= 0;
  }

  // ── Server: afterHumanAction ──────────────────────────────────────────────
  private afterHumanAction(wasRaise = false): void {
    this.emit();
    if (this.resolveByFold()) return;
    if (isPhaseRoundOver(this.state)) {
      if (this.state.phase.startsWith('BET') &&
          !this.state.players.some(p => p.status === 'active' && p.chips > 0)) {
        this.ensureBettingActor();
        return;
      }
      this.later(wasRaise ? 500 : 350, 'hand+phase', () => { this.advance(); this.emit(); this.scheduleNextBot(); });
    } else {
      this.set(nextActorState(this.state));
      this.emit();
      this.scheduleNextBot();
    }
  }

  // ── Server: advanceToNextPhase ────────────────────────────────────────────
  private advance(): void {
    if (!canEnterNextPhase(this.state, this.rules.mode)) return;
    if (this.resolveByFold()) return;
    const entry = enterNextPhase(this.state, this.rules.mode, this.rules);
    this.set(entry.state);
    if (entry.enteredRoundOver) {
      this.later(450, 'hand+phase', () => { this.advance(); this.emit(); this.scheduleNextBot(); });
    }
    if (entry.followUp === 'deal') {
      this.handId += 1;
      const dealt = dealHandState(this.state, this.rules.mode, createDeck());
      this.publicCardIndicesPerPlayer = dealt.publicCardIndicesPerPlayer;
      this.set(dealt.state);
      this.emit();
      this.later(250, 'hand', () => { this.advance(); this.emit(); this.scheduleNextBot(); });
      return;
    }
    if (entry.followUp === 'showdown') { this.resolveShowdown(); return; }
    if (entry.followUp === 'bet_all_in') {
      this.later(400, 'hand+phase', () => { this.advance(); this.emit(); this.scheduleNextBot(); });
    }
  }

  // ── Server: resolveShowdown (no rake in practice) ─────────────────────────
  private resolveShowdown(): void {
    this.later(650, 'hand', () => {
      if (this.state.phase !== 'SHOWDOWN' || this.resolvedPot !== undefined) return;
      this.resolvedPot = this.state.pot;
      this.set(showdownState(this.state, this.rules.mode, this.state.pot).state);
      this.emit();
      this.later(5500, 'hand+phase', () => this.nextHand());
    });
  }

  // ── Server: resolveByFold (no rake in practice) ───────────────────────────
  private resolveByFold(): boolean {
    const s = this.state;
    const outcome = foldOutcome(s);
    if (outcome.kind === 'none') return false;
    this.cancelBot();
    if (outcome.kind === 'lone_survivor') {
      this.resolvedPot = s.pot;
      const { winner } = outcome;
      if (this.rules.canWinUncontested && !this.rules.canWinUncontested(winner, s)) {
        this.set(this.rules.resolveUncontested!(s, winner, s.pot));
      } else {
        this.set(foldWinState(s, winner, s.pot).state);
      }
      this.emit();
      this.later(2500, 'hand+phase', () => this.nextHand());
      return true;
    }
    this.set(closeHandNoActiveState(s));
    this.emit();
    this.later(1500, 'hand+phase', () => this.nextHand());
    return true;
  }

  // ── Server: settleAndResetToAnte, minus settlement ────────────────────────
  private nextHand(): void {
    const next = nextHandPlayers(this.state, this.funded);
    const canStart = canStartNextHand(next.players, this.funded);
    this.handId += 1;
    this.resolvedPot = undefined;
    this.publicCardIndicesPerPlayer = {};
    this.set(nextHandState(this.state, next.players, canStart));
    this.emit();
    if (canStart) this.scheduleNextBot();
  }

  // ── Server: ensureBettingActor / scheduleNextBot / executeBotAction ───────
  private ensureBettingActor(): boolean {
    const s = this.state;
    if (!s.phase.startsWith('BET')) return false;
    const next = actionableBettingPlayerId(s.players, s.currentBet, s.activePlayerId);
    if (next) {
      if (next !== s.activePlayerId) this.set({ ...s, activePlayerId: next });
      return false;
    }
    this.advance();
    this.emit();
    this.scheduleNextBot();
    return true;
  }

  private cancelBot(): void {
    if (this.botTimer) { this.botTimer(); this.timers.delete(this.botTimer); }
    this.botTimer = null;
  }

  private scheduleNextBot(): void {
    if (this.disposed) return;
    if (this.ensureBettingActor()) return;
    const s = this.state;
    if (!s.activePlayerId) return;
    const active = s.players.find(p => p.id === s.activePlayerId);

    // A hero who is all-in in a finished BET round cannot act: move on.
    if (active && active.presence !== 'bot' && active.chips === 0 &&
        s.phase.startsWith('BET') && isPhaseRoundOver(s)) {
      this.later(400, 'hand+phase', () => { this.advance(); this.emit(); this.scheduleNextBot(); });
      return;
    }
    if (!active || active.presence !== 'bot' || active.status !== 'active') return;

    this.cancelBot();
    const botId = active.id;
    const decision = s.phase.startsWith('BET') ? 'medium' as const : 'easy' as const;
    const thinkMs = getModeBotThinkDelay(this.rules.mode.id, botTier(botId), decision);
    this.botTimer = this.later(thinkMs, 'hand+phase', () => { this.botTimer = null; this.executeBot(botId); });
  }

  private executeBot(botId: string): void {
    if (this.state.activePlayerId !== botId) return;
    const bot = this.state.players.find(p => p.id === botId);
    if (!bot || bot.status !== 'active' || bot.hasActed) return;

    const move = applyBotMove(this.state, this.rules.mode, botId);
    if (!move) return;
    this.set(move.state);
    this.emit();

    if (this.resolveByFold()) return;
    if (this.state.phase.startsWith('BET') &&
        !this.state.players.some(p => p.status === 'active' && p.chips > 0)) {
      this.ensureBettingActor();
      return;
    }
    if (move.roundOver) {
      this.later(move.wasRaise ? 500 : 350, 'hand+phase', () => { this.advance(); this.emit(); this.scheduleNextBot(); });
    } else if (move.nextPlayerId) {
      this.set({ ...this.state, activePlayerId: move.nextPlayerId });
      this.emit();
      this.scheduleNextBot();
    }
  }
}
