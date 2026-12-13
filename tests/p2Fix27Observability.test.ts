// P2 fix 27 — structured logs, request IDs, daily mint/sink per source, economy alerts.
import { describe, it, expect, vi } from "vitest";

vi.mock("../server/db", () => ({ db: {} }));
const { sentry } = vi.hoisted(() => ({
  sentry: { captured: [] as string[], client: true },
}));
vi.mock("@sentry/node", () => ({
  getClient: () => (sentry.client ? {} : undefined),
  withScope: (f: (s: any) => void) => f({ setTag: () => {}, setExtras: () => {} }),
  captureMessage: (m: string) => { sentry.captured.push(m); },
}));

import { formatLogLine, normalizeApiPath, requestContext } from "../server/observability";
import {
  detectEconomyAnomalies, buildEconomyReport, runDailyEconomyReport, type SourceFlow,
} from "../server/economyReport";

const T = { multiplier: 3, minChips: 500_000, minStripes: 5_000 };
const chips = (source: string, minted: number, sunk = 0, players = 10): SourceFlow =>
  ({ currency: "chips", source, minted, sunk, txCount: 1, players });

describe("P2 fix 27 — structured log lines", () => {
  it("one JSON object with time, severity and event", () => {
    const line = formatLogLine("error", "economy_alert", { source: "daily_bonus", minted: 9, skip: undefined }, new Date("2026-12-14T09:30:00Z"));
    expect(JSON.parse(line)).toEqual({ t: "2026-12-14T09:30:00.000Z", severity: "ERROR", evt: "economy_alert", source: "daily_bonus", minted: 9 });
  });

  it("errors serialize to their message, never a stack dump", () => {
    const parsed = JSON.parse(formatLogLine("error", "x", { err: new Error("db down") }));
    expect(parsed.err).toEqual({ message: "db down", name: "Error" });
  });

  it("paths lose IDs so they group, and carry no player UUIDs", () => {
    expect(normalizeApiPath("/api/crews/0b7c6d2e-1f3a-4b5c-8d9e-0a1b2c3d4e5f/members?x=1")).toBe("/api/crews/:id/members");
    expect(normalizeApiPath("/api/tables/123/seat")).toBe("/api/tables/:n/seat");
    expect(normalizeApiPath("/api/billing/verify/abcdefghijklmnopqrstuvwxyz")).toBe("/api/billing/verify/:token");
  });
});

describe("P2 fix 27 — request IDs", () => {
  function run(headers: Record<string, string>, path = "/api/x", status = 200) {
    const set: Record<string, string> = {};
    let finish: () => void = () => {};
    const req: any = { headers, path, originalUrl: path, method: "GET" };
    const res: any = { statusCode: status, setHeader: (k: string, v: string) => { set[k] = v; }, on: (_e: string, f: () => void) => { finish = f; } };
    let nexted = false;
    requestContext({ slowMs: 10_000 })(req, res, () => { nexted = true; });
    return { req, set, nexted, finish };
  }

  it("echoes a sane incoming ID and mints one otherwise", () => {
    expect(run({ "x-request-id": "abc12345-trace" }).set["X-Request-Id"]).toBe("abc12345-trace");
    const minted = run({ "x-request-id": "<script>" }).set["X-Request-Id"];
    expect(minted).toMatch(/^[0-9a-f-]{36}$/);
    expect(run({}).nexted).toBe(true);
  });

  it("logs a 5xx /api response as http_error with the request ID", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = run({ "x-request-id": "rid-0000001" }, "/api/billing/verify", 500);
    r.finish();
    const line = JSON.parse(String(err.mock.calls.at(-1)?.[0]));
    expect(line).toMatchObject({ evt: "http_error", rid: "rid-0000001", status: 500, path: "/api/billing/verify" });
    err.mockRestore();
  });
});

describe("P2 fix 27 — economy alerts", () => {
  it("a source minting over 3× its own 7-day average alerts", () => {
    const a = detectEconomyAnomalies([chips("daily_bonus", 2_000_000)], { "chips:daily_bonus": 400_000 }, T);
    expect(a).toEqual([{ currency: "chips", source: "daily_bonus", kind: "spike", minted: 2_000_000, baselineDailyAvg: 400_000, players: 10 }]);
  });

  it("normal days, small sources and sub-floor spikes stay quiet", () => {
    expect(detectEconomyAnomalies([chips("daily_bonus", 900_000)], { "chips:daily_bonus": 400_000 }, T)).toEqual([]);
    expect(detectEconomyAnomalies([chips("quest", 400_000)], {}, T)).toEqual([]);
  });

  it("a brand-new source minting at volume alerts as new_source", () => {
    const a = detectEconomyAnomalies([chips("collectible_reward", 750_000)], {}, T);
    expect(a[0]).toMatchObject({ kind: "new_source", source: "collectible_reward" });
  });

  it("Stripes use their own floor", () => {
    const s: SourceFlow = { currency: "stripes", source: "subscription", minted: 6_000, sunk: 0, txCount: 3, players: 3 };
    expect(detectEconomyAnomalies([s], { "stripes:subscription": 1_000 }, T)[0]?.kind).toBe("spike");
  });

  it("report windows: last 24 h vs the 7 days before it, averaged per day", async () => {
    const now = new Date("2026-12-14T09:30:00Z");
    const calls: [string, string][] = [];
    const query = async (from: Date, to: Date) => {
      calls.push([from.toISOString(), to.toISOString()]);
      return calls.length === 1
        ? [chips("hand_settlement", 100, 5_000), chips("daily_bonus", 3_500_000)]
        : [chips("daily_bonus", 7_000_000)];
    };
    const r = await buildEconomyReport(now, query, T);
    expect(calls).toEqual([
      ["2026-12-13T09:30:00.000Z", "2026-12-14T09:30:00.000Z"],
      ["2026-12-06T09:30:00.000Z", "2026-12-13T09:30:00.000Z"],
    ]);
    expect(r.baselineDailyAvg["chips:daily_bonus"]).toBe(1_000_000);
    expect(r.totals).toMatchObject({ chipsMinted: 3_500_100, chipsSunk: 5_000 });
    expect(r.alerts.map(a => a.source)).toEqual(["daily_bonus"]);
  });

  it("the nightly run logs economy_daily plus one economy_alert per finding", async () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await runDailyEconomyReport(new Date("2026-12-14T09:30:00Z"), async (_f, to) =>
      to.toISOString().startsWith("2026-12-14") ? [chips("new_faucet", 9_000_000)] : []);
    expect(out.mock.calls.some(c => JSON.parse(String(c[0])).evt === "economy_daily")).toBe(true);
    expect(err.mock.calls.filter(c => JSON.parse(String(c[0])).evt === "economy_alert").length).toBe(1);
    expect(sentry.captured.some(m => m.startsWith("economy_alert:"))).toBe(true);   // reaches a person
    out.mockRestore(); err.mockRestore();
  });
});
