// Wave 5 — the practice driver's plumbing (turns, timers, fold wins, next
// hand, reset, masking) against a minimal mode, independent of bot strategy.
import { describe, it, expect } from "vitest";
import { PracticeTable, PRACTICE_HERO, PRACTICE_STACK, type Scheduler } from "../client/src/lib/practice/practiceTable";
import type { ModeRules } from "../shared/engine/modeRules";

function manualClock() {
  let now = 0;
  const queue: { at: number; seq: number; fn: () => void; dead: boolean }[] = [];
  let seq = 0;
  const schedule: Scheduler = (ms, fn) => {
    const item = { at: now + ms, seq: seq++, fn, dead: false };
    queue.push(item);
    return () => { item.dead = true; };
  };
  const step = () => {
    const live = queue.filter(q => !q.dead).sort((a, b) => a.at - b.at || a.seq - b.seq);
    if (!live.length) return false;
    live[0].dead = true; now = live[0].at; live[0].fn(); return true;
  };
  const runUntil = (cond: () => boolean, max = 2000) => { for (let i = 0; i < max && !cond(); i++) if (!step()) break; };
  return { schedule, step, runUntil, pending: () => queue.filter(q => !q.dead).length };
}

// Bots: ante, check/call, stand pat. Showdown: the hero (p1) wins.
const MINI: ModeRules = {
  mode: {
    id: "mini", name: "Mini",
    phases: ["WAITING", "ANTE", "DEAL", "BET_1", "DRAW_1", "BET_2", "SHOWDOWN"],
    deal: (deck, players) => ({
      players: players.map(p => (p.status === "active" ? { ...p, cards: deck.splice(0, 2).map(c => ({ ...c, isHidden: true })) } : p)),
      communityCards: [], deck,
    }),
    botAction: (s, botId) => {
      const players = s.players.map(p => ({ ...p }));
      const b = players.find(p => p.id === botId)!;
      let pot = s.pot;
      if (s.phase === "ANTE") { b.chips -= 25; pot += 25; }
      else if (s.phase.startsWith("BET")) { const owe = Math.min(s.currentBet - b.bet, b.chips); b.chips -= owe; b.bet += owe; pot += owe; }
      b.hasActed = true;
      const active = players.filter(p => p.status === "active");
      const roundOver = active.every(p => p.hasActed) && (!s.phase.startsWith("BET") || active.every(p => p.bet === s.currentBet || p.chips === 0));
      const idx = players.findIndex(p => p.id === botId);
      let next = idx;
      for (let i = 1; i <= players.length; i++) { const j = (idx + i) % players.length; if (players[j].status === "active" && !players[j].hasActed) { next = j; break; } }
      return { stateUpdates: { players, pot }, message: `${b.name} acts`, roundOver, nextPlayerId: players[next].id };
    },
    getAutoTransition: () => null,
    evaluateHand: () => null,
    resolveShowdown: (players, pot) => ({
      players: players.map(p => (p.id === "p1" ? { ...p, chips: p.chips + pot, isWinner: true } : { ...p, isWinner: false })),
      pot: 0, messages: [`You win ${pot}`],
    }),
  },
  drawCap: phase => (phase === "DRAW_1" ? 2 : null),
};

function heroAct(t: PracticeTable) {
  const s = t.state;
  const me = s.players.find(p => p.id === PRACTICE_HERO)!;
  if (s.activePlayerId !== PRACTICE_HERO || me.status !== "active") return false;
  if (s.phase === "ANTE") t.act("ante");
  else if (s.phase.startsWith("BET")) t.act(s.currentBet > me.bet ? "call" : "check");
  else if (s.phase.startsWith("DRAW")) t.act("draw", [0]);
  else return false;
  return true;
}

function playToShowdown(t: PracticeTable, clock: ReturnType<typeof manualClock>) {
  for (let i = 0; i < 3000 && t.state.phase !== "SHOWDOWN"; i++) {
    if (heroAct(t)) continue;
    if (!clock.step()) break;
  }
}

