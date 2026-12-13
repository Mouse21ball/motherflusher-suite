import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { collidingHeroIndexes } from "../client/src/components/tutorial/duplicateRanks";
import { BOX_CHEVY_SPEC, TUTORIAL_SPECS } from "../client/src/components/tutorial/specs";
import type { TutCard } from "../client/src/components/tutorial/tutorialTypes";

const c = (rank: string, suit = "spades"): TutCard => ({ rank, suit } as TutCard);
const board = [c("2"), c("5"), c("7"), c("9"), c("J")];

describe("Box Chevy duplicate highlighting", () => {
  it("flags hero cards colliding with the board", () => {
    expect([...collidingHeroIndexes([c("A"), c("3"), c("4"), c("8"), c("9")], board)]).toEqual([4]);
  });
  it("flags duplicated ranks inside the hero hand", () => {
    expect([...collidingHeroIndexes([c("A"), c("3"), c("3"), c("8"), c("K")], board)].sort()).toEqual([1, 2]);
  });
  it("made hand and no-board modes highlight nothing", () => {
    expect(collidingHeroIndexes([c("A"), c("3"), c("4"), c("8"), c("K")], board).size).toBe(0);
    expect(collidingHeroIndexes([c("9"), c("9")], undefined).size).toBe(0);
  });
});

describe("Box Chevy tutorial teaches the real rules", () => {
  const text = JSON.stringify(BOX_CHEVY_SPEC);
  it("walks all three draws at 3/2/1 limits", () => {
    const draws = BOX_CHEVY_SPEC.steps.filter((s) => s.draw);
    expect(draws.map((s) => s.draw!.max)).toEqual([3, 2, 1]);
  });
  it("teaches HIGH smallest-card-first, auto-fold, and rollover", () => {
    expect(text).toContain("SMALLEST card up");
    expect(text).toContain("auto-folds");
    expect(text).toContain("rolls over");
  });
  it("scripted draw arc: collision, replacement collision, made hand", () => {
    const deal = BOX_CHEVY_SPEC.steps.find((s) => s.id === "deal")!;
    expect(collidingHeroIndexes(deal.heroCards!, deal.boardCards).size).toBe(1);
    const draw1 = BOX_CHEVY_SPEC.steps.find((s) => s.id === "draw1")!;
    // Swapping the colliding 9 (index 4) deals the scripted 7 — still colliding.
    const after1 = [...deal.heroCards!];
    after1[4] = draw1.draw!.replacements[0];
    expect([...collidingHeroIndexes(after1, board)]).toEqual([4]);
    const draw2 = BOX_CHEVY_SPEC.steps.find((s) => s.id === "draw2")!;
    const after2 = [...after1];
    after2[4] = draw2.draw!.replacements[0];
    expect(collidingHeroIndexes(after2, board).size).toBe(0);
  });
});

describe("tutorial completion persistence contract", () => {
  it("all four modes have specs with matching mode ids", () => {
    expect(Object.values(TUTORIAL_SPECS).map((s) => s.modeId).sort())
      .toEqual(["badugi", "box_chevy", "flushedup", "ladyluck"]);
  });
  it("server endpoint is auth-gated, enum-validated, idempotent storage", () => {
    const routes = readFileSync("server/routes.ts", "utf8");
    expect(routes).toContain('app.post("/api/tutorials/complete", requireAuth');
    expect(routes).toContain('z.enum(["badugi", "flushedup", "box_chevy", "ladyluck"])');
    const storage = readFileSync("server/storage.ts", "utf8");
    expect(storage).toContain("markTutorialCompleted");
    expect(storage).toContain("@>");
  });
  it("client records completion on finish and mirrors locally", () => {
    const tutorial = readFileSync("client/src/components/tutorial/Tutorial.tsx", "utf8");
    expect(tutorial).toContain("recordTutorialCompleted(spec.modeId)");
    expect(tutorial).toContain('fire2("tutorial_completed"');
    expect(tutorial).toContain('fire2("tutorial_started"');
    const progress = readFileSync("client/src/lib/tutorialProgress.ts", "utf8");
    expect(progress).toContain("/api/tutorials/complete");
  });
});
