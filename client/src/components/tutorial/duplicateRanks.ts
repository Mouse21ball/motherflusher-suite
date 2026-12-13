import type { TutCard } from './tutorialTypes';

/**
 * Dot P0 WS3 — Box Chevy duplicate highlighting. A hero card is "colliding"
 * when its rank appears on the board or twice in the hero hand: either way
 * the ten-card hand is unmade. Returns colliding hero indexes.
 */
export function collidingHeroIndexes(hero: TutCard[], board: TutCard[] | undefined): Set<number> {
  const out = new Set<number>();
  if (!board || board.length === 0) return out;
  const boardRanks = new Set(board.map((c) => c.rank));
  const heroRankCounts = new Map<string, number>();
  for (const c of hero) heroRankCounts.set(c.rank, (heroRankCounts.get(c.rank) ?? 0) + 1);
  hero.forEach((c, i) => {
    if (boardRanks.has(c.rank) || (heroRankCounts.get(c.rank) ?? 0) > 1) out.add(i);
  });
  return out;
}
