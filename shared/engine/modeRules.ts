// ─── Mode rules for the generic engine (wave 5) ──────────────────────────────
// The game-behaviour half of server/flushedUpEngine.ts and
// server/boxChevyEngine.ts, moved verbatim so the server engine and
// client-local practice run the same rules. The server keeps its table
// plumbing (bot-fill scheduling) by extending these objects.

import { FlushedUpMode } from '../modes/flushedUp';
import { BoxChevyMode, hasMadeHand } from '../modes/boxchevy';
import type { GameMode, GamePhase, GameState, Player } from '../gameTypes';

export interface ModeRules {
  mode: GameMode;
  drawCap(phase: string): number | null;
  onPhaseEnter?(state: GameState, addMessage: (state: GameState, text: string) => GameState): GameState;
  canWinUncontested?(player: Player, state: GameState): boolean;
  resolveUncontested?(state: GameState, winner: Player, netPot: number): GameState;
}

/** randomUUID from Web Crypto: available in browsers and Node 19+. */
function messageId(): string {
  return globalThis.crypto.randomUUID();
}

export const FlushedUpRules: ModeRules = {
  mode: FlushedUpMode,
  drawCap: phase => ({ DRAW_1: 3, DRAW_2: 2, DRAW_3: 1 } as Record<string, number>)[phase] ?? null,
  // Sole survivor always wins — no flush requirement (Detroit 2026-10-13)
  canWinUncontested: () => true,
  resolveUncontested(state, winner, netPot) {
      const result = FlushedUpMode.resolveShowdown(state.players, netPot, '__server__', state.communityCards);
      const rolloverMessage = `No qualifying hands — $${netPot} rolls over!`;
      return {
        ...state,
        players: result.players,
        // Flushed Up's showdown resolver builds pot tiers from totalBet; keep
        // this fold-only rollover at the post-rake amount used by showdown.
        pot: netPot,
        phase: 'SHOWDOWN' as GamePhase,
        activePlayerId: winner.id,
        currentBet: 0,
        messages: [
          ...state.messages,
          ...result.messages.map(text => ({
            id: messageId(),
            text: text.startsWith('No qualifying hands') ? rolloverMessage : text,
            time: Date.now(),
            isResolution: true,
          })),
        ].slice(-10),
      };
  },
};

/** Box Chevy owns its draw sequence and made-hand declaration eligibility. */
export const BoxChevyRules: ModeRules = {
  mode: BoxChevyMode,
  drawCap(phase) {
    return ({ DRAW_1: 3, DRAW_2: 2, DRAW_3: 1 } as Record<string, number>)[phase] ?? null;
  },
  onPhaseEnter(state, addMessage) {
    if (state.phase !== 'DECLARE') return state;
    const messages: string[] = [];
    const players = state.players.map(player => {
      if (player.status !== 'active' || hasMadeHand(player.cards, state.communityCards ?? [])) return player;
      messages.push(`${player.name} has no made hand — auto-folded`);
      // Stamp the reason exactly like the Badugi engine does
      // (foldReason 'declare-auto-invalid' + autoFoldedAtDeclare) so
      // clients can render an honest plate/panel ("NO MADE HAND")
      // instead of a generic fold. Metadata only — the fold itself,
      // its timing, and the made-hand rule are unchanged.
      return { ...player, status: 'folded' as const, declaration: null, hasActed: true, autoFoldedAtDeclare: true, foldReason: 'declare-auto-invalid' };
    });
    if (!messages.length) return state;
    let next = { ...state, players };
    for (const message of messages) next = addMessage(next, message);
    const unacted = players.find(player => player.status === 'active' && !player.hasActed);
    return unacted ? { ...next, activePlayerId: unacted.id } : next;
  },
  // Detroit 2026-10-21 (ruling 2): a lone survivor collects ONLY with a
  // made hand. Without one the pot rolls over — the Badugi house rule.
  canWinUncontested(player, state) {
    return hasMadeHand(player.cards, state.communityCards ?? []);
  },
  resolveUncontested(state, winner, netPot) {
    // The survivor never declared (the hand ended on folds), so the
    // mode's own resolver finds no declarers and returns the post-rake
    // pot untouched as a rollover.
    const result = BoxChevyMode.resolveShowdown(state.players, netPot, '__server__', state.communityCards);
    return {
      ...state,
      players: result.players,
      pot: result.pot,
      phase: 'SHOWDOWN' as GamePhase,
      activePlayerId: winner.id,
      currentBet: 0,
      messages: [
        ...state.messages,
        ...result.messages.map(text => ({
          id: messageId(),
          text,
          time: Date.now(),
          isResolution: true,
        })),
      ].slice(-10),
    };
  },
};
