// Wave 4 — the pure generic-mode rules (shared/engine/genericRules.ts) that the
// server engine and client-local practice both drive.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  anteUpState, applyBotMove, applyPlayerAction, canEnterNextPhase, closeHandNoActiveState, dealHandState,
  enterNextPhase, foldOutcome, foldWinState, isPhaseRoundOver, nextActorState, showdownState,
  type RulesEngine,
} from "../shared/engine/genericRules";

const P = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id.toUpperCase(), chips: 1000, bet: 0, totalBet: 0, cards: [], status: "active",
  isDealer: false, declaration: null, hasActed: false, ...over,
}) as any;

const S = (over: Record<string, unknown> = {}) => ({
  phase: "BET_1", players: [P("p1", { isDealer: true }), P("p2"), P("p3")], pot: 75, currentBet: 0, minBet: 50,
  raisesThisRound: 0, activePlayerId: "p2", messages: [], deck: [], discardPile: [], communityCards: [], ...over,
}) as any;

const MODE = {
  phases: ["WAITING", "ANTE", "DEAL", "BET_1", "DRAW_1", "DECLARE", "BET_2", "SHOWDOWN"],
  deal: (deck: any[], players: any[]) => ({
    players: players.map((p: any) => ({ ...p, cards: deck.splice(0, 2).map((c: any, i: number) => ({ ...c, isHidden: i === 0 })) })),
    deck, communityCards: [{ rank: "K", suit: "hearts", isHidden: true }],
  }),
  botAction: (state: any, botId: string) => ({
    stateUpdates: {
      players: state.players.map((p: any) => p.id === botId ? { ...p, chips: p.chips - 100, bet: 100, hasActed: true } : p),
      currentBet: 100, pot: state.pot + 100,
    },
    message: `${botId} raises`, roundOver: false, nextPlayerId: "p3",
  }),
  resolveShowdown: (players: any[], pot: number, _me: string, community: any[]) => ({
    players: players.map((p: any) => (p.id === "p2" ? { ...p, chips: p.chips + pot, isWinner: true } : p)),
    pot: 0, messages: [`P2 wins ${pot} with ${community.length} community`],
  }),
} as any;

const ENGINE: RulesEngine = { drawCap: (phase: string) => (phase.startsWith("DRAW") ? 3 : null) };
const noDraw = () => ({ ok: false });

describe("Wave 4 — the server engine delegates to the shared rules", () => {
  it("genericEngine imports genericRules and keeps no private copy of the moved rules", () => {
    const src = readFileSync(resolve(__dirname, "../server/genericEngine.ts"), "utf8");
    expect(src).toContain("from '../shared/engine/genericRules'");
    for (const fn of ["isPhaseRoundOver", "addMsg", "makeId", "getNextActivePlayerIndex", "getDealerIndex"]) {
      expect(src).not.toMatch(new RegExp(`\\nfunction ${fn}\\(`));
    }
    for (const call of ["applyPlayerAction(", "applyBotMove(", "enterNextPhase(", "dealHandState(", "showdownState(", "foldOutcome(", "nextActorState("]) {
      expect(src).toContain(call);
    }
  });
});

describe("Wave 4 — hand start and phase entry", () => {
  it("ante: first actor is the seat after the dealer", () => {
    const s = anteUpState(S({ phase: "WAITING" }));
    expect(s.phase).toBe("ANTE");
    expect(s.activePlayerId).toBe("p2");
    expect(s.messages.at(-1).text).toBe("Ante up!");
  });

  it("entering a bet round clears bets, the current bet and the raise count", () => {
    const base = S({ phase: "DEAL", currentBet: 50, raisesThisRound: 2 });
    base.players[1] = P("p2", { bet: 50, hasActed: true });
    expect(canEnterNextPhase(base, MODE)).toBe(true);
    const e = enterNextPhase(base, MODE, ENGINE);
    expect(e.to).toBe("BET_1");
    expect(e.state.currentBet).toBe(0);
    expect(e.state.raisesThisRound).toBe(0);
    expect(e.state.players.every((p: any) => p.bet === 0 && !p.hasActed)).toBe(true);
    expect(e.followUp).toBe("await_action");
  });

  it("follow-ups: DEAL deals, SHOWDOWN resolves, an all-in bet round skips", () => {
    expect(enterNextPhase(S({ phase: "ANTE" }), MODE, ENGINE).followUp).toBe("deal");
    expect(enterNextPhase(S({ phase: "BET_2" }), MODE, ENGINE).followUp).toBe("showdown");
    const allIn = S({ phase: "DEAL", players: [P("p1", { isDealer: true, chips: 0 }), P("p2", { chips: 0 })] });
    expect(enterNextPhase(allIn, MODE, ENGINE).followUp).toBe("bet_all_in");
    expect(canEnterNextPhase(S({ phase: "SHOWDOWN" }), MODE)).toBe(false);
  });

  it("the mode may override the next phase; onPhaseEnter may end the round at once", () => {
    const mode = { ...MODE, getNextPhase: (ph: string) => (ph === "DRAW_1" ? "BET_2" : null) };
    expect(enterNextPhase(S({ phase: "DRAW_1" }), mode, ENGINE).to).toBe("BET_2");
    const engine: RulesEngine = { ...ENGINE, onPhaseEnter: (st: any) => ({ ...st, players: st.players.map((p: any) => ({ ...p, hasActed: true })) }) };
    expect(enterNextPhase(S({ phase: "BET_1" }), MODE, engine).enteredRoundOver).toBe(true);
  });
});

