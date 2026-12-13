import { describe, expect, it, vi } from 'vitest';
import {
  MATCHMAKING_IDLE, matchmakingReducer, matchmakingBusy, resolveMatchmaking,
  pickModeTable, pickQuickJoinTable, readLastMode, recordLastMode, seatedModeId,
  type MatchmakingState, type MatchmakingTableLike,
} from '../client/src/lib/matchmaking';
import { FUNNEL_EVENT_TYPES } from '../shared/analytics';

const table = (over: Partial<MatchmakingTableLike>): MatchmakingTableLike => ({
  tableId: 'T1', modeId: 'badugi', phase: 'WAITING', humanCount: 2, botCount: 1,
  maxPlayers: 5, isInviteOnly: false, ...over,
});

describe('matchmaking state machine', () => {
  const start = (attempt = 1) =>
    matchmakingReducer(MATCHMAKING_IDLE, { type: 'start', attempt, mode: 'badugi', watching: false });

  it('searching → matched → cancel returns to idle', () => {
    const searching = start();
    expect(searching.stage).toBe('searching');
    const matched = matchmakingReducer(searching, {
      type: 'matched', attempt: 1, tableId: 'T1', humanCount: 2, botCount: 1, url: '/badugi?t=T1',
    });
    expect(matched).toMatchObject({ stage: 'matched', humanCount: 2, botCount: 1 });
    expect(matchmakingReducer(matched, { type: 'cancel' })).toEqual({ stage: 'idle' });
  });

  it('searching → created (bot table) and searching → failed → fresh', () => {
    const created = matchmakingReducer(start(), { type: 'created', attempt: 1, tableId: 'NEW1', url: '/badugi?t=NEW1&qp=1' });
    expect(created.stage).toBe('created');
    const failed = matchmakingReducer(start(), { type: 'failed', attempt: 1, reason: 'timeout' });
    expect(failed).toMatchObject({ stage: 'failed', reason: 'timeout' });
    const fresh = matchmakingReducer(failed, { type: 'created', attempt: 1, tableId: 'NEW2', url: '/badugi?t=NEW2&qp=1' });
    expect(fresh.stage).toBe('created');
  });

  it('stale attempt resolutions cannot resurrect a cancelled attempt', () => {
    const searching = start(1);
    const cancelled = matchmakingReducer(searching, { type: 'cancel' });
    expect(matchmakingReducer(cancelled, {
      type: 'matched', attempt: 1, tableId: 'T1', humanCount: 2, botCount: 0, url: '/badugi?t=T1',
    })).toEqual({ stage: 'idle' });
    // A newer attempt ignores the old attempt's late failure.
    const second = matchmakingReducer(cancelled, { type: 'start', attempt: 2, mode: 'box_chevy', watching: false });
    expect(matchmakingReducer(second, { type: 'failed', attempt: 1, reason: 'error' })).toBe(second);
  });

  it('double-tap guard: start is ignored while busy, allowed from failed', () => {
    const searching = start();
    expect(matchmakingBusy(searching)).toBe(true);
    expect(matchmakingReducer(searching, { type: 'start', attempt: 2, mode: 'box_chevy', watching: false })).toBe(searching);
    const failed = matchmakingReducer(searching, { type: 'failed', attempt: 1, reason: 'error' });
    expect(matchmakingBusy(failed)).toBe(false);
    expect(matchmakingReducer(failed, { type: 'start', attempt: 2, mode: 'badugi', watching: false }).stage).toBe('searching');
  });
});

