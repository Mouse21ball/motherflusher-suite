import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  COLLECTIBLES,
  COLLECTIBLE_IDS,
  collectibleStates,
  evaluateCollectibles,
  type CollectibleFacts,
} from "../shared/collectibles";
import { FUNNEL_EVENT_TYPES } from "../shared/analytics";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("collectibles catalog", () => {
  it("16 trophies, unique ids, every rarity represented, hints present", () => {
    expect(COLLECTIBLES).toHaveLength(16);
    expect(new Set(COLLECTIBLE_IDS).size).toBe(16);
    const rarities = new Set(COLLECTIBLES.map(c => c.rarity));
    expect(rarities).toEqual(new Set(["common", "rare", "epic", "legendary"]));
    for (const c of COLLECTIBLES) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.hint.length).toBeGreaterThan(0);
      expect(c.glyph.length).toBeGreaterThan(0);
    }
  });

  it("collectible_earned is an accepted analytics event (additive)", () => {
    expect(FUNNEL_EVENT_TYPES).toContain("collectible_earned");
  });
});

describe("collectibles evaluator", () => {
  it("new player earns nothing; garbage facts earn nothing and never throw", () => {
    expect(evaluateCollectibles({})).toEqual([]);
    expect(evaluateCollectibles({
      handsPlayed: Number.NaN, handsWonBadugi: -3,
      tutorialsCompleted: ["nonsense"], bonusStreakDay: Number.POSITIVE_INFINITY,
    })).toEqual([]);
  });

  it("first hand and per-mode first wins", () => {
    expect(evaluateCollectibles({ handsPlayedBadugi: 1 })).toEqual(["first_hand"]);
    expect(evaluateCollectibles({ handsPlayed: 5, handsWonBadugi: 1 }))
      .toEqual(["first_hand", "first_win_badugi"]);
    const all = evaluateCollectibles({
      handsPlayedBadugi: 2, handsPlayedFlushedUp: 2,
      handsPlayedBoxChevy: 2, handsPlayedLadyLuck: 2,
      handsWonBadugi: 1, handsWonFlushedUp: 1,
      handsWonBoxChevy: 1, handsWonLadyLuck: 1,
    });
    expect(all).toContain("all_modes_played");
    expect(all).toContain("all_modes_won");
    // Played everywhere but won nowhere: tour yes, runs-the-yard no.
    const tourOnly = evaluateCollectibles({
      handsPlayedBadugi: 1, handsPlayedFlushedUp: 1,
      handsPlayedBoxChevy: 1, handsPlayedLadyLuck: 1,
    });
    expect(tourOnly).toContain("all_modes_played");
    expect(tourOnly).not.toContain("all_modes_won");
  });

  it("tutorials: any one vs all four (server mode ids)", () => {
    expect(evaluateCollectibles({ tutorialsCompleted: ["badugi"] }))
      .toEqual(["tutorial_complete"]);
    const all = evaluateCollectibles({
      tutorialsCompleted: ["badugi", "flushedup", "box_chevy", "ladyluck"],
    });
    expect(all).toEqual(["tutorial_complete", "all_tutorials"]);
  });

  it("crew joined vs captain", () => {
    expect(evaluateCollectibles({ inCrew: true })).toEqual(["crew_joined"]);
    expect(evaluateCollectibles({ inCrew: true, isCrewCaptain: true }))
      .toEqual(["crew_joined", "crew_captain"]);
  });

  it("mastery levels derive from the same counters as Mode Mastery", () => {
    // Lv5 = 1000 pts: 50 hands + 20 wins in one mode = 500 + 500.
    const lv5 = evaluateCollectibles({ handsPlayedBadugi: 50, handsWonBadugi: 20 });
    expect(lv5).toContain("mastery_5");
    expect(lv5).not.toContain("mastery_10");
    // Lv10 = 10000 pts: 400 hands + 240 wins = 4000 + 6000.
    const lv10 = evaluateCollectibles({ handsPlayedBoxChevy: 400, handsWonBoxChevy: 240 });
    expect(lv10).toContain("mastery_5");
    expect(lv10).toContain("mastery_10");
  });

  it("championship week vs crown, and the 7-day chain", () => {
    expect(evaluateCollectibles({ championshipPlayed: true }))
      .toEqual(["championship_week"]);
    expect(evaluateCollectibles({ championshipPlayed: true, championshipWon: true }))
      .toEqual(["championship_week", "championship_won"]);
    expect(evaluateCollectibles({ bonusStreakDay: 6 })).toEqual([]);
    expect(evaluateCollectibles({ bonusStreakDay: 7 })).toEqual(["chain_7"]);
  });

  it("evaluation is deterministic and catalog-ordered (idempotent re-eval)", () => {
    const facts: CollectibleFacts = {
      handsPlayed: 100, handsPlayedBadugi: 25, handsPlayedFlushedUp: 25,
      handsPlayedBoxChevy: 25, handsPlayedLadyLuck: 25,
      handsWonBadugi: 5, inCrew: true, bonusStreakDay: 7,
    };
    const first = evaluateCollectibles(facts);
    expect(evaluateCollectibles(facts)).toEqual(first);
    const catalogOrder = COLLECTIBLE_IDS.filter(id => first.includes(id));
    expect(first).toEqual(catalogOrder);
  });

  it("collectibleStates merges earned rows and leaves the rest locked", () => {
    const states = collectibleStates([
      { collectibleId: "first_hand", earnedAt: new Date("2026-12-13T00:00:00Z") },
      { collectibleId: "not_a_collectible", earnedAt: new Date() },
    ]);
    expect(states).toHaveLength(16);
    expect(states.find(s => s.id === "first_hand")?.earnedAt).toBe("2026-12-13T00:00:00.000Z");
    expect(states.filter(s => s.earnedAt)).toHaveLength(1);
  });
});

