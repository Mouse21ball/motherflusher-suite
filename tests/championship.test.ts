import { describe, expect, it } from "vitest";
import {
  CHAMPIONSHIP_DAILY_CAP,
  cappedDailyPoints,
  championshipDayKey,
  championshipPointsForHand,
  championshipRank,
  championshipWeekEndsAt,
  championshipWeekKey,
  previousChampionshipWeekKey,
} from "../shared/championship";

// Weekly Yard Championship (Dot P1): Mon–Sun Eastern weeks, win-weighted
// points, daily cap. Week math must be exact across DST — a wrong Monday
// splits one championship into two.

describe("championship week keys (Mon–Sun ET)", () => {
  it("maps every day of a week to its Monday", () => {
    // Week of Mon 2026-12-07 .. Sun 2026-12-13 (EST, UTC-5).
    expect(championshipWeekKey(new Date("2026-12-07T05:00:00Z"))).toBe("2026-12-07"); // Mon 00:00 ET
    expect(championshipWeekKey(new Date("2026-12-09T17:00:00Z"))).toBe("2026-12-07"); // Wed noon ET
    expect(championshipWeekKey(new Date("2026-12-14T04:59:59Z"))).toBe("2026-12-07"); // Sun 23:59:59 ET
    expect(championshipWeekKey(new Date("2026-12-14T05:00:00Z"))).toBe("2026-12-14"); // Mon 00:00 ET
  });

  it("uses Eastern, not UTC, for the day boundary", () => {
    // 2026-12-14T02:00Z is still Sunday evening in ET.
    expect(championshipDayKey(new Date("2026-12-14T02:00:00Z"))).toBe("2026-12-13");
    expect(championshipWeekKey(new Date("2026-12-14T02:00:00Z"))).toBe("2026-12-07");
  });

  it("holds across spring-forward DST (2026-03-08)", () => {
    // Week Mon 2026-03-02 .. Sun 2026-03-08; clocks jump Sun 02:00 ET.
    expect(championshipWeekKey(new Date("2026-03-08T12:00:00Z"))).toBe("2026-03-02");
    // Mon 2026-03-09 00:00 EDT = 04:00Z.
    expect(championshipWeekKey(new Date("2026-03-09T03:59:59Z"))).toBe("2026-03-02");
    expect(championshipWeekKey(new Date("2026-03-09T04:00:00Z"))).toBe("2026-03-09");
    expect(championshipWeekEndsAt(new Date("2026-03-04T12:00:00Z"))).toBe("2026-03-09T04:00:00.000Z");
  });

  it("holds across fall-back DST (2026-11-01)", () => {
    // Week Mon 2026-10-26 .. Sun 2026-11-01; clocks fall back Sun 02:00 ET.
    expect(championshipWeekKey(new Date("2026-11-01T12:00:00Z"))).toBe("2026-10-26");
    // Mon 2026-11-02 00:00 EST = 05:00Z.
    expect(championshipWeekKey(new Date("2026-11-02T04:59:59Z"))).toBe("2026-10-26");
    expect(championshipWeekKey(new Date("2026-11-02T05:00:00Z"))).toBe("2026-11-02");
    expect(championshipWeekEndsAt(new Date("2026-10-28T12:00:00Z"))).toBe("2026-11-02T05:00:00.000Z");
  });

  it("week end is next Monday 00:00 ET in standard time", () => {
    expect(championshipWeekEndsAt(new Date("2026-12-09T17:00:00Z"))).toBe("2026-12-14T05:00:00.000Z");
  });

  it("previous week key steps back seven days across month/year", () => {
    expect(previousChampionshipWeekKey("2026-12-07")).toBe("2026-11-30");
    expect(previousChampionshipWeekKey("2027-01-04")).toBe("2026-12-28");
  });
});

describe("championship points", () => {
  it("win-weighted: hand 1, win 10 total", () => {
    expect(championshipPointsForHand(false)).toBe(1);
    expect(championshipPointsForHand(true)).toBe(10);
  });

  it("daily cap stops volume from trivially winning", () => {
    expect(cappedDailyPoints(0, 10)).toBe(10);
    expect(cappedDailyPoints(295, 10)).toBe(CHAMPIONSHIP_DAILY_CAP);
    expect(cappedDailyPoints(CHAMPIONSHIP_DAILY_CAP, 10)).toBe(CHAMPIONSHIP_DAILY_CAP);
    // 100-hand grind at 35% wins = 415 raw, capped to 300.
    let today = 0;
    for (let hand = 0; hand < 100; hand++) {
      today = cappedDailyPoints(today, championshipPointsForHand(hand < 35));
    }
    expect(today).toBe(CHAMPIONSHIP_DAILY_CAP);
  });

  it("cap math ignores garbage input", () => {
    expect(cappedDailyPoints(Number.NaN, 10)).toBe(10);
    expect(cappedDailyPoints(50, -5)).toBe(50);
  });
});

describe("championship rank", () => {
  it("competition ranking: ties share a rank", () => {
    const points = [300, 250, 250, 100];
    expect(championshipRank(300, points)).toBe(1);
    expect(championshipRank(250, points)).toBe(2);
    expect(championshipRank(100, points)).toBe(4);
    expect(championshipRank(0, [])).toBe(1);
  });
});