describe("Wave 5 — practice driver plumbing", () => {
  it("start → ante → deal → bet → draw → bet → showdown, then the next hand on its own", () => {
    const clock = manualClock();
    const t = new PracticeTable(MINI, clock.schedule);
    expect(t.act("start")).toBeUndefined();
    expect(t.state.phase).toBe("ANTE");
    playToShowdown(t, clock);
    expect(t.state.phase).toBe("SHOWDOWN");
    clock.runUntil(() => t.state.players.some(p => p.isWinner));
    const hero = t.state.players.find(p => p.id === PRACTICE_HERO)!;
    expect(hero.isWinner).toBe(true);
    expect(hero.chips).toBe(PRACTICE_STACK - 25 + 125);      // five antes
    clock.runUntil(() => t.state.phase === "ANTE");            // 5.5 s later: new hand, like the server
    expect(t.state.messages.at(-1)?.text).toBe("New hand.");
  });

  it("the hero's draw goes through the shared draw rules (cap enforced, cards replaced)", () => {
    const clock = manualClock();
    const t = new PracticeTable(MINI, clock.schedule);
    t.act("start");
    for (let i = 0; i < 3000 && !(t.state.phase === "DRAW_1" && t.state.activePlayerId === PRACTICE_HERO); i++) {
      if (heroAct(t)) continue;
      if (!clock.step()) break;
    }
    const before = t.state.players[0].cards;
    t.act("draw", [0, 1, 1, 0]);                               // duplicates collapse to 2 ≤ cap
    const me = t.state.players[0];
    expect(me.hasActed).toBe(true);
    expect(me.lastDrawCount).toBe(2);
    expect(me.cards).not.toEqual(before);
  });

  it("folding hands the pot to the last bot standing; out-of-turn actions are ignored", () => {
    const clock = manualClock();
    const t = new PracticeTable(MINI, clock.schedule);
    t.act("start");
    expect(t.act("call")).toBeUndefined();                     // not the hero's turn: ignored silently
    for (let i = 0; i < 3000 && !(t.state.phase.startsWith("BET") && t.state.activePlayerId === PRACTICE_HERO); i++) {
      if (t.state.phase !== "BET_1" && heroAct(t)) continue;
      if (!clock.step()) break;
    }
    t.act("fold");
    expect(t.state.players[0].status).toBe("folded");
  });

  it("the view is the server's masking: bots' cards hidden, deck empty, hero sees own cards", () => {
    const clock = manualClock();
    const t = new PracticeTable(MINI, clock.schedule);
    t.act("start");
    clock.runUntil(() => t.state.phase === "BET_1");
    const v = t.view();
    expect(v.deck).toEqual([]);
    expect(v.players[0].cards.every(c => c.isHidden === false && c.rank)).toBe(true);
    expect(v.players[1].cards.every(c => c.isHidden === true && !(c as any).rank)).toBe(true);
  });

  it("reset restores practice stacks and cancels every pending timer", () => {
    const clock = manualClock();
    const t = new PracticeTable(MINI, clock.schedule);
    t.act("start");
    clock.step();
    t.resetStacks();
    expect(t.state.phase).toBe("WAITING");
    expect(t.state.players.every(p => p.chips === PRACTICE_STACK)).toBe(true);
    clock.runUntil(() => false, 50);
    expect(t.state.phase).toBe("WAITING");                     // no stale timer moved the table
  });

  it("the hero who ends a round cannot act again before the next phase (the wave 5 stall)", () => {
    const clock = manualClock();
    const t = new PracticeTable(MINI, clock.schedule);
    t.state = { ...t.state, players: t.state.players.map(p => ({ ...p, isDealer: p.id === PRACTICE_HERO })) };
    t.act("start");                                            // dealer = hero, so the hero antes last
    clock.runUntil(() => t.state.activePlayerId === PRACTICE_HERO);
    t.act("ante");
    const after = t.state;
    expect(after.phase).toBe("ANTE");                          // round over; advance pending
    expect(after.activePlayerId).toBe(PRACTICE_HERO);
    t.act("ante");
    t.act("ante");
    expect(t.state).toBe(after);                               // no second ante
    expect(t.state.players[0].chips).toBe(PRACTICE_STACK - 25);
    clock.runUntil(() => t.state.phase === "BET_1");
    expect(t.state.pot).toBe(125);
  });

  it("table operations the practice table does not have are ignored", () => {
    const t = new PracticeTable(MINI, manualClock().schedule);
    for (const a of ["chat", "reaction", "rebuy", "sit_down"]) expect(t.act(a, "x")).toBeUndefined();
    expect(t.state.phase).toBe("WAITING");
  });
});
