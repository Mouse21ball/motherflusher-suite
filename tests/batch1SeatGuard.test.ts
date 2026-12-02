// ─── Batch 1 (Phase 2) — stale seat record / cross-table guard ──────────────
// Coverage for the seat-guard lockout investigated in the Dec 1 audit: a
// player whose persisted activeTableId record outlived their seat was
// bounced from every other table with "Already seated at another table".
//
// The record's lifecycle (verified against server/storage.ts):
//   • set on seating (storage.setPlayerActiveTable, from the engines'
//     funding paths);
//   • cleared ATOMICALLY inside syncPlayerLeaveDelta's transaction — only
//     when the record still points at the table being left — so a failed
//     leave keeps both the chips and the record, retryable;
//   • cleared unconditionally (fire-and-forget, errors swallowed) by the
//     RECONNECT_EXPIRED timer after a disconnect.
// The engines therefore must NOT call clearPlayerActiveTable themselves
// (see also tableWalletAccounting's "failed atomic leave" contract).
// Residual staleness — a failed fire-and-forget clear, a process death
// mid-settlement — is handled by the rooms.ts guard, which now verifies
// the recorded seat is actually held before rejecting a join:
//
// (a) intentional leave settles the record via the atomic sync, with no
//     separate engine-side clear; a failed leave keeps seat AND record;
//     a plain disconnect clears nothing (seat reserved for reconnect).
// (b) isRecordedSeatHeld (the guard's check) is true only while the
//     identity is actually in an engine seat map at that table.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { getBuyInBounds } from '../shared/stakeTiers';
import { storage } from '../server/storage';
import {
  addBadugiConnection,
  getOrCreateBadugiTable,
  removeBadugiConnection,
} from '../server/gameEngine';
import {
  addGenericConnection,
  getOrCreateTable,
  removeGenericConnection,
} from '../server/genericEngine';
import { isRecordedSeatHeld } from '../server/rooms';

let wallet = 30_000;
let activeRecords: Map<string, string>;

function mockStorage() {
  activeRecords = new Map();
  vi.spyOn(storage, 'getOrCreatePlayer').mockImplementation(async () => ({
    chipBalance: wallet,
    activeSubscriptionTier: null,
  } as any));
  vi.spyOn(storage, 'getPlayerProfile').mockImplementation(async () => ({
    chipBalance: wallet,
    activeSubscriptionTier: null,
  } as any));
  vi.spyOn(storage, 'setPlayerActiveTable').mockImplementation(async (id, tableId) => {
    activeRecords.set(id, tableId);
  });
  // Faithful to the round-2 contract: clears only when the record still names expectedTableId.
  vi.spyOn(storage, 'clearPlayerActiveTable').mockImplementation(async (id, expectedTableId) => {
    if (activeRecords.get(id) !== expectedTableId) return false;
    activeRecords.delete(id);
    return true;
  });
  vi.spyOn(storage, 'getPlayerActiveTable').mockImplementation(async (id) => activeRecords.get(id) ?? null);
  vi.spyOn(storage, 'syncPlayerChips').mockImplementation(async (_id, delta) => {
    wallet += delta;
  });
  // Faithful to the real storage contract: the atomic leave transaction
  // clears the record only when it still points at the table being left.
  vi.spyOn(storage, 'syncPlayerLeaveDelta').mockImplementation(async (id, gameId) => {
    if (activeRecords.get(id) === gameId) activeRecords.delete(id);
  });
  vi.spyOn(storage, 'claimFreeTableRebuy').mockImplementation(async () => ({
    granted: false,
    chipBalance: wallet,
  } as any));
  vi.spyOn(storage, 'grantTableChipLoan').mockImplementation(async () => ({
    success: false,
    error: 'not_broke',
  } as any));
}

function makeSocket() {
  return { readyState: 1, send: vi.fn(), close: vi.fn() } as unknown as WebSocket;
}

const suffix = () => Math.random().toString(36).slice(2, 8);

async function joinGeneric(tableId: string, identityId: string, sessionId: string) {
  const table: any = getOrCreateTable('flushed_up', tableId, true, false, {
    maxPlayers: 5, botsEnabled: false, stakeTier: 'low',
  });
  const { minBuyin } = getBuyInBounds(table.state.minBet);
  const seat = await addGenericConnection(
    tableId, 'flushed_up', sessionId, makeSocket(), 'Tester', true, false,
    identityId, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' }, minBuyin * 2,
  );
  return { table, seat };
}