describe('table selection', () => {
  const tables = [
    table({ tableId: 'B1', modeId: 'badugi', humanCount: 3 }),
    table({ tableId: 'F1', modeId: 'flushed_up', humanCount: 4 }),
    table({ tableId: 'X1', modeId: 'box_chevy', humanCount: 1 }),
    table({ tableId: 'LL1', modeId: 'ladyluck', humanCount: 4 }),
    table({ tableId: 'FULL', modeId: 'badugi', humanCount: 5 }),
    table({ tableId: 'PRIV', modeId: 'badugi', humanCount: 4, isInviteOnly: true }),
    table({ tableId: 'LIVE', modeId: 'badugi', humanCount: 4, phase: 'BET_1' }),
  ];

  it('pickModeTable takes the most-populated joinable table for the mode', () => {
    expect(pickModeTable(tables, 'badugi')?.tableId).toBe('B1');
    expect(pickModeTable(tables, 'box_chevy')?.tableId).toBe('X1');
    // Watching may join a hand in progress and a full table (rail seat).
    expect(pickModeTable(tables, 'badugi', true)?.tableId).toBe('FULL');
  });

  it('first-ever SIT DOWN keeps most-populated across seated modes (D-02 untouched)', () => {
    expect(pickQuickJoinTable(tables, null)?.tableId).toBe('F1');
  });

  it('returning SIT DOWN targets the last mode, never another game', () => {
    expect(pickQuickJoinTable(tables, 'box_chevy')?.tableId).toBe('X1');
    expect(pickQuickJoinTable([table({ modeId: 'flushed_up', humanCount: 4 })], 'badugi')).toBeNull();
  });
});

describe('last-mode memory', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  };

  it('round-trips seated modes and normalizes card ids', () => {
    const s = mem();
    expect(readLastMode(s)).toBeNull();
    recordLastMode('flushedup', s);
    expect(readLastMode(s)).toBe('flushed_up');
    recordLastMode('box-chevy', s);
    expect(readLastMode(s)).toBe('box_chevy');
  });

  it('never records Lady Luck or junk (SIT DOWN is seated modes only)', () => {
    const s = mem();
    recordLastMode('ladyluck', s);
    recordLastMode('poker', s);
    expect(readLastMode(s)).toBeNull();
    expect(seatedModeId('ladyluck')).toBeNull();
  });
});

describe('resolveMatchmaking', () => {
  it('matched when a joinable table exists, created when none does', async () => {
    await expect(resolveMatchmaking('badugi', false, async () => [table({})]))
      .resolves.toMatchObject({ kind: 'matched' });
    await expect(resolveMatchmaking('badugi', false, async () => []))
      .resolves.toEqual({ kind: 'created' });
  });

  it('lookup error is a failure, not a silent fresh table', async () => {
    await expect(resolveMatchmaking('badugi', false, async () => { throw new Error('tables 500'); }))
      .resolves.toEqual({ kind: 'failed', reason: 'error' });
  });

  it('timeout aborts the lookup and reports timeout', async () => {
    vi.useFakeTimers();
    try {
      const pending = resolveMatchmaking('badugi', false,
        (signal) => new Promise<MatchmakingTableLike[]>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
        { timeoutMs: 8000 });
      await vi.advanceTimersByTimeAsync(8000);
      await expect(pending).resolves.toEqual({ kind: 'failed', reason: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('caller cancel reports cancelled (no failure card, no seat)', async () => {
    const caller = new AbortController();
    const pending = resolveMatchmaking('badugi', false,
      (signal) => new Promise<MatchmakingTableLike[]>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
      { signal: caller.signal });
    caller.abort();
    await expect(pending).resolves.toEqual({ kind: 'cancelled' });
  });
});

describe('telemetry', () => {
  it('cancel/failed events are in the shared analytics enum', () => {
    expect(FUNNEL_EVENT_TYPES).toContain('matchmaking_cancelled');
    expect(FUNNEL_EVENT_TYPES).toContain('matchmaking_failed');
    // Existing events untouched (native 1.10 additive contract).
    expect(FUNNEL_EVENT_TYPES).toContain('matchmaking_matched');
    expect(FUNNEL_EVENT_TYPES).toContain('matchmaking_created');
  });
});

// Type-level guard: overlay states carry everything the UI renders.
const _states: MatchmakingState[] = [MATCHMAKING_IDLE];
void _states;
