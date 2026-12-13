// ─── Collectibles ───────────────────────────────────────────────────────────
// Dot P1 retention: earn-only trophies tied to identity moments (first
// hand, first win per mode, mastery, championship, crew, tutorials, the
// 7-day chain). NO purchase path, NO currency value — trophies, not
// economy. Pure catalog + evaluator shared by server (awards) and client
// (display) so they can never disagree about what a collectible is or
// whether a player's facts earn it.

import { masteryFromCounters, type MasteryCounters } from "./mastery";

export type CollectibleRarity = "common" | "rare" | "epic" | "legendary";

export interface Collectible {
  id: string;
  name: string;
  rarity: CollectibleRarity;
  /** Locked-state hint: how it is earned, in plain words. */
  hint: string;
  /** Single glyph shown on the tile (suit/star marks, yard voice). */
  glyph: string;
}

export const COLLECTIBLES: readonly Collectible[] = [
  { id: "first_hand",          name: "Touched the Felt",   rarity: "common",    glyph: "♠", hint: "Play your first hand in any game." },
  { id: "first_win_badugi",    name: "Four Suits Deep",    rarity: "common",    glyph: "♦", hint: "Win a Badugi hand." },
  { id: "first_win_flushed_up", name: "Flush Money",       rarity: "common",    glyph: "♥", hint: "Win a Flushed Up hand." },
  { id: "first_win_box_chevy", name: "Chevy Keys",         rarity: "common",    glyph: "♣", hint: "Win a Box Chevy hand." },
  { id: "first_win_lady_luck", name: "Picked a Winner",    rarity: "common",    glyph: "★", hint: "Win a Lady Luck race." },
  { id: "tutorial_complete",   name: "Did the Homework",   rarity: "common",    glyph: "✎", hint: "Finish any game's tutorial." },
  { id: "crew_joined",         name: "Chain Linked",       rarity: "common",    glyph: "⛓", hint: "Join a crew." },
  { id: "all_modes_played",    name: "Full Yard Tour",     rarity: "rare",      glyph: "◎", hint: "Play a hand in all four games." },
  { id: "all_tutorials",       name: "Knows Every Game",   rarity: "rare",      glyph: "☰", hint: "Finish all four tutorials." },
  { id: "crew_captain",        name: "Runs a Crew",        rarity: "rare",      glyph: "⚑", hint: "Captain your own crew." },
  { id: "mastery_5",           name: "Hustler's Mark",     rarity: "rare",      glyph: "◆", hint: "Reach Mastery Level 5 in any game." },
  { id: "championship_week",   name: "In the Hunt",        rarity: "rare",      glyph: "♞", hint: "Score points in a Weekly Yard Championship." },
  { id: "all_modes_won",       name: "Runs the Yard",      rarity: "epic",      glyph: "♜", hint: "Win a hand in all four games." },
  { id: "chain_7",             name: "Seven Deep",         rarity: "epic",      glyph: "⬢", hint: "Claim the daily bonus 7 days in a row." },
  { id: "mastery_10",          name: "Yard Royalty",       rarity: "legendary", glyph: "♛", hint: "Reach Mastery Level 10 in any game." },
  { id: "championship_won",    name: "Crown Week",         rarity: "legendary", glyph: "♚", hint: "Finish a week as Yard Champion." },
] as const;

export const COLLECTIBLE_IDS: readonly string[] = COLLECTIBLES.map(c => c.id);

export function collectibleById(id: string): Collectible | undefined {
  return COLLECTIBLES.find(c => c.id === id);
}

/**
 * Everything the evaluator needs to know about a player. Assembled by the
 * server from profile counters + crew/championship lookups; the client
 * never supplies facts (awards are server-authoritative).
 */
export interface CollectibleFacts extends MasteryCounters {
  handsPlayed?: number | null;
  tutorialsCompleted?: readonly string[] | null;
  inCrew?: boolean;
  isCrewCaptain?: boolean;
  /** Scored championship points in any week (a championship_daily row). */
  championshipPlayed?: boolean;
  /** Topped a completed championship week. */
  championshipWon?: boolean;
  /** Current daily-bonus streak day (1..7). */
  bonusStreakDay?: number | null;
}

function count(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Tutorial mode ids as stored server-side (see /api/tutorials/complete). */
export const TUTORIAL_MODE_IDS = ["badugi", "flushedup", "box_chevy", "ladyluck"] as const;

/**
 * The collectible ids a player's facts earn, in catalog order. Pure and
 * total: garbage facts earn nothing, never throw. Idempotency lives in
 * the award insert (primary key), not here — evaluating twice is safe.
 */
export function evaluateCollectibles(facts: CollectibleFacts): string[] {
  const played = {
    badugi: count(facts.handsPlayedBadugi),
    flushed_up: count(facts.handsPlayedFlushedUp),
    box_chevy: count(facts.handsPlayedBoxChevy),
    lady_luck: count(facts.handsPlayedLadyLuck),
  };
  const won = {
    badugi: count(facts.handsWonBadugi),
    flushed_up: count(facts.handsWonFlushedUp),
    box_chevy: count(facts.handsWonBoxChevy),
    lady_luck: count(facts.handsWonLadyLuck),
  };
  const totalPlayed = Math.max(
    count(facts.handsPlayed),
    played.badugi + played.flushed_up + played.box_chevy + played.lady_luck,
  );
  const tutorials = new Set(facts.tutorialsCompleted ?? []);
  const masteryLevels = masteryFromCounters(facts).map(m => m.level);

  const earned: Record<string, boolean> = {
    first_hand: totalPlayed >= 1,
    first_win_badugi: won.badugi >= 1,
    first_win_flushed_up: won.flushed_up >= 1,
    first_win_box_chevy: won.box_chevy >= 1,
    first_win_lady_luck: won.lady_luck >= 1,
    tutorial_complete: TUTORIAL_MODE_IDS.some(m => tutorials.has(m)),
    crew_joined: !!facts.inCrew,
    all_modes_played: Object.values(played).every(n => n >= 1),
    all_tutorials: TUTORIAL_MODE_IDS.every(m => tutorials.has(m)),
    crew_captain: !!facts.isCrewCaptain,
    mastery_5: masteryLevels.some(l => l >= 5),
    championship_week: !!facts.championshipPlayed,
    all_modes_won: Object.values(won).every(n => n >= 1),
    chain_7: count(facts.bonusStreakDay) >= 7,
    mastery_10: masteryLevels.some(l => l >= 10),
    championship_won: !!facts.championshipWon,
  };
  return COLLECTIBLES.filter(c => earned[c.id]).map(c => c.id);
}

export interface CollectibleState extends Collectible {
  earnedAt: string | null;
}

/** Catalog merged with a player's earned rows, in catalog order. */
export function collectibleStates(
  earnedRows: readonly { collectibleId: string; earnedAt: Date | string }[],
): CollectibleState[] {
  const byId = new Map(earnedRows.map(r => [
    r.collectibleId,
    r.earnedAt instanceof Date ? r.earnedAt.toISOString() : String(r.earnedAt),
  ]));
  return COLLECTIBLES.map(c => ({ ...c, earnedAt: byId.get(c.id) ?? null }));
}
