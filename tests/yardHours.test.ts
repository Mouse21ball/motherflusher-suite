import { describe, expect, it } from "vitest";
import {
  BOT_FIRST_SEAT_DELAY_MS,
  BOT_FIRST_SEAT_DELAY_YARD_HOURS_MS,
  botFirstSeatDelayMs,
  isYardHours,
  yardHoursCountdownLabel,
  yardHoursWindow,
} from "../shared/yardHours";
import {
  pickModeTable,
  pickQuickJoinTable,
  type MatchmakingTableLike,
} from "../client/src/lib/matchmaking";
import { FUNNEL_EVENT_TYPES } from "../shared/analytics";

// Yard Hours: daily 8:00–10:00 PM ET. Window math must be exact across
// DST — a wrong boundary splits prime time between client and server.
describe("yard hours window (8–10 PM ET)", () => {
  it("opens at 20:00 ET and closes at 22:00 ET (EST, UTC-5)", () => {
    // Tue 2026-12-15 evening ET.
    expect(isYardHours(new Date("2026-12-16T00:59:59Z"))).toBe(false); // 19:59:59 ET
    expect(isYardHours(new Date("2026-12-16T01:00:00Z"))).toBe(true); // 20:00 ET
    expect(isYardHours(new Date("2026-12-16T02:59:59Z"))).toBe(true); // 21:59:59 ET
    expect(isYardHours(new Date("2026-12-16T03:00:00Z"))).toBe(false); // 22:00 ET
  });

  it("holds across EDT (UTC-4) and both DST transitions", () => {
    // Summer: 20:00 EDT = 00:00Z next day.
    expect(isYardHours(new Date("2026-07-15T23:59:59Z"))).toBe(false); // 19:59:59 EDT
    expect(isYardHours(new Date("2026-07-16T00:00:00Z"))).toBe(true); // 20:00 EDT
    expect(isYardHours(new Date("2026-07-16T02:00:00Z"))).toBe(false); // 22:00 EDT
    // Spring-forward day 2026-03-08: evening is already EDT.
    expect(isYardHours(new Date("2026-03-09T00:00:00Z"))).toBe(true); // 20:00 EDT Mar 8
    // Fall-back day 2026-11-01: evening is EST.
    expect(isYardHours(new Date("2026-11-02T00:59:59Z"))).toBe(false); // 19:59:59 EST
    expect(isYardHours(new Date("2026-11-02T01:00:00Z"))).toBe(true); // 20:00 EST
  });

  it("reports the live window and the next window honestly", () => {
    const live = yardHoursWindow(new Date("2026-12-16T01:30:00Z")); // 20:30 ET
    expect(live.live).toBe(true);
    expect(live.startsAt.toISOString()).toBe("2026-12-16T01:00:00.000Z");
    expect(live.endsAt.toISOString()).toBe("2026-12-16T03:00:00.000Z");
    expect(live.msUntilStart).toBe(0);
    expect(live.msUntilEnd).toBe(90 * 60_000);

    const before = yardHoursWindow(new Date("2026-12-15T22:00:00Z")); // 17:00 ET
    expect(before.live).toBe(false);
    expect(before.startsAt.toISOString()).toBe("2026-12-16T01:00:00.000Z");
    expect(before.msUntilStart).toBe(3 * 60 * 60_000);
    expect(before.msUntilEnd).toBe(0);

    const after = yardHoursWindow(new Date("2026-12-16T04:00:00Z")); // 23:00 ET
    expect(after.live).toBe(false);
    expect(after.startsAt.toISOString()).toBe("2026-12-17T01:00:00.000Z"); // tomorrow 20:00 ET
  });

  it("bot first-seat delay is 20s in the window, house delay outside", () => {
    const live = new Date("2026-12-16T01:30:00Z");
    const off = new Date("2026-12-15T22:00:00Z");
    expect(botFirstSeatDelayMs(live)).toBe(BOT_FIRST_SEAT_DELAY_YARD_HOURS_MS);
    expect(botFirstSeatDelayMs(off)).toBe(BOT_FIRST_SEAT_DELAY_MS);
    // Flushed Up keeps its 10s house delay outside the window.
    expect(botFirstSeatDelayMs(off, 10_000)).toBe(10_000);
    expect(botFirstSeatDelayMs(live, 10_000)).toBe(20_000);
  });

  it("countdown labels read plainly", () => {
    expect(yardHoursCountdownLabel(30_000)).toBe("under a minute");
    expect(yardHoursCountdownLabel(45 * 60_000)).toBe("45m");
    expect(yardHoursCountdownLabel(2 * 60 * 60_000)).toBe("2h");
    expect(yardHoursCountdownLabel(134 * 60_000)).toBe("2h 14m");
  });
});

const table = (over: Partial<MatchmakingTableLike>): MatchmakingTableLike => ({
  tableId: "T1", modeId: "badugi", phase: "WAITING", humanCount: 1, botCount: 2,
  maxPlayers: 5, isInviteOnly: false, ...over,
});

describe("matchmaking Yard Hours preference", () => {
  it("during Yard Hours a real table (≥2 humans) beats a lone human with bots", () => {
    const tables = [
      table({ tableId: "LONE", humanCount: 1, botCount: 2 }),
      table({ tableId: "REAL", humanCount: 2, botCount: 1 }),
    ];
    expect(pickModeTable(tables, "badugi", false, { yardHours: true })?.tableId).toBe("REAL");
    // Most humans still wins among real tables; fewer bots breaks ties.
    const tied = [
      table({ tableId: "A", humanCount: 3, botCount: 1 }),
      table({ tableId: "B", humanCount: 3, botCount: 0 }),
      table({ tableId: "C", humanCount: 2, botCount: 0 }),
    ];
    expect(pickModeTable(tied, "badugi", false, { yardHours: true })?.tableId).toBe("B");
  });

  it("outside Yard Hours ordering is unchanged (most humans, feed order on ties)", () => {
    const tables = [
      table({ tableId: "A", humanCount: 3, botCount: 1 }),
      table({ tableId: "B", humanCount: 3, botCount: 0 }),
    ];
    expect(pickModeTable(tables, "badugi", false, { yardHours: false })?.tableId).toBe("A");
  });

  it("SIT DOWN crosses modes for a real table during Yard Hours only", () => {
    const tables = [
      table({ tableId: "HOME-LONE", modeId: "badugi", humanCount: 1, botCount: 2 }),
      table({ tableId: "OTHER-REAL", modeId: "flushed_up", humanCount: 2, botCount: 0 }),
    ];
    // Prime time: concentration beats last-mode loyalty.
    expect(pickQuickJoinTable(tables, "badugi", { yardHours: true })?.tableId).toBe("OTHER-REAL");
    // Off hours: last mode wins exactly as before.
    expect(pickQuickJoinTable(tables, "badugi", { yardHours: false })?.tableId).toBe("HOME-LONE");
    // No real table anywhere during Yard Hours → last-mode behavior.
    const lone = [table({ tableId: "HOME-LONE", modeId: "badugi", humanCount: 1 })];
    expect(pickQuickJoinTable(lone, "badugi", { yardHours: true })?.tableId).toBe("HOME-LONE");
  });

  it("analytics events are registered", () => {
    expect(FUNNEL_EVENT_TYPES).toContain("yard_hours_viewed");
    expect(FUNNEL_EVENT_TYPES).toContain("yard_hours_seated");
  });
});
