// ─── Round 4 (Phase 2) — Fix 7: disconnect expiry, restore, sweeper settle ──
// Real engines, storage mocked to the real contracts:
//   • syncPlayerLeaveDelta is idempotent per leaveId and clears the record
//     only when it still names the table (storage.ts §4a);
//   • clearPlayerActiveTable is conditional (round 2).
// Wallet model under test: funding never debits; a leave credits only the
// unsynced delta (chips − chipsAtHandStart).

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { getBuyInBounds } from '../shared/stakeTiers';
import { storage } from '../server/storage';
import {
  addBadugiConnection, adoptRestoredBadugiOwners, getOrCreateBadugiTable,
  registerRestoredBadugiTable, removeBadugiConnection,
} from '../server/gameEngine';
import {
  addGenericConnection, adoptRestoredGenericOwners, getOrCreateTable,
  registerRestoredGenericTable, removeGenericConnection, sweepIdleGenericTables,
} from '../server/genericEngine';
import { isRecordedSeatHeld, resolveCrossTableGuard } from '../server/rooms';
import { expiryRetryDelayMs, occupantsForTable, planRestoredSeatAdoption, type ActiveTableOccupant } from '../server/restoredSeats';

const EXPIRY_MS = 180_000;
const WALLET = 30_000;

let wallet = WALLET;
let activeRecords = new Map<string, string>();
let settledLeaveIds = new Set<string>();
let occupants: ActiveTableOccupant[] = [];

function mockStorage() {
  wallet = WALLET;
  activeRecords = new Map();
  settledLeaveIds = new Set();
  occupants = [];
  vi.spyOn(storage, 'getOrCreatePlayer').mockImplementation(async () => ({ chipBalance: wallet, activeSubscriptionTier: null } as any));
  vi.spyOn(storage, 'getPlayerProfile').mockImplementation(async () => ({ chipBalance: wallet, activeSubscriptionTier: null } as any));
  vi.spyOn(storage, 'setPlayerActiveTable').mockImplementation(async (id, tableId) => { activeRecords.set(id, tableId); });
  vi.spyOn(storage, 'clearPlayerActiveTable').mockImplementation(async (id, expected) => {
    if (activeRecords.get(id) !== expected) return false;
    activeRecords.delete(id);
    return true;
  });
  vi.spyOn(storage, 'getPlayerActiveTable').mockImplementation(async (id) => activeRecords.get(id) ?? null);
  vi.spyOn(storage, 'syncPlayerChips').mockImplementation(async (_id, delta) => { wallet += delta; });
  vi.spyOn(storage, 'syncPlayerLeaveDelta').mockImplementation(async (id, gameId, leaveId, delta) => {
    if (!settledLeaveIds.has(leaveId)) { settledLeaveIds.add(leaveId); wallet += delta; }
    if (activeRecords.get(id) === gameId) activeRecords.delete(id);
  });
  vi.spyOn(storage, 'getActiveTableOccupants').mockImplementation(async () => occupants);
  vi.spyOn(storage, 'claimFreeTableRebuy').mockImplementation(async () => ({ granted: false, chipBalance: wallet } as any));
  vi.spyOn(storage, 'grantTableChipLoan').mockImplementation(async () => ({ success: false, error: 'not_broke' } as any));
}

const makeSocket = () => ({ readyState: 1, send: vi.fn(), close: vi.fn() } as unknown as WebSocket);
const suffix = () => Math.random().toString(36).slice(2, 8);
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
const chipsOf = (table: any, seat: string): number => table.state.players.find((p: any) => p.id === seat)?.chips;
function bumpChips(table: any, seat: string, by: number) {
  table.state = { ...table.state, players: table.state.players.map((p: any) => (p.id === seat ? { ...p, chips: p.chips + by } : p)) };
}
const leaveCallsFor = (id: string) => vi.mocked(storage.syncPlayerLeaveDelta).mock.calls.filter(c => c[0] === id);