describe("Wave 4 — player actions", () => {
  it("out of turn is ignored and labelled not-turn", () => {
    expect(applyPlayerAction(S(), ENGINE, "p3", "check", null, noDraw)).toEqual({ kind: "ignored", reason: "not-turn" });
  });

  it("ante takes 25 into pot and totalBet", () => {
    const r = applyPlayerAction(S({ phase: "ANTE", pot: 0 }), ENGINE, "p2", "ante", null, noDraw);
    if (r.kind !== "applied") throw new Error("not applied");
    const me = r.state.players[1];
    expect([me.chips, me.totalBet, r.state.pot, me.hasActed]).toEqual([975, 25, 25, true]);
    expect(r.foldCheckFirst).toBe(true);
  });

  it("call is capped by chips; raise re-opens action and counts toward the cap", () => {
    const short = S({ currentBet: 300 });
    short.players[1] = P("p2", { chips: 120 });
    const c = applyPlayerAction(short, ENGINE, "p2", "call", null, noDraw);
    if (c.kind !== "applied") throw new Error("not applied");
    expect([c.state.players[1].chips, c.state.players[1].bet, c.state.pot]).toEqual([0, 120, 195]);

    const before = S();
    before.players[0] = P("p1", { isDealer: true, hasActed: true });
    const r = applyPlayerAction(before, ENGINE, "p2", "raise", 100, noDraw);
    if (r.kind !== "applied") throw new Error("not applied");
    expect(r.wasRaise).toBe(true);
    expect(r.state.currentBet).toBe(100);
    expect(r.state.raisesThisRound).toBe(1);
    expect(r.state.players[0].hasActed).toBe(false);
  });

  it("raise cap (3 with three or more active) and non-raises are refused", () => {
    expect(applyPlayerAction(S({ raisesThisRound: 3 }), ENGINE, "p2", "raise", 500, noDraw).kind).toBe("ignored");
    expect(applyPlayerAction(S({ currentBet: 200 }), ENGINE, "p2", "raise", 150, noDraw).kind).toBe("ignored");
    expect(applyPlayerAction(S(), ENGINE, "p2", "raise", Number.NaN, noDraw).kind).toBe("ignored");
  });

  it("an all-in seat never takes a betting turn: it is marked acted, nothing else", () => {
    const s = S();
    s.players[1] = P("p2", { chips: 0 });
    const r = applyPlayerAction(s, ENGINE, "p2", "raise", 500, noDraw);
    if (r.kind !== "applied") throw new Error("not applied");
    expect(r.state.players[1]).toMatchObject({ chips: 0, hasActed: true });
    expect(r.state.pot).toBe(75);
    expect(r.foldCheckFirst).toBe(false);
  });

  it("draw: refused outside draw phases; otherwise delegated and stamped", () => {
    expect(applyPlayerAction(S(), ENGINE, "p2", "draw", [0], noDraw)).toEqual({ kind: "ignored", error: "Draw is not available in this phase." });
    const s = S({ phase: "DRAW_1", deck: [{ rank: "2", suit: "clubs" }] });
    s.players[1] = P("p2", { cards: [{ rank: "K", suit: "spades" }], drawSeq: 4 });
    let capSeen = -1;
    const draw = (cards: any[], deck: any[], discard: any[], _payload: unknown, cap: number) => {
      capSeen = cap;
      return { ok: true, cards: [deck[0]], deck: deck.slice(1), discardPile: [...discard, cards[0]], count: 1 };
    };
    const r = applyPlayerAction(s, ENGINE, "p2", "draw", [0], draw);
    if (r.kind !== "applied") throw new Error("not applied");
    expect(capSeen).toBe(3);
    expect(r.state.players[1]).toMatchObject({ cards: [{ rank: "2", suit: "clubs" }], lastDrawCount: 1, drawSeq: 5, hasActed: true });
    expect(r.state.messages.at(-1).text).toBe("P2 draws 1");
  });

  it("declare is simultaneous; FOLD folds; the object payload form is accepted", () => {
    const s = S({ phase: "DECLARE", activePlayerId: "p1" });
    const fold = applyPlayerAction(s, ENGINE, "p3", "declare", "FOLD", noDraw);
    if (fold.kind !== "applied") throw new Error("not applied");
    expect(fold.state.players[2]).toMatchObject({ status: "folded", declaration: null, hasActed: true });
    const high = applyPlayerAction(s, ENGINE, "p2", "declare", { declaration: "HIGH" }, noDraw);
    if (high.kind !== "applied") throw new Error("not applied");
    expect(high.declaration).toBe("HIGH");
    expect(high.state.players[1].declaration).toBe("HIGH");
  });

  it("one action per round: a second ante, draw, check or raise from a player who already acted is ignored", () => {
    const anted = S({ phase: "ANTE", activePlayerId: "p2" });
    anted.players[1] = P("p2", { hasActed: true, chips: 975 });
    expect(applyPlayerAction(anted, ENGINE, "p2", "ante", null, noDraw)).toEqual({ kind: "ignored", reason: "already-acted" });
    const drew = S({ phase: "DRAW_1" });
    drew.players[1] = P("p2", { hasActed: true });
    const draw = () => { throw new Error("must not draw twice"); };
    expect(applyPlayerAction(drew, ENGINE, "p2", "draw", [0], draw as any).kind).toBe("ignored");
    const closed = S({ currentBet: 0 });
    closed.players[1] = P("p2", { hasActed: true });
    expect(applyPlayerAction(closed, ENGINE, "p2", "raise", 200, noDraw).kind).toBe("ignored");
    expect(applyPlayerAction(closed, ENGINE, "p2", "check", null, noDraw).kind).toBe("ignored");
  });

  it("…but a player who owes a bet after someone else's raise still acts", () => {
    const owed = S({ currentBet: 100 });
    owed.players[1] = P("p2", { hasActed: true, bet: 50 });
    const r = applyPlayerAction(owed, ENGINE, "p2", "call", null, noDraw);
    expect(r.kind).toBe("applied");
  });

  it("an all-in player who already acted cannot re-send a call or check (fix 2)", () => {
    const s0 = S({ currentBet: 300 });
    s0.players[1] = P("p2", { hasActed: true, chips: 0, bet: 120 });
    expect(applyPlayerAction(s0, ENGINE, "p2", "call", null, noDraw)).toEqual({ kind: "ignored", reason: "already-acted" });
    expect(applyPlayerAction(s0, ENGINE, "p2", "check", null, noDraw).kind).toBe("ignored");
  });

  it("start, restart, chat and unknown actions are not seat actions", () => {
    for (const a of ["start", "restart", "chat", "dance"]) expect(applyPlayerAction(S(), ENGINE, "p2", a, null, noDraw).kind).toBe("ignored");
  });
});

