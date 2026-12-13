// Wave 5 — Flushed Up and Box Chevy practice run on the server's own rules.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PracticeTable, PRACTICE_HERO, PRACTICE_STACK, type Scheduler } from "../client/src/lib/practice/practiceTable";
import { FlushedUpRules, BoxChevyRules, type ModeRules } from "../shared/engine/modeRules";
import type { GameState } from "../shared/gameTypes";

const ROOT = resolve(__dirname, "..");

/** Deterministic timers: run(…) fires everything due, in time order. */
function manualClock() {
  let now = 0;
  const queue: { at: number; seq: number; fn: () => void; dead: boolean }[] = [];
  let seq = 0;
  const schedule: Scheduler = (ms, fn) => {
    const item = { at: now + ms, seq: seq++, fn, dead: false };
    queue.push(item);
    return () => { item.dead = true; };
  };
  const step = (): boolean => {
    const live = queue.filter(q => !q.dead);
    if (!live.length) return false;
    live.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const next = live[0];
    next.dead = true;
    now = next.at;
    next.fn();
    return true;
  };
  return { schedule, step };
}

/** A legal hero: antes, checks or calls, stands pat, declares HIGH — and, like
 *  a person, does nothing once it has acted and owes nothing this round, or
 *  while all-in. */
function heroMove(s: GameState): [string, unknown?] | null {
  const me = s.players.find(p => p.id === PRACTICE_HERO)!;
  if (me.status !== "active") return null;
  if (s.phase === "DECLARE") return me.hasActed ? null : ["declare", "HIGH"];
  if (s.activePlayerId !== PRACTICE_HERO) return null;
  if (s.phase.startsWith("BET") && me.chips === 0) return null;      // all-in: no buttons
  if (me.hasActed && !(s.phase.startsWith("BET") && me.bet < s.currentBet)) return null;
  if (s.phase === "ANTE") return ["ante"];
  if (s.phase.startsWith("BET")) return s.currentBet > me.bet ? ["call"] : ["check"];
  if (s.phase.startsWith("DRAW")) return ["draw", []];
  return null;
}

const totalChips = (s: GameState) => s.players.reduce((n, p) => n + p.chips, 0) + s.pot;

const seats = (s: GameState) => JSON.stringify(s.players.map(p => [p.id, p.status, p.hasActed, p.bet, p.chips]));

function playHands(rules: ModeRules, hands: number) {
  const clock = manualClock();
  const views: GameState[] = [];
  const t = new PracticeTable(rules, clock.schedule, v => views.push(v));
  let expectedTotal = totalChips(t.state);
  let showdowns = 0, resets = 0, restocks = 0, heroActs = 0, steps = 0;
  let lastPhase = t.state.phase;
  t.act("start");
  for (let guard = 0; guard < 20_000 && showdowns < hands; guard++) {
    const before = t.state;
    const move = heroMove(t.state);
    if (move) {
      t.act(move[0], move[1]);
      if (t.state !== before) {                   // accepted; otherwise let time pass
        if (++heroActs > 40 * hands) throw new Error(`hero keeps acting in ${t.state.phase}: ${seats(t.state)}`);
        continue;
      }
    } else if (t.state.phase === "WAITING") {
      // A busted hero sees the reset prompt; the player resets and plays on.
      if (t.heroBusted()) { t.resetStacks(); resets++; expectedTotal = totalChips(t.state); }
      const error = t.act("start");
      if (error) throw new Error(`table cannot start: ${error}`);
      continue;
    }
    if (!clock.step()) throw new Error(`stalled in ${t.state.phase}: active=${t.state.activePlayerId} ${seats(t.state)}`);
    steps++;
    if (t.state.phase === "SHOWDOWN" && lastPhase !== "SHOWDOWN") showdowns++;
    lastPhase = t.state.phase;
    // No rake: chips are conserved, except that a busted bot is restocked with
    // exactly one practice stack when the next hand is set up.
    const total = totalChips(t.state);
    if (total !== expectedTotal) {
      const added = total - expectedTotal;
      expect(["ANTE", "WAITING"]).toContain(t.state.phase);
      expect(added > 0 && added % PRACTICE_STACK === 0).toBe(true);
      restocks += added / PRACTICE_STACK;
      expectedTotal = total;
    }
  }
  if (showdowns < hands) {
    throw new Error(`only ${showdowns}/${hands} showdowns after ${steps} clock steps and ${heroActs} hero actions ` +
      `(${resets} resets, ${restocks} bot restocks); now ${t.state.phase} active=${t.state.activePlayerId} ${seats(t.state)}`);
  }
  t.dispose();
  return { showdowns, views, table: t, resets, restocks };
}

