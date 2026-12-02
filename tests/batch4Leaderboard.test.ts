// ─── Batch 4 (Phase 2) — Leaderboard integrity (finding F11) ────────────────
// The public board ranked every non-deleted, non-banned profile by lifetime
// profit: ~800 untouched "Player" guests (LV1, 0 hands, +0) plus visible
// test accounts filled it, and a never-played guest was handed rank #339
// and a "TOP 42%" claim. The ranked-inclusion rule now lives in
// shared/leaderboard.ts (buildLeaderboard / isRankedAccount) and
// storage.getLeaderboard computes ranks, totals and the viewer's position
// over the FILTERED set only. These tests pin that contract without a DB;
// the DB-gated endpoint test in leaderboardEndpoint.test.ts pins the same
// behavior end-to-end when DATABASE_URL is present.

import { describe, expect, it } from 'vitest';
import {
  LEADERBOARD_LIMIT,
  buildLeaderboard,
  isLeaderboardTestAccount,
  isRankedAccount,
  leaderboardTopPercent,
  type LeaderboardCandidate,
} from '../shared/leaderboard';

function candidate(overrides: Partial<LeaderboardCandidate> & { id: string }): LeaderboardCandidate {
  return {
    displayName: 'Player',
    lifetimeProfit: 0,
    xp: 0,
    handsPlayed: 0,
    avatarId: null,
    equippedAvatarId: null,
    equippedFrameId: null,
    ...overrides,
  };
}

describe('isRankedAccount — inclusion rule', () => {
  it('excludes 0-hand accounts no matter their profit', () => {
    expect(isRankedAccount(candidate({ id: 'a', handsPlayed: 0, lifetimeProfit: 999_999 }))).toBe(false);
  });

  it('includes an account with at least one played hand', () => {
    expect(isRankedAccount(candidate({ id: 'a', handsPlayed: 1, lifetimeProfit: -50 }))).toBe(true);
  });

  it('excludes test accounts even when they have played hands', () => {
    for (const name of ['TestUser', 'TestUser2', 'TestUser3', 'testuser7', 'TESTUSER']) {
      expect(isRankedAccount(candidate({ id: 't', displayName: name, handsPlayed: 500 }))).toBe(false);
    }
  });

  it('does not exclude real names that merely contain "test"', () => {
    for (const name of ['Test', 'Tester', 'Greatest', 'TestUserX', 'MyTestUser']) {
      expect(isRankedAccount(candidate({ id: 'r', displayName: name, handsPlayed: 3 }))).toBe(true);
    }
  });
});

describe('isLeaderboardTestAccount', () => {
  it('matches the reserved TestUser family only', () => {
    expect(isLeaderboardTestAccount('TestUser')).toBe(true);
    expect(isLeaderboardTestAccount(' TestUser12 ')).toBe(true);
    expect(isLeaderboardTestAccount('TestUserette')).toBe(false);
    expect(isLeaderboardTestAccount('Player')).toBe(false);
  });
});

describe('buildLeaderboard', () => {
  const rows = [
    candidate({ id: 'ghost-rich', displayName: 'Player', handsPlayed: 0, lifetimeProfit: 10_000_000 }),
    candidate({ id: 'test-1', displayName: 'TestUser2', handsPlayed: 900, lifetimeProfit: 9_000_000 }),
    candidate({ id: 'real-1', displayName: 'YardKing', handsPlayed: 120, lifetimeProfit: 5_000 }),
    candidate({ id: 'real-2', displayName: 'Tammy', handsPlayed: 40, lifetimeProfit: 3_000 }),
    candidate({ id: 'real-3', displayName: 'Ducktester', handsPlayed: 12, lifetimeProfit: 3_000 }),
    candidate({ id: 'real-4', displayName: 'NewBlood', handsPlayed: 1, lifetimeProfit: -200 }),
    candidate({ id: 'ghost-2', displayName: 'Player', handsPlayed: 0, lifetimeProfit: 0 }),
  ];

  it('ranks only played, non-test accounts, ordered by profit with id tiebreak', () => {
    const board = buildLeaderboard(rows, 'real-4');
    expect(board.entries.map(e => e.id)).toEqual(['real-1', 'real-2', 'real-3', 'real-4']);
    expect(board.entries.map(e => e.rank)).toEqual([1, 2, 3, 4]);
    expect(board.total).toBe(4);
  });

  it('gives the viewer their rank over the filtered set', () => {
    const board = buildLeaderboard(rows, 'real-4');
    expect(board.me).toMatchObject({ id: 'real-4', rank: 4 });
  });

  it('gives a never-played viewer no rank at all', () => {
    const board = buildLeaderboard(rows, 'ghost-rich');
    expect(board.me).toBeNull();
  });

  it('gives a test-account viewer no rank at all', () => {
    const board = buildLeaderboard(rows, 'test-1');
    expect(board.me).toBeNull();
  });

  it('caps entries at LEADERBOARD_LIMIT while total counts every ranked account', () => {
    const many = Array.from({ length: LEADERBOARD_LIMIT + 5 }, (_, i) =>
      candidate({ id: `p-${String(i).padStart(3, '0')}`, displayName: `P${i}`, handsPlayed: 2, lifetimeProfit: 1_000 - i }));
    const board = buildLeaderboard(many, 'p-054');
    expect(board.entries).toHaveLength(LEADERBOARD_LIMIT);
    expect(board.total).toBe(LEADERBOARD_LIMIT + 5);
    expect(board.me).toMatchObject({ id: 'p-054', rank: LEADERBOARD_LIMIT + 5 });
  });

  it('returns an empty board when nobody has played', () => {
    const board = buildLeaderboard([candidate({ id: 'g', handsPlayed: 0 })], 'g');
    expect(board).toEqual({ entries: [], total: 0, me: null });
  });
});

describe('leaderboardTopPercent — percentile over the filtered set', () => {
  it('computes the percentile against the ranked total, not all accounts', () => {
    // The audit case: rank 339 of 823 raw accounts claimed TOP 42%. Over a
    // filtered population the same math must use the filtered total.
    expect(leaderboardTopPercent(1, 4)).toBe(25);
    expect(leaderboardTopPercent(4, 4)).toBe(100);
    expect(leaderboardTopPercent(2, 3)).toBe(67);
  });

  it('returns null for unranked viewers and empty populations', () => {
    expect(leaderboardTopPercent(null, 10)).toBeNull();
    expect(leaderboardTopPercent(undefined, 10)).toBeNull();
    expect(leaderboardTopPercent(0, 10)).toBeNull();
    expect(leaderboardTopPercent(1, 0)).toBeNull();
    expect(leaderboardTopPercent(11, 10)).toBeNull();
  });
});