describe("Wave 4 — turn order, bots, fold wins, showdown", () => {
  it("DECLARE passes to the next seat that has not declared", () => {
    const s = S({ phase: "DECLARE", activePlayerId: "p1" });
    s.players[1] = P("p2", { hasActed: true });
    expect(nextActorState(s).activePlayerId).toBe("p3");
    expect(nextActorState(S({ activePlayerId: "p3" })).activePlayerId).toBe("p1");
  });

  it("a bot raise: totalBet tracks chips paid, others re-open", () => {
    const s = S();
    s.players[0] = P("p1", { isDealer: true, hasActed: true });
    const m = applyBotMove(s, MODE, "p2")!;
    expect(m.wasRaise).toBe(true);
    expect(m.state.players[1].totalBet).toBe(100);
    expect(m.state.players[0].hasActed).toBe(false);
    expect(m.nextPlayerId).toBe("p3");
  });

  it("fold outcomes: lone survivor, nobody, or play on; never in ANTE/DECLARE/SHOWDOWN", () => {
    const lone = S({ players: [P("p1", { status: "folded" }), P("p2"), P("p3", { status: "folded" })] });
    expect(foldOutcome(lone)).toMatchObject({ kind: "lone_survivor", winner: { id: "p2" } });
    expect(foldOutcome(S({ players: [P("p1", { status: "folded" })] }))).toEqual({ kind: "no_active" });
    expect(foldOutcome(S())).toEqual({ kind: "none" });
    expect(foldOutcome({ ...lone, phase: "DECLARE" })).toEqual({ kind: "none" });
    const won = foldWinState(lone, lone.players[1], 70);
    expect(won.state).toMatchObject({ phase: "SHOWDOWN", pot: 0, currentBet: 0, activePlayerId: "p2" });
    expect(won.state.players[1]).toMatchObject({ chips: 1070, isWinner: true });
    expect(closeHandNoActiveState(S({ pot: 75 }))).toMatchObject({ phase: "SHOWDOWN", pot: 75, currentBet: 0 });
  });

  it("showdown uses the pot it is given and the community cards", () => {
    const r = showdownState(S({ phase: "SHOWDOWN", communityCards: [{}, {}] }), MODE, 60);
    expect(r.state.players[1].chips).toBe(1060);
    expect(r.state.messages.at(-1).text).toBe("P2 wins 60 with 2 community");
  });

  it("deal: real card values stored; public indices recorded; community hidden flags kept", () => {
    const deck = Array.from({ length: 10 }, (_, i) => ({ rank: String(i), suit: "clubs", isHidden: true }));
    const d = dealHandState(S({ phase: "DEAL" }), MODE, deck as any);
    expect(d.state.players[0].cards.every((c: any) => c.isHidden === false)).toBe(true);
    expect(d.publicCardIndicesPerPlayer.p1).toEqual([1]);
    expect(d.state.communityCards[0].isHidden).toBe(true);
    expect(d.state.deck.length).toBe(4);
  });

  it("round-over rules", () => {
    expect(isPhaseRoundOver(S({ phase: "BET_1", currentBet: 0, players: [P("p1", { hasActed: true }), P("p2", { hasActed: true })] }))).toBe(true);
    expect(isPhaseRoundOver(S({ phase: "DRAW_1", players: [P("p1", { hasActed: true }), P("p2")] }))).toBe(false);
    expect(isPhaseRoundOver(S({ phase: "WAITING" }))).toBe(false);
  });
});