describe.each([
  ["Flushed Up", FlushedUpRules],
  ["Box Chevy", BoxChevyRules],
])("Wave 5 — %s practice", (_name, rules) => {
  it("plays 15 hands to showdown against bots without stalling, chips conserved", () => {
    expect(playHands(rules, 15).showdowns).toBe(15);
  });

  it("the hero never sees a bot's private cards before showdown", () => {
    const { views } = playHands(rules, 3);
    for (const v of views) {
      if (v.phase === "SHOWDOWN") continue;
      for (const p of v.players) {
        if (p.id === PRACTICE_HERO) continue;
        for (const c of p.cards) if (c.isHidden) expect((c as any).rank).toBeUndefined();
      }
      expect(v.deck).toEqual([]);
    }
  });
});

describe.each([
  ["Flushed Up", FlushedUpRules],
  ["Box Chevy", BoxChevyRules],
])("Wave 5 fix — %s: one action per player per round", (_name, rules) => {
  it("a second ante, draw or check in the gap before the next phase changes nothing", () => {
    const clock = manualClock();
    const t = new PracticeTable(rules, clock.schedule);
    t.act("start");
    let probes = 0;
    for (let guard = 0; guard < 20_000 && probes < 6; guard++) {
      const s = t.state;
      const me = s.players.find(p => p.id === PRACTICE_HERO)!;
      // The gap: the hero ended the round and the turn still sits on the hero.
      if (s.activePlayerId === PRACTICE_HERO && me.hasActed && me.status === "active" &&
          !(s.phase.startsWith("BET") && me.bet < s.currentBet) && s.phase !== "DECLARE") {
        for (const [a, p] of [["ante"], ["draw", [0, 1]], ["check"], ["raise", 500]] as [string, unknown?][]) {
          t.act(a, p);
          expect(t.state).toBe(s);                 // ignored: not even a new object
        }
        probes++;
      }
      const move = heroMove(t.state);
      if (move) { const b = t.state; t.act(move[0], move[1]); if (t.state !== b) continue; }
      else if (t.state.phase === "WAITING") {
        if (t.heroBusted()) t.resetStacks();
        const error = t.act("start");
        if (error) throw new Error(`table cannot start: ${error}`);
        continue;
      }
      if (!clock.step()) throw new Error(`stalled in ${t.state.phase}: ${seats(t.state)}`);
    }
    expect(probes).toBeGreaterThan(0);
    t.dispose();
  });
});

describe("Wave 5 — one engine, not two", () => {
  it("the server engines are the shared rules plus server plumbing", async () => {
    const { FlushedUpEngine } = await import("../server/flushedUpEngine");
    const { BoxChevyEngine } = await import("../server/boxChevyEngine");
    for (const k of ["mode", "drawCap", "canWinUncontested", "resolveUncontested"] as const) {
      expect(FlushedUpEngine[k]).toBe(FlushedUpRules[k]);
      expect(BoxChevyEngine[k]).toBe(BoxChevyRules[k]);
    }
    expect(BoxChevyEngine.onPhaseEnter).toBe(BoxChevyRules.onPhaseEnter);
    expect(typeof FlushedUpEngine.scheduleBotFill).toBe("function");
  });

  it("server and practice call the same shared rule functions", () => {
    const server = readFileSync(resolve(ROOT, "server/genericEngine.ts"), "utf8");
    const practice = readFileSync(resolve(ROOT, "client/src/lib/practice/practiceTable.ts"), "utf8");
    for (const fn of ["anteUpState(", "applyPlayerAction(", "applyBotMove(", "enterNextPhase(", "dealHandState(",
      "showdownState(", "foldOutcome(", "foldWinState(", "nextActorState(", "nextHandPlayers(", "nextHandState("]) {
      expect(server).toContain(fn);
      expect(practice).toContain(fn);
    }
    expect(practice).toContain("from '@shared/engine/genericDraw'");
    expect(readFileSync(resolve(ROOT, "server/utils/genericDraw.ts"), "utf8")).toContain("shared/engine/genericDraw");
  });

  it("Home shows PRACTICE for every mode that has a practice page", () => {
    const home = readFileSync(resolve(ROOT, "client/src/pages/Home.tsx"), "utf8");
    expect(home).toContain("{isPracticeModeId(card.id) && (");
    const route = readFileSync(resolve(ROOT, "client/src/lib/practiceRoute.ts"), "utf8");
    expect(route).toContain('["badugi", "ladyluck", "flushedup", "box_chevy"]');
  });
});
