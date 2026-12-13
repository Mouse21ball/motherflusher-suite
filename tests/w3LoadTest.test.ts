// Wave 3 — load-test guards and bot policy, and the capacity gauge sample.
import { describe, it, expect, vi } from "vitest";

vi.mock("../server/gameEngine", () => ({ getActiveBadugiTables: () => [] }));
vi.mock("../server/genericEngine", () => ({ getActiveGenericTables: () => [] }));
vi.mock("../server/ladyluckEngine", () => ({ getLLActiveTables: () => [] }));
vi.mock("../server/observability", () => ({ logEvent: vi.fn() }));

import {
  assertLoadTestTarget, assertStagingDatabase, decideBadugiMove, moveKey, percentile, stagePasses,
  type WireState,
} from "../script/loadtest/policy";
import { captureCapacity } from "../server/capacityGauge";

const base = (over: Partial<WireState> = {}): WireState => ({
  phase: "BET_1", activePlayerId: "p2", currentBet: 50, pot: 150,
  players: [
    { id: "p1", status: "active", hasActed: false, bet: 0, chips: 1000, cards: [] },
    { id: "p2", status: "active", hasActed: false, bet: 25, chips: 1000, cards: [
      { rank: "A", suit: "spades" }, { rank: "2", suit: "hearts" }, { rank: "3", suit: "diamonds" }, { rank: "4", suit: "clubs" },
    ] },
  ],
  ...over,
});

describe("Wave 3 — the load test can never hit production", () => {
  it("production hosts are refused even when allow-listed", () => {
    expect(() => assertLoadTestTarget("https://chainggangpoker.com")).toThrow(/production/);
    expect(() => assertLoadTestTarget("https://chaing-gang-poker.replit.app", "chaing-gang-poker.replit.app")).toThrow(/production/);
  });

  it("localhost is allowed; any other host must be listed", () => {
    expect(assertLoadTestTarget("http://localhost:5000").port).toBe("5000");
    expect(() => assertLoadTestTarget("https://cgp-staging.example.dev")).toThrow(/LT_ALLOW_HOSTS/);
    expect(assertLoadTestTarget("https://cgp-staging.example.dev", "cgp-staging.example.dev").hostname).toBe("cgp-staging.example.dev");
  });

  it("seeding refuses a database with production-scale real profiles", () => {
    expect(() => assertStagingDatabase(1083)).toThrow(/production/);
    expect(() => assertStagingDatabase(0)).not.toThrow();
  });
});

describe("Wave 3 — load bot plays legal Badugi moves", () => {
  it("calls a bet it faces, checks when level, waits when it is not its turn", () => {
    expect(decideBadugiMove(base(), "p2")).toEqual({ action: "call", payload: null });
    expect(decideBadugiMove(base({ currentBet: 25 }), "p2")).toEqual({ action: "check", payload: null });
    expect(decideBadugiMove(base({ activePlayerId: "p1" }), "p2")).toBeNull();
  });

  it("antes once, stands pat on draws, starts a waiting table", () => {
    expect(decideBadugiMove(base({ phase: "ANTE", activePlayerId: null }), "p2")).toEqual({ action: "ante", payload: null });
    const acted = base({ phase: "ANTE" });
    acted.players[1].hasActed = true;
    expect(decideBadugiMove(acted, "p2")).toBeNull();
    expect(decideBadugiMove(base({ phase: "DRAW_2" }), "p2", [])).toEqual({ action: "draw", payload: [] });
    expect(decideBadugiMove(base({ phase: "WAITING" }), "p2")).toEqual({ action: "start", payload: null });
  });

  it("declares LOW with a valid Badugi and folds without one", () => {
    expect(decideBadugiMove(base({ phase: "DECLARE", activePlayerId: null }), "p2")).toEqual({ action: "declare", payload: { declaration: "LOW" } });
    const pair = base({ phase: "DECLARE", activePlayerId: null });
    pair.players[1].cards = [{ rank: "A", suit: "spades" }, { rank: "A", suit: "hearts" }, { rank: "3", suit: "diamonds" }, { rank: "4", suit: "clubs" }];
    expect(decideBadugiMove(pair, "p2")).toEqual({ action: "declare", payload: { declaration: "FOLD" } });
  });

  it("each decision point has a distinct key, so a move is sent once", () => {
    const a = moveKey(base(), "p2");
    expect(moveKey(base(), "p2")).toBe(a);
    expect(moveKey(base({ pot: 200 }), "p2")).not.toBe(a);
  });
});

describe("Wave 3 — stage verdicts", () => {
  const ok = { tables: 50, clients: 50, actions: 4000, p50Ms: 40, p95Ms: 120, p99Ms: 400, handsPerSec: 3, errorRate: 0, unexpectedDisconnects: 0 };
  it("percentiles", () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(xs, 50)).toBe(50);
    expect(percentile(xs, 95)).toBe(95);
    expect(percentile([], 99)).toBe(0);
  });
  it("passes inside the SLO; each breach is named", () => {
    expect(stagePasses(ok).ok).toBe(true);
    const bad = stagePasses({ ...ok, p95Ms: 450, unexpectedDisconnects: 2 });
    expect(bad.ok).toBe(false);
    expect(bad.reasons.length).toBe(2);
  });
});

describe("Wave 3 — capacity gauge sample", () => {
  it("counts sockets, seated humans per mode and Lady Luck seats separately", () => {
    const s = captureCapacity(
      {
        sockets: () => ({ sockets: 12, players: 10 }),
        badugi: () => [{ humanCount: 2, playerCount: 5 }, { humanCount: 1, playerCount: 5 }],
        generic: () => [{ modeId: "flushed_up", humanCount: 3, playerCount: 4 }],
        ladyLuck: () => [{ playerCount: 6 }],
      },
      { percentile: (p: number) => (p === 99 ? 42_000_000 : 5_000_000), max: 80_000_000 } as any,
      500_000, 1000, { rss: 300 * 1048576, heapUsed: 120 * 1048576 },
    );
    expect(s).toMatchObject({
      sockets: 12, players_connected: 10, humans_seated: 6, ladyluck_seated: 6,
      tables: { badugi: 2, flushed_up: 1, ladyluck: 1 },
      loop_p99_ms: 42, loop_max_ms: 80, cpu_pct: 50, rss_mb: 300, heap_mb: 120,
    });
  });
});