describe("Wave 5 fix 2 — draw and declare turns go to the next seat that has not acted", () => {
  const five = (acted: string[], folded: string[] = []) =>
    ["p1", "p2", "p3", "p4", "p5"].map(id => P(id, { hasActed: acted.includes(id), status: folded.includes(id) ? "folded" : "active" }));

  it("nextActorState skips seats that already drew (the Box Chevy stall)", () => {
    // Your stall: p2 folded, p3 drew and handed the turn to p1 out of seat order.
    // After p1 draws, the next seat that has not drawn is p4 — never p3 again.
    const s0 = S({ phase: "DRAW_2", activePlayerId: "p1", players: five(["p1", "p3"], ["p2"]) });
    expect(nextActorState(s0).activePlayerId).toBe("p4");
    const s1 = S({ phase: "DRAW_2", activePlayerId: "p1", players: five(["p1", "p3", "p4"], ["p2"]) });
    expect(nextActorState(s1).activePlayerId).toBe("p5");
  });

  it("betting turns are unchanged: the next active seat with chips", () => {
    const s0 = S({ phase: "BET_1", activePlayerId: "p1", players: five(["p1", "p2"]) });
    expect(nextActorState(s0).activePlayerId).toBe("p2");
  });

  it("applyBotMove hands a draw turn on in seat order, whatever the mode picked", () => {
    const arrayOrder = {
      ...MODE,
      botAction: (state: any, botId: string) => {
        const players = state.players.map((p: any) => p.id === botId ? { ...p, hasActed: true } : p);
        return { stateUpdates: { players }, roundOver: false,
          nextPlayerId: players.find((p: any) => p.status === "active" && !p.hasActed)?.id };   // array order: p1
      },
    };
    const s0 = S({ phase: "DRAW_1", activePlayerId: "p3", players: five([], ["p2"]) });
    expect(applyBotMove(s0, arrayOrder as any, "p3")!.nextPlayerId).toBe("p4");
    const bet = S({ phase: "BET_1", activePlayerId: "p3", players: five([]) });
    expect(applyBotMove(bet, arrayOrder as any, "p3")!.nextPlayerId).toBe("p1");               // BET: mode's choice stands
  });
});

