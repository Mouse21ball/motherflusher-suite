import { describe, expect, it } from "vitest";
import {
  MASTERY_LEVELS,
  MASTERY_POINTS_PER_HAND,
  MASTERY_POINTS_PER_WIN,
  detectMasteryLevelUps,
  masteryFor,
  masteryFromCounters,
  masteryPoints,
} from "../shared/mastery";

describe("mode mastery level math", () => {
  it("points: hands count, wins count more", () => {
    expect(masteryPoints(0, 0)).toBe(0);
    expect(masteryPoints(10, 0)).toBe(10 * MASTERY_POINTS_PER_HAND);
    expect(masteryPoints(10, 3)).toBe(10 * MASTERY_POINTS_PER_HAND + 3 * MASTERY_POINTS_PER_WIN);
    // Garbage inputs never produce negative/NaN points.
    expect(masteryPoints(-5, Number.NaN)).toBe(0);
    expect(masteryPoints(2.9, 1.5)).toBe(2 * MASTERY_POINTS_PER_HAND + 1 * MASTERY_POINTS_PER_WIN);
  });

  it("level thresholds are cumulative, ascending, and start at 0", () => {
    expect(MASTERY_LEVELS[0].points).toBe(0);
    for (let i = 1; i < MASTERY_LEVELS.length; i++) {
      expect(MASTERY_LEVELS[i].points).toBeGreaterThan(MASTERY_LEVELS[i - 1].points);
      expect(MASTERY_LEVELS[i].level).toBe(MASTERY_LEVELS[i - 1].level + 1);
    }
  });

  it("new player is Level 1 New Blood in every mode", () => {
    for (const m of masteryFromCounters({})) {
      expect(m.level).toBe(1);
      expect(m.title).toBe("New Blood");
      expect(m.points).toBe(0);
      expect(m.progress).toBe(0);
      expect(m.pointsToNext).toBe(MASTERY_LEVELS[1].points);
    }
  });

  it("exact threshold reaches the level; one point under does not", () => {
    // Level 2 at 100 points = 10 hands, no wins.
    expect(masteryFor("badugi", 10, 0).level).toBe(2);
    expect(masteryFor("badugi", 9, 0).level).toBe(1);
    // Wins accelerate: 4 hands + 3 wins = 40 + 75 = 115 points.
    const m = masteryFor("box_chevy", 4, 3);
    expect(m.points).toBe(115);
    expect(m.level).toBe(2);
    expect(m.title).toBe("Yard Hand");
  });

  it("progress is the fraction through the current level", () => {
    // Level 2 spans 100..300; 200 points is halfway.
    const m = masteryFor("flushed_up", 20, 0);
    expect(m.level).toBe(2);
    expect(m.progress).toBeCloseTo(0.5);
    expect(m.nextLevelAt).toBe(300);
    expect(m.pointsToNext).toBe(100);
  });

  it("max level caps: no next level, full progress", () => {
    const m = masteryFor("lady_luck", 5000, 2000);
    expect(m.level).toBe(10);
    expect(m.title).toBe("Yard Royalty");
    expect(m.nextLevelAt).toBeNull();
    expect(m.pointsToNext).toBe(0);
    expect(m.progress).toBe(1);
  });

  it("masteryFromCounters maps each mode to its own counters", () => {
    const all = masteryFromCounters({
      handsPlayedBadugi: 10, handsWonBadugi: 0,
      handsPlayedFlushedUp: 0, handsWonFlushedUp: 0,
      handsPlayedBoxChevy: 100, handsWonBoxChevy: 40, // 1000 + 1000 = 2000 pts
      handsPlayedLadyLuck: null, handsWonLadyLuck: undefined,
    });
    expect(all.map(m => m.mode)).toEqual(["badugi", "flushed_up", "box_chevy", "lady_luck"]);
    expect(all[0].level).toBe(2);
    expect(all[1].level).toBe(1);
    expect(all[2].points).toBe(2000);
    expect(all[2].level).toBe(6); // Shark at 1600, Boss at 2500
    expect(all[3].hands).toBe(0);
  });

  it("level-up detection: first sighting seeds silently", () => {
    const current = masteryFromCounters({ handsPlayedBadugi: 500 });
    expect(detectMasteryLevelUps(null, current)).toEqual([]);
    expect(detectMasteryLevelUps(undefined, current)).toEqual([]);
    expect(detectMasteryLevelUps({}, current)).toEqual([]);
  });

  it("level-up detection: only genuine increases, per mode", () => {
    const current = masteryFromCounters({
      handsPlayedBadugi: 10,      // Lv2
      handsPlayedBoxChevy: 100, handsWonBoxChevy: 40, // Lv6
    });
    const ups = detectMasteryLevelUps(
      { badugi: 1, flushed_up: 1, box_chevy: 6, lady_luck: 3 },
      current,
    );
    expect(ups).toEqual([{ mode: "badugi", fromLevel: 1, toLevel: 2, title: "Yard Hand" }]);
  });
});
