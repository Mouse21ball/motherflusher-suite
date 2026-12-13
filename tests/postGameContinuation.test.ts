import { describe, expect, it } from 'vitest';
import {
  pickAnotherTable, findAnotherTableUrl, shouldShowPostGame,
  type LiveTableEntryLike,
} from '../client/src/lib/postGame';

const table = (over: Partial<LiveTableEntryLike>): LiveTableEntryLike => ({
  tableId: 'AAAAAA', modeId: 'badugi', phase: 'WAITING',
  humanCount: 2, botCount: 1, maxPlayers: 5, isInviteOnly: false, ...over,
});

describe('pickAnotherTable', () => {
  it('picks the most-populated joinable table for the mode', () => {
    const pick = pickAnotherTable([
      table({ tableId: 'LOW111', humanCount: 1 }),
      table({ tableId: 'HIGH22', humanCount: 4 }),
      table({ tableId: 'MID333', humanCount: 3 }),
    ], 'badugi', 'CURRNT');
    expect(pick?.tableId).toBe('HIGH22');
  });

  it('never re-seats the player at their current table', () => {
    const pick = pickAnotherTable([
      table({ tableId: 'CURRNT', humanCount: 4 }),
      table({ tableId: 'OTHER1', humanCount: 1 }),
    ], 'badugi', 'CURRNT');
    expect(pick?.tableId).toBe('OTHER1');
  });

  it('excludes other modes, mid-hand, full, empty and invite-only tables', () => {
    const pick = pickAnotherTable([
      table({ tableId: 'MODE22', modeId: 'flushed_up', humanCount: 4 }),
      table({ tableId: 'PHASE3', phase: 'BET_1', humanCount: 4 }),
      table({ tableId: 'FULL44', humanCount: 5 }),
      table({ tableId: 'EMPTY5', humanCount: 0 }),
      table({ tableId: 'INVIT6', humanCount: 4, isInviteOnly: true }),
    ], 'badugi', 'CURRNT');
    expect(pick).toBeNull();
  });
});

describe('findAnotherTableUrl', () => {
  it('routes to the matched table on the mode path', async () => {
    const result = await findAnotherTableUrl('flushed_up', 'CURRNT',
      async () => [table({ tableId: 'NEXT22', modeId: 'flushed_up', humanCount: 3, botCount: 2 })],
      () => 'FRESH1');
    expect(result).toMatchObject({ url: '/flushedup?t=NEXT22', matched: true, humanCount: 3, botCount: 2 });
  });

  it('falls back to a fresh qp table when nothing is joinable', async () => {
    const result = await findAnotherTableUrl('box_chevy', 'CURRNT',
      async () => [], () => 'FRESH1');
    expect(result).toMatchObject({ url: '/box-chevy?t=FRESH1&qp=1', matched: false });
  });

  it('falls back to a fresh qp table when the feed fetch fails', async () => {
    const result = await findAnotherTableUrl('badugi', 'CURRNT',
      async () => { throw new Error('down'); }, () => 'FRESH1');
    expect(result).toMatchObject({ url: '/badugi?t=FRESH1&qp=1', matched: false });
  });
});

describe('shouldShowPostGame', () => {
  it('shows during settlement for an unanswered hand', () => {
    expect(shouldShowPostGame(true, 7, null)).toBe(true);
    expect(shouldShowPostGame(true, 8, 7)).toBe(true);
  });

  it('hides after PLAY AGAIN answers that hand, and outside settlement', () => {
    expect(shouldShowPostGame(true, 7, 7)).toBe(false);
    expect(shouldShowPostGame(false, 7, null)).toBe(false);
  });

  it('shows when the hand key is unknown (pre-settlement payloads)', () => {
    expect(shouldShowPostGame(true, undefined, null)).toBe(true);
    expect(shouldShowPostGame(true, null, 'race-1')).toBe(true);
  });
});