describe("collectibles wiring (source pins)", () => {
  const storage = read("server/storage.ts");
  const routes = read("server/routes.ts") + read("server/api/crews.ts");
  const schema = read("shared/schema.ts");

  it("award insert is conflict-do-nothing on the (player, collectible) PK", () => {
    expect(schema).toContain('pgTable("player_collectibles"');
    expect(schema).toContain('primaryKey({ name: "player_collectibles_pkey", columns: [table.playerId, table.collectibleId] })');
    expect(storage).toContain(".onConflictDoNothing()");
    expect(storage).toContain("playerCollectibles");
  });

  it("settlement hooks are savepoint-guarded so trophies never break a hand", () => {
    expect(storage).toContain("_evaluateCollectiblesInTx");
    expect(storage).toContain("trophies never break settlement");
    // Seated modes + Lady Luck both hook in.
    expect(storage.match(/_evaluateCollectiblesInTx\(tx,/g)?.length).toBe(2);
  });

  it("identity-moment hooks: crew create/join x2, tutorial, daily chain", () => {
    expect(routes.match(/storage\.evaluateCollectibles\(playerId\)/g)?.length).toBe(3);
    expect(routes).toContain("storage.evaluateCollectibles(req.sessionPlayerId!)");
    expect(storage).toContain("await this.evaluateCollectibles(playerId).catch(() => {});");
  });

  it("profile read is the full evaluation + backfill path", () => {
    expect(routes).toContain('app.get("/api/collectibles", requireAuth');
    expect(storage).toContain("this._evaluateCollectibles(db, playerId, true)");
  });

  it("bots and the house never earn", () => {
    expect(storage).toContain("playerId.startsWith('bot_')");
    expect(storage).toContain("playerId === LADY_LUCK_HOUSE_ID");
  });

  it("SQL gate file exists and is additive/idempotent", () => {
    const sqlFile = read("sql/p1_collectibles.sql");
    expect(sqlFile).toContain("CREATE TABLE IF NOT EXISTS player_collectibles");
    expect(sqlFile).toContain("BEFORE deploying");
    expect(sqlFile).not.toMatch(/^\s*(DROP|DELETE|UPDATE|ALTER)\b/im);
  });
});
