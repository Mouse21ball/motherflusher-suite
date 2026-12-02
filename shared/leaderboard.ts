export const LEADERBOARD_LIMIT = 50;

export interface LeaderboardEntry {
  id: string;
  displayName: string;
  lifetimeProfit: number;
  xp: number;
  handsPlayed: number;
  avatarId: string | null;
  equippedAvatarId: string | null;
  equippedFrameId: string | null;
  rank: number;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  total: number;
  me: LeaderboardEntry | null;
}

/** The public fields the leaderboard ranks over (a playerProfiles subset). */
export interface LeaderboardCandidate {
  id: string;
  displayName: string;
  lifetimeProfit: number;
  xp: number;
  handsPlayed: number;
  avatarId: string | null;
  equippedAvatarId: string | null;
  equippedFrameId: string | null;
}

/**
 * Batch 4 (F11): test/seed accounts carry reserved display names —
 * TestUser, TestUser2, TestUser3, … No isTest flag exists on the profile,
 * so this narrow, anchored name pattern is the exclusion rule. It matches
 * only the exact reserved family, never a name that merely contains "test".
 */
export const LEADERBOARD_TEST_NAME_PATTERN = /^testuser\d*$/i;

export function isLeaderboardTestAccount(displayName: string): boolean {
  return LEADERBOARD_TEST_NAME_PATTERN.test(displayName.trim());
}

/**
 * Batch 4 (F11) ranked-inclusion rule: an account appears on the public
 * board — and counts toward ranks and percentiles — only once it has
 * actually played. A 0-hand account (the ~800 untouched "Player" guests)
 * gets no rank and no "TOP x%" claim, and test accounts never appear.
 * Account-status exclusions (deleted / banned / house / bot rows) stay in
 * the storage query; this rule is the display-layer inclusion test applied
 * on top of it.
 */
export function isRankedAccount(candidate: Pick<LeaderboardCandidate, 'displayName' | 'handsPlayed'>): boolean {
  return candidate.handsPlayed > 0 && !isLeaderboardTestAccount(candidate.displayName);
}

/**
 * Build the leaderboard response from candidate rows: filter by the ranked
 * inclusion rule, order by lifetime profit (id ascending breaks ties, the
 * same order the storage query used), cap the visible list, and compute
 * the viewer's rank over the FILTERED set. A viewer who is not ranked
 * (0 hands, test account, or absent) gets `me: null` — no rank is claimed.
 */
export function buildLeaderboard(candidates: LeaderboardCandidate[], viewerId: string): LeaderboardResponse {
  const ranked = candidates
    .filter(isRankedAccount)
    .sort((a, b) => (b.lifetimeProfit - a.lifetimeProfit) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const entries: LeaderboardEntry[] = ranked
    .slice(0, LEADERBOARD_LIMIT)
    .map((row, index) => ({ ...row, rank: index + 1 }));
  const viewerIndex = ranked.findIndex(row => row.id === viewerId);
  const me: LeaderboardEntry | null = viewerIndex >= 0
    ? { ...ranked[viewerIndex], rank: viewerIndex + 1 }
    : null;
  return { entries, total: ranked.length, me };
}

/** "TOP x%" for a rank within the ranked population; null when unranked. */
export function leaderboardTopPercent(rank: number | null | undefined, total: number): number | null {
  if (!rank || total <= 0 || rank > total) return null;
  return Math.ceil((rank / total) * 100);
}
