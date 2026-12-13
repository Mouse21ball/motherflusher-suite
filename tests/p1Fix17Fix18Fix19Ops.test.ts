// P1 fixes 17 (graceful shutdown), 18 (nightly drift check), 19 (analytics auth + retention).
import { describe, it, expect, vi, beforeEach } from "vitest";

const { store } = vi.hoisted(() => ({
  store: {
    findLedgerDrift: vi.fn(),
    pruneAnalyticsEvents: vi.fn(async () => 0),
    prunePubSubMessages: vi.fn(async () => 0),
  },
}));
vi.mock("../server/storage", () => ({ storage: store }));
// P2 fix 27 added an economy step to the nightly run; it has its own test.
vi.mock("../server/economyReport", () => ({ runDailyEconomyReport: vi.fn(async () => ({ alerts: [] })) }));
vi.mock("../server/observability", () => ({ notifyOps: vi.fn(), logEvent: vi.fn() }));

import { runGracefulShutdown, __resetShutdownState } from "../server/shutdown";
import { runDailyIntegrity, msUntilNextDailyRun, analyticsCutoffDate } from "../server/integrityJobs";
import { analyticsAttribution } from "../server/analyticsIngest";
import { PRIVACY_HTML } from "../server/legal/pages";

describe("P1 fix 17 — graceful shutdown", () => {
  beforeEach(() => __resetShutdownState());

  function harness(inflightSeq: number[]) {
    const calls: string[] = [];
    let clock = 0;
    const inflight = () => (inflightSeq.length > 1 ? inflightSeq.shift()! : inflightSeq[0]);
    const deps = {
      closeServer: () => calls.push("close"),
      stopJobs: [() => calls.push("stopA"), () => calls.push("stopB")],
      inflight,
      flush: () => { calls.push("flush"); },
      exit: (c: number) => calls.push(`exit:${c}`),
      sleep: async (ms: number) => { clock += ms; },
      now: () => clock,
      budgetMs: 8_000, settleMs: 1_000, log: () => {},
    };
    return { calls, deps };
  }

  it("closes, stops jobs, drains requests, flushes, then exits 0 — in that order", async () => {
    const { calls, deps } = harness([2, 1, 0]);
    await runGracefulShutdown("SIGTERM", deps);
    expect(calls).toEqual(["close", "stopA", "stopB", "flush", "exit:0"]);
  });

  it("never waits past the budget for a stuck request", async () => {
    const { calls, deps } = harness([1]);
    await runGracefulShutdown("SIGTERM", deps);
    expect(calls.at(-1)).toBe("exit:0");
    expect(calls).toContain("flush");
  });

  it("a second signal does not run shutdown twice", async () => {
    const { calls, deps } = harness([0]);
    await runGracefulShutdown("SIGTERM", deps);
    await runGracefulShutdown("SIGINT", deps);
    expect(calls.filter(c => c.startsWith("exit")).length).toBe(1);
  });
});

describe("P1 fix 18 — nightly drift check", () => {
  beforeEach(() => vi.clearAllMocks());

  it("runs at 09:30 UTC (04:30 Eastern)", () => {
    expect(msUntilNextDailyRun(new Date("2026-12-14T09:00:00Z"))).toBe(30 * 60_000);
    expect(msUntilNextDailyRun(new Date("2026-12-14T10:00:00Z"))).toBe(23.5 * 3600_000);
  });

  it("logs a [DRIFT-ALERT] when the ledger disagrees with balances", async () => {
    store.findLedgerDrift.mockResolvedValue({ windowHours: 48, balanceMismatches: 1, arithmeticErrors: 0, chainBreaks: 2, samples: [] });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runDailyIntegrity(new Date("2026-12-14T09:30:00Z"));
    expect(r.drift).toEqual({ balanceMismatches: 1, arithmeticErrors: 0, chainBreaks: 2 });
    expect(err.mock.calls.some(c => String(c[0]).startsWith("[DRIFT-ALERT]"))).toBe(true);
    err.mockRestore();
  });

  it("one failing step never skips the others", async () => {
    store.findLedgerDrift.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runDailyIntegrity(new Date("2026-12-14T09:30:00Z"));
    expect(r.drift).toBeNull();
    expect(store.pruneAnalyticsEvents).toHaveBeenCalledWith("2025-11-14");
    expect(store.prunePubSubMessages).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("P1 fix 19 — analytics attribution + retention", () => {
  const PID = "11111111-1111-4111-8111-111111111111";

  it("a session decides attribution; the body's playerId is ignored", () => {
    expect(analyticsAttribution(PID, "22222222-2222-4222-8222-222222222222", { a: 1 }))
      .toEqual({ accept: true, playerId: "22222222-2222-4222-8222-222222222222", properties: { a: 1 } });
  });

  it("unauthenticated beacons are kept but flagged; malformed ids and huge payloads are dropped", () => {
    expect(analyticsAttribution(PID, undefined, { a: 1 })).toEqual({ accept: true, playerId: PID, properties: { a: 1, _unauthenticated: true } });
    expect(analyticsAttribution("bot_x", undefined, null).accept).toBe(false);
    expect(analyticsAttribution(PID, PID, { blob: "x".repeat(5000) }).accept).toBe(false);
  });

  it("retention is 13 months and the privacy policy says so", () => {
    expect(analyticsCutoffDate(new Date("2026-12-14T00:00:00Z"))).toBe("2025-11-14");
    expect(PRIVACY_HTML).toContain("Usage analytics events: 13 months");
  });
});
