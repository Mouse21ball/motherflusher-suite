// ─── Mode Mastery ────────────────────────────────────────────────────────────
// Dot P1 retention: per-mode identity/progression track. Levels come from
// hands played + hands won in that mode. Identity only — no currency, no
// pay-to-progress, economy untouched. Pure math shared by server (API
// payload) and client (display + level-up detection) so they can never
// disagree about a player's level.

export const MASTERY_MODES = ["badugi", "flushed_up", "box_chevy", "lady_luck"] as const;
export type MasteryMode = typeof MASTERY_MODES[number];

export const MASTERY_MODE_LABELS: Record<MasteryMode, string> = {
  badugi: "Badugi",
  flushed_up: "Flushed Up",
  box_chevy: "Box Chevy",
  lady_luck: "Lady Luck",
};

// Points: showing up counts, winning counts more. At a ~35% win rate a
// hand is worth ~19 points, so Level 5 lands around 50 hands in a mode and
// Level 10 around 530 — a season-long identity goal, not a weekend grind.
export const MASTERY_POINTS_PER_HAND = 10;
export const MASTERY_POINTS_PER_WIN = 25;

export interface MasteryLevel {
  level: number;
  title: string;
  /** Cumulative points required to reach this level. */
  points: number;
}

export const MASTERY_LEVELS: readonly MasteryLevel[] = [
  { level: 1,  title: "New Blood",    points: 0 },
  { level: 2,  title: "Yard Hand",    points: 100 },
  { level: 3,  title: "Regular",      points: 300 },
  { level: 4,  title: "Shooter",      points: 600 },
  { level: 5,  title: "Hustler",      points: 1000 },
  { level: 6,  title: "Shark",        points: 1600 },
  { level: 7,  title: "Boss",         points: 2500 },
  { level: 8,  title: "Kingpin",      points: 4000 },
  { level: 9,  title: "Legend",       points: 6500 },
  { level: 10, title: "Yard Royalty", points: 10000 },
] as const;

export interface ModeMastery {
  mode: MasteryMode;
  label: string;
  hands: number;
  wins: number;
  points: number;
  level: number;
  title: string;
  /** Points threshold of the next level, or null at max level. */
  nextLevelAt: number | null;
  /** Points still needed for the next level (0 at max level). */
  pointsToNext: number;
  /** 0..1 progress through the current level (1 at max level). */
  progress: number;
}

function cleanCount(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function masteryPoints(hands: number, wins: number): number {
  return cleanCount(hands) * MASTERY_POINTS_PER_HAND
    + cleanCount(wins) * MASTERY_POINTS_PER_WIN;
}

export function masteryFor(mode: MasteryMode, hands: number, wins: number): ModeMastery {
  const h = cleanCount(hands);
  const w = cleanCount(wins);
  const points = masteryPoints(h, w);
  let current = MASTERY_LEVELS[0];
  for (const lvl of MASTERY_LEVELS) {
    if (points >= lvl.points) current = lvl;
  }
  const next = MASTERY_LEVELS[current.level] ?? null; // index == level (1-based)
  const span = next ? next.points - current.points : 0;
  return {
    mode,
    label: MASTERY_MODE_LABELS[mode],
    hands: h,
    wins: w,
    points,
    level: current.level,
    title: current.title,
    nextLevelAt: next ? next.points : null,
    pointsToNext: next ? next.points - points : 0,
    progress: next && span > 0 ? Math.min(1, Math.max(0, (points - current.points) / span)) : 1,
  };
}

/** Profile shape carrying the per-mode counters (server row or API payload). */
export interface MasteryCounters {
  handsPlayedBadugi?: number | null;
  handsPlayedFlushedUp?: number | null;
  handsPlayedBoxChevy?: number | null;
  handsPlayedLadyLuck?: number | null;
  handsWonBadugi?: number | null;
  handsWonFlushedUp?: number | null;
  handsWonBoxChevy?: number | null;
  handsWonLadyLuck?: number | null;
}

export function masteryFromCounters(c: MasteryCounters): ModeMastery[] {
  return [
    masteryFor("badugi",     c.handsPlayedBadugi ?? 0,     c.handsWonBadugi ?? 0),
    masteryFor("flushed_up", c.handsPlayedFlushedUp ?? 0,  c.handsWonFlushedUp ?? 0),
    masteryFor("box_chevy",  c.handsPlayedBoxChevy ?? 0,   c.handsWonBoxChevy ?? 0),
    masteryFor("lady_luck",  c.handsPlayedLadyLuck ?? 0,   c.handsWonLadyLuck ?? 0),
  ];
}

export interface MasteryLevelUp {
  mode: MasteryMode;
  fromLevel: number;
  toLevel: number;
  title: string;
}

/**
 * Level-ups between a previously seen mastery snapshot and the current one.
 * A mode absent from `previous` is a first sighting, not a level-up — the
 * client seeds its snapshot silently so existing players don't get a burst
 * of stale celebrations (or telemetry) on first load.
 */
export function detectMasteryLevelUps(
  previous: Partial<Record<MasteryMode, number>> | null | undefined,
  current: ModeMastery[],
): MasteryLevelUp[] {
  if (!previous) return [];
  const ups: MasteryLevelUp[] = [];
  for (const m of current) {
    const before = previous[m.mode];
    if (typeof before === "number" && m.level > before) {
      ups.push({ mode: m.mode, fromLevel: before, toLevel: m.level, title: m.title });
    }
  }
  return ups;
}