async function joinGeneric(tableId: string, identityId: string, sessionId: string) {
  const table: any = getOrCreateTable('flushed_up', tableId, true, false, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' });
  const { minBuyin } = getBuyInBounds(table.state.minBet);
  const seat = await addGenericConnection(tableId, 'flushed_up', sessionId, makeSocket(), 'Tester', true, false,
    identityId, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' }, minBuyin * 2);
  return { table, seat };
}

async function joinBadugi(tableId: string, identityId: string, sessionId: string) {
  const table: any = getOrCreateBadugiTable(tableId, true, false, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' });
  const { minBuyin } = getBuyInBounds(table.state.minBet);
  const seat = await addBadugiConnection(tableId, sessionId, makeSocket(), 'Tester', true, false,
    identityId, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' }, minBuyin * 2);
  return { table, seat };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Fix 7 — pure restore planning', () => {
  const occ = (o: Partial<ActiveTableOccupant> = {}): ActiveTableOccupant =>
    ({ playerId: 'u1', tableId: 'T', seatId: 'p1', modeId: 'flushed_up', chipBalance: 5000, ...o });

  it('adopts a human seat; clamps the stack to the wallet', () => {
    expect(planRestoredSeatAdoption([{ id: 'p1', presence: 'human', chips: 3000 }], [occ()]).adopt)
      .toEqual([{ seat: 'p1', identityId: 'u1', stack: 3000, bankroll: 2000, clamped: false }]);
    expect(planRestoredSeatAdoption([{ id: 'p1', presence: 'human', chips: 3000 }], [occ({ chipBalance: 1200 })]).adopt[0])
      .toMatchObject({ stack: 1200, bankroll: 0, clamped: true });
    expect(planRestoredSeatAdoption([{ id: 'p1', presence: 'human', chips: 3000 }], [occ({ chipBalance: -50 })]).adopt[0])
      .toMatchObject({ stack: 0, bankroll: 0, clamped: true });
  });

  it('never adopts bot / reserved / open / missing / contested seats', () => {
    const players = [
      { id: 'p1', presence: 'bot', chips: 100 }, { id: 'p2', presence: 'reserved', chips: 100 },
      { id: 'p3', presence: 'open', chips: 100 }, { id: 'p4', presence: 'human', chips: 100 },
    ];
    const { adopt, stale } = planRestoredSeatAdoption(players, [
      occ({ playerId: 'a', seatId: 'p1' }), occ({ playerId: 'b', seatId: 'p2' }), occ({ playerId: 'c', seatId: 'p3' }),
      occ({ playerId: 'd', seatId: 'p9' }), occ({ playerId: 'e', seatId: null }),
      occ({ playerId: 'f', seatId: 'p4' }), occ({ playerId: 'g', seatId: 'p4' }),
    ]);
    expect(adopt).toEqual([]);
    expect(stale.map(s => s.playerId).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });

  it('retry schedule: 30 s doubling, capped at 5 min', () => {
    expect(expiryRetryDelayMs(0)).toBe(30_000);
    expect(expiryRetryDelayMs(1)).toBe(60_000);
    expect(expiryRetryDelayMs(10)).toBe(300_000);
  });

  it('occupantsForTable: same table, same mode or no recorded mode', () => {
    const rows: ActiveTableOccupant[] = [
      occ({ playerId: 'a', tableId: 'T', modeId: 'flushed_up' }),
      occ({ playerId: 'b', tableId: 'T', modeId: null }),
      occ({ playerId: 'c', tableId: 'T', modeId: 'box_chevy' }),
      occ({ playerId: 'd', tableId: 'U', modeId: 'flushed_up' }),
    ];
    expect(occupantsForTable(rows, 'T', 'flushed_up').map(r => r.playerId)).toEqual(['a', 'b']);
  });
});

describe('Fix 7 — disconnect expiry settles through the leave contract', () => {
  it('generic: expiry credits the unsynced delta exactly once, then frees the seat', async () => {
    vi.useFakeTimers(); mockStorage();
    const A = `fu-r4-exp-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    const { table, seat } = await joinGeneric(A, id, s);
    expect(seat).toBe('p1');
    bumpChips(table, 'p1', 500);
    await removeGenericConnection(A, s, false);
    expect(leaveCallsFor(id)).toHaveLength(0);
    expect(isRecordedSeatHeld(id, A)).toBe(true);

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(leaveCallsFor(id)[0]).toEqual([id, A, expect.any(String), 500]);
    expect(wallet).toBe(WALLET + 500);
    expect(activeRecords.has(id)).toBe(false);
    expect(isRecordedSeatHeld(id, A)).toBe(false);

    await vi.advanceTimersByTimeAsync(EXPIRY_MS * 3); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
  });

  it('generic: a failed expiry settlement keeps the seat, retries with the SAME leaveId, credits once', async () => {
    vi.useFakeTimers(); mockStorage();
    const A = `fu-r4-retry-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    const { table } = await joinGeneric(A, id, s);
    bumpChips(table, 'p1', 400);
    vi.mocked(storage.syncPlayerLeaveDelta).mockRejectedValueOnce(new Error('db down'));
    await removeGenericConnection(A, s, false);

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(wallet).toBe(WALLET);
    expect(isRecordedSeatHeld(id, A)).toBe(true);   // still owned
    expect(activeRecords.get(id)).toBe(A);

    await vi.advanceTimersByTimeAsync(expiryRetryDelayMs(0) + 1); await flush();
    const calls = leaveCallsFor(id);
    expect(calls).toHaveLength(2);
    expect(calls[1][2]).toBe(calls[0][2]);           // same idempotency key
    expect(wallet).toBe(WALLET + 400);
    expect(isRecordedSeatHeld(id, A)).toBe(false);
  });

  it('generic: reconnecting inside the window cancels the expiry — nothing settles', async () => {
    vi.useFakeTimers(); mockStorage();
    const A = `fu-r4-back-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    await joinGeneric(A, id, s);
    await removeGenericConnection(A, s, false);
    await vi.advanceTimersByTimeAsync(EXPIRY_MS / 2);
    expect((await joinGeneric(A, id, s)).seat).toBe('p1');

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(0);
    expect(isRecordedSeatHeld(id, A)).toBe(true);
  });

  it('badugi: expiry credits the unsynced delta exactly once, then frees the seat', async () => {
    vi.useFakeTimers(); mockStorage();
    const A = `badugi-r4-exp-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    const { table, seat } = await joinBadugi(A, id, s);
    expect(seat).toBe('p1');
    bumpChips(table, 'p1', -300);                    // a loss must settle too
    await removeBadugiConnection(A, s, false);

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(leaveCallsFor(id)[0]).toEqual([id, A, expect.any(String), -300]);
    expect(wallet).toBe(WALLET - 300);
    expect(isRecordedSeatHeld(id, A)).toBe(false);

    await vi.advanceTimersByTimeAsync(EXPIRY_MS * 3); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
  });
});

describe('Fix 7 — restore rebuilds owners', () => {
  async function restoredGenericFrom(stackOwnerWallet: number) {
    const src = `fu-r4-src-${suffix()}`;
    const { table: srcTable } = await joinGeneric(src, `identity-src-${src}`, `session-src-${src}`);
    const stack = chipsOf(srcTable, 'p1');
    const R = `fu-r4-restored-${suffix()}`, id = `identity-${R}`;
    const key = registerRestoredGenericTable('flushed_up', R, structuredClone(srcTable.state), 7)!;
    activeRecords.set(id, R);
    occupants = [{ playerId: id, tableId: R, seatId: 'p1', modeId: 'flushed_up', chipBalance: stackOwnerWallet }];
    await adoptRestoredGenericOwners([key]);
    return { R, id, key, stack };
  }

  it('generic: a restored seat is owned, blocks the guard, and expires into a zero-delta settlement', async () => {
    vi.useFakeTimers(); mockStorage();
    const { R, id } = await restoredGenericFrom(WALLET);
    expect(isRecordedSeatHeld(id, R)).toBe(true);
    expect(await resolveCrossTableGuard(id, `elsewhere-${suffix()}`)).toEqual({ action: 'reject' });

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(leaveCallsFor(id)[0]).toEqual([id, R, expect.any(String), 0]);
    expect(wallet).toBe(WALLET);
    expect(activeRecords.has(id)).toBe(false);
    expect(isRecordedSeatHeld(id, R)).toBe(false);
  });

  it('generic: the returning owner reclaims the SAME seat with the restored stack — no re-funding, no expiry', async () => {
    vi.useFakeTimers(); mockStorage();
    const { R, id, stack } = await restoredGenericFrom(WALLET);
    vi.mocked(storage.getOrCreatePlayer).mockClear();
    vi.mocked(storage.setPlayerActiveTable).mockClear();

    const back = `session-back-${R}`;
    const { table, seat } = await joinGeneric(R, id, back);
    expect(seat).toBe('p1');
    expect(chipsOf(table, 'p1')).toBe(stack);
    expect(storage.getOrCreatePlayer).not.toHaveBeenCalled();     // funding skipped: already funded by its stack
    expect(storage.setPlayerActiveTable).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(0);                    // reclaim cancelled the restore expiry

    bumpChips(table, 'p1', 250);
    await removeGenericConnection(R, back, true);
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(leaveCallsFor(id)[0]).toEqual([id, R, expect.any(String), 250]);
    expect(wallet).toBe(WALLET + 250);
  });

  it('generic: a restored stack larger than the wallet is clamped to it', async () => {
    vi.useFakeTimers(); mockStorage();
    const { key } = await restoredGenericFrom(100);
    const R = key.slice(key.indexOf(':') + 1);
    const { table } = await joinGeneric(R, `identity-${R}`, `session-back-${R}`);
    expect(chipsOf(table, 'p1')).toBe(100);
  });

  it('generic: a record naming a seat that is not a restored human seat is cleared, not adopted', async () => {
    vi.useFakeTimers(); mockStorage();
    const src = `fu-r4-src-${suffix()}`;
    const { table: srcTable } = await joinGeneric(src, `identity-src-${src}`, `session-src-${src}`);
    const R = `fu-r4-stale-${suffix()}`, id = `identity-${R}`;
    const key = registerRestoredGenericTable('flushed_up', R, structuredClone(srcTable.state), 7)!;
    activeRecords.set(id, R);
    occupants = [{ playerId: id, tableId: R, seatId: 'p9', modeId: 'flushed_up', chipBalance: WALLET }];
    await adoptRestoredGenericOwners([key]);
    expect(isRecordedSeatHeld(id, R)).toBe(false);
    expect(storage.clearPlayerActiveTable).toHaveBeenCalledWith(id, R);
    expect(activeRecords.has(id)).toBe(false);
  });

  it('badugi: a restored seat is owned, blocks the guard, and expires into settlement', async () => {
    vi.useFakeTimers(); mockStorage();
    const src = `badugi-r4-src-${suffix()}`;
    const { table: srcTable } = await joinBadugi(src, `identity-src-${src}`, `session-src-${src}`);
    const R = `badugi-r4-restored-${suffix()}`, id = `identity-${R}`;
    registerRestoredBadugiTable(R, structuredClone(srcTable.state), 3);
    activeRecords.set(id, R);
    occupants = [{ playerId: id, tableId: R, seatId: 'p1', modeId: 'badugi', chipBalance: WALLET }];
    await adoptRestoredBadugiOwners([R]);
    expect(isRecordedSeatHeld(id, R)).toBe(true);
    expect(await resolveCrossTableGuard(id, `elsewhere-${suffix()}`)).toEqual({ action: 'reject' });

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(leaveCallsFor(id)[0]).toEqual([id, R, expect.any(String), 0]);
    expect(isRecordedSeatHeld(id, R)).toBe(false);
  });
});

describe('Fix 7 — the idle sweeper settles before it deletes', () => {
  it('settles every owned seat once, then drops the table; the cancelled expiry never double-settles', async () => {
    vi.useFakeTimers(); mockStorage();
    const A = `fu-r4-sweep-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    const { table } = await joinGeneric(A, id, s);
    bumpChips(table, 'p1', 300);
    await removeGenericConnection(A, s, false);

    const swept = await sweepIdleGenericTables(Date.now() + 31 * 60_000); await flush();
    expect(swept.some(k => k.endsWith(A))).toBe(true);
    expect(leaveCallsFor(id)).toHaveLength(1);
    expect(leaveCallsFor(id)[0]).toEqual([id, A, expect.any(String), 300]);
    expect(wallet).toBe(WALLET + 300);

    await vi.advanceTimersByTimeAsync(EXPIRY_MS + 1); await flush();
    expect(leaveCallsFor(id)).toHaveLength(1);
  });

  it('keeps a table whose seat fails to settle, and settles it on the next pass (credited once)', async () => {
    vi.useFakeTimers(); mockStorage();
    const A = `fu-r4-sweepfail-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    const { table } = await joinGeneric(A, id, s);
    bumpChips(table, 'p1', 200);
    await removeGenericConnection(A, s, false);
    vi.mocked(storage.syncPlayerLeaveDelta).mockRejectedValueOnce(new Error('db down'));

    const first = await sweepIdleGenericTables(Date.now() + 31 * 60_000); await flush();
    expect(first.some(k => k.endsWith(A))).toBe(false);
    expect(isRecordedSeatHeld(id, A)).toBe(true);

    const second = await sweepIdleGenericTables(Date.now() + 62 * 60_000); await flush();
    expect(second.some(k => k.endsWith(A))).toBe(true);
    const calls = leaveCallsFor(id);
    expect(calls).toHaveLength(2);
    expect(calls[1][2]).toBe(calls[0][2]);
    expect(wallet).toBe(WALLET + 200);
  });
});