async function joinBadugi(tableId: string, identityId: string, sessionId: string) {
  const table: any = getOrCreateBadugiTable(tableId, true, false, {
    maxPlayers: 5, botsEnabled: false, stakeTier: 'low',
  });
  const { minBuyin } = getBuyInBounds(table.state.minBet);
  const seat = await addBadugiConnection(
    tableId, sessionId, makeSocket(), 'Tester', true, false,
    identityId, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' }, minBuyin * 2,
  );
  return { table, seat };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Batch 1 — the active-table record settles with the leave', () => {
  it('generic modes (flushed_up): intentional leave clears the record via the atomic sync, no separate engine clear', async () => {
    wallet = 30_000;
    mockStorage();
    const tableId = `fu-batch1-${suffix()}`;
    const identityId = `identity-${tableId}`;
    const sessionId = `session-${tableId}`;
    const { seat } = await joinGeneric(tableId, identityId, sessionId);
    expect(seat).toBe('p1');
    expect(activeRecords.get(identityId)).toBe(tableId);
    expect(storage.setPlayerActiveTable).toHaveBeenCalledWith(identityId, tableId, 'p1', 'flushed_up');

    await removeGenericConnection(tableId, sessionId, true);

    expect(storage.syncPlayerLeaveDelta).toHaveBeenCalledWith(identityId, tableId, expect.any(String), expect.any(Number));
    expect(activeRecords.has(identityId)).toBe(false);
    // The clear belongs to the storage transaction — the engine must not
    // ALSO clear (an unconditional engine clear could wipe a fresh record
    // for another table and would fire even when the leave failed).
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
  });

  it('badugi: intentional leave clears the record via the atomic sync, no separate engine clear', async () => {
    wallet = 30_000;
    mockStorage();
    const tableId = `badugi-batch1-${suffix()}`;
    const identityId = `identity-${tableId}`;
    const sessionId = `session-${tableId}`;
    const { seat } = await joinBadugi(tableId, identityId, sessionId);
    expect(seat).toBe('p1');
    expect(activeRecords.get(identityId)).toBe(tableId);

    await removeBadugiConnection(tableId, sessionId, true);

    expect(storage.syncPlayerLeaveDelta).toHaveBeenCalledWith(identityId, tableId, expect.any(String), expect.any(Number));
    expect(activeRecords.has(identityId)).toBe(false);
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
  });

  it('a failed leave keeps the seat AND the record, and the retry settles both', async () => {
    wallet = 30_000;
    mockStorage();
    const tableId = `fu-batch1-fail-${suffix()}`;
    const identityId = `identity-${tableId}`;
    const sessionId = `session-${tableId}`;
    await joinGeneric(tableId, identityId, sessionId);
    expect(activeRecords.get(identityId)).toBe(tableId);

    vi.mocked(storage.syncPlayerLeaveDelta).mockRejectedValueOnce(new Error('atomic leave transaction failed'));
    await expect(removeGenericConnection(tableId, sessionId, true)).rejects.toThrow('atomic leave transaction failed');
    expect(activeRecords.get(identityId)).toBe(tableId);
    expect(isRecordedSeatHeld(identityId, tableId)).toBe(true);
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();

    await removeGenericConnection(tableId, sessionId, true);
    expect(activeRecords.has(identityId)).toBe(false);
    expect(isRecordedSeatHeld(identityId, tableId)).toBe(false);
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
  });

  it('a plain disconnect does NOT clear the record (seat reserved for reconnect)', async () => {
    wallet = 30_000;
    mockStorage();
    const tableId = `fu-batch1-dc-${suffix()}`;
    const identityId = `identity-${tableId}`;
    const sessionId = `session-${tableId}`;
    const { seat } = await joinGeneric(tableId, identityId, sessionId);
    expect(seat).toBe('p1');

    await removeGenericConnection(tableId, sessionId, false);

    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
    expect(activeRecords.get(identityId)).toBe(tableId);
    // …and the seat still counts as held during the reconnect window, so
    // the guard correctly keeps rejecting joins elsewhere until expiry.
    expect(isRecordedSeatHeld(identityId, tableId)).toBe(true);
  });
});

describe('Batch 1 — guard held-seat verification (isRecordedSeatHeld)', () => {
  it('held while seated at a generic table, released after an intentional leave', async () => {
    wallet = 30_000;
    mockStorage();
    const tableId = `fu-batch1-guard-${suffix()}`;
    const identityId = `identity-${tableId}`;
    const sessionId = `session-${tableId}`;
    await joinGeneric(tableId, identityId, sessionId);

    // While actually seated: a join elsewhere must still be rejected.
    expect(isRecordedSeatHeld(identityId, tableId)).toBe(true);
    expect(isRecordedSeatHeld(identityId, 'some-other-table')).toBe(false);
    expect(isRecordedSeatHeld('someone-else', tableId)).toBe(false);

    await removeGenericConnection(tableId, sessionId, true);

    // After the leave the seat is gone: even if a stale DB record survived,
    // the guard must allow the next join instead of bouncing the player.
    expect(isRecordedSeatHeld(identityId, tableId)).toBe(false);
  });

  it('held while seated at a badugi table, released after an intentional leave', async () => {
    wallet = 30_000;
    mockStorage();
    const tableId = `badugi-batch1-guard-${suffix()}`;
    const identityId = `identity-${tableId}`;
    const sessionId = `session-${tableId}`;
    await joinBadugi(tableId, identityId, sessionId);

    expect(isRecordedSeatHeld(identityId, tableId)).toBe(true);

    await removeBadugiConnection(tableId, sessionId, true);

    expect(isRecordedSeatHeld(identityId, tableId)).toBe(false);
  });
});
