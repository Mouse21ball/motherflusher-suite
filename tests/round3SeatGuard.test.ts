// ─── Round 3 (Phase 2) — cross-table seat guard, production decision path ───
// Drives resolveCrossTableGuard — the exact function the rooms.ts join handler
// calls — against REAL engine seat maps (generic + Badugi), with storage
// mocked to the real conditional-clear contract.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { getBuyInBounds } from '../shared/stakeTiers';
import { storage } from '../server/storage';
import { addBadugiConnection, getOrCreateBadugiTable } from '../server/gameEngine';
import { addGenericConnection, getOrCreateTable, removeGenericConnection } from '../server/genericEngine';
import { resolveCrossTableGuard } from '../server/rooms';


let wallet = 30_000;
let activeRecords: Map<string, string>;

function mockStorage() {
  activeRecords = new Map();
  vi.spyOn(storage, 'getOrCreatePlayer').mockImplementation(async () => ({ chipBalance: wallet, activeSubscriptionTier: null } as any));
  vi.spyOn(storage, 'getPlayerProfile').mockImplementation(async () => ({ chipBalance: wallet, activeSubscriptionTier: null } as any));
  vi.spyOn(storage, 'setPlayerActiveTable').mockImplementation(async (id, tableId) => { activeRecords.set(id, tableId); });
  vi.spyOn(storage, 'clearPlayerActiveTable').mockImplementation(async (id, expectedTableId) => {
    if (activeRecords.get(id) !== expectedTableId) return false;
    activeRecords.delete(id);
    return true;
  });
  vi.spyOn(storage, 'getPlayerActiveTable').mockImplementation(async (id) => activeRecords.get(id) ?? null);
  vi.spyOn(storage, 'syncPlayerChips').mockImplementation(async (_id, delta) => { wallet += delta; });
  vi.spyOn(storage, 'syncPlayerLeaveDelta').mockImplementation(async (id, gameId) => {
    if (activeRecords.get(id) === gameId) activeRecords.delete(id);
  });
  vi.spyOn(storage, 'claimFreeTableRebuy').mockImplementation(async () => ({ granted: false, chipBalance: wallet } as any));
  vi.spyOn(storage, 'grantTableChipLoan').mockImplementation(async () => ({ success: false, error: 'not_broke' } as any));
}

const makeSocket = () => ({ readyState: 1, send: vi.fn(), close: vi.fn() } as unknown as WebSocket);
const suffix = () => Math.random().toString(36).slice(2, 8);

async function joinGeneric(tableId: string, identityId: string, sessionId: string) {
  const table: any = getOrCreateTable('flushed_up', tableId, true, false, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' });
  const { minBuyin } = getBuyInBounds(table.state.minBet);
  return addGenericConnection(tableId, 'flushed_up', sessionId, makeSocket(), 'Tester', true, false,
    identityId, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' }, minBuyin * 2);
}

async function joinBadugi(tableId: string, identityId: string, sessionId: string) {
  const table: any = getOrCreateBadugiTable(tableId, true, false, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' });
  const { minBuyin } = getBuyInBounds(table.state.minBet);
  return addBadugiConnection(tableId, sessionId, makeSocket(), 'Tester', true, false,
    identityId, { maxPlayers: 5, botsEnabled: false, stakeTier: 'low' }, minBuyin * 2);
}

afterEach(() => { vi.restoreAllMocks(); });

describe('Round 3 — cross-table guard (resolveCrossTableGuard, called by the join handler)', () => {
  it('1. seated at A (generic) → join B rejected; record untouched, nothing cleared', async () => {
    wallet = 30_000; mockStorage();
    const A = `fu-r3-a-${suffix()}`, id = `identity-${A}`;
    expect(await joinGeneric(A, id, `session-${A}`)).toBe('p1');

    expect(await resolveCrossTableGuard(id, `fu-r3-b-${suffix()}`)).toEqual({ action: 'reject' });
    expect(activeRecords.get(id)).toBe(A);
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
  });

  it('1b. seated at A (badugi) → join B rejected', async () => {
    wallet = 30_000; mockStorage();
    const A = `badugi-r3-a-${suffix()}`, id = `identity-${A}`;
    expect(await joinBadugi(A, id, `session-${A}`)).toBe('p1');

    expect(await resolveCrossTableGuard(id, `fu-r3-b-${suffix()}`)).toEqual({ action: 'reject' });
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
  });

  it('1c. disconnected inside the reconnect window still blocks (seat-map truth, not room presence)', async () => {
    wallet = 30_000; mockStorage();
    const A = `fu-r3-dc-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    await joinGeneric(A, id, s);
    await removeGenericConnection(A, s, false);

    expect(await resolveCrossTableGuard(id, `fu-r3-b-${suffix()}`)).toEqual({ action: 'reject' });
    expect(activeRecords.get(id)).toBe(A);
  });

  it('2. record A, seat gone → allowed; stale record cleared conditionally with (id, A)', async () => {
    wallet = 30_000; mockStorage();
    const A = `fu-r3-stale-${suffix()}`, id = `identity-${A}`, s = `session-${A}`;
    await joinGeneric(A, id, s);
    await removeGenericConnection(A, s, true);
    activeRecords.set(id, A); // the record outlived the seat (failed fire-and-forget clear)

    expect(await resolveCrossTableGuard(id, `fu-r3-b-${suffix()}`)).toEqual({ action: 'allow', clearedStale: A });
    expect(storage.clearPlayerActiveTable).toHaveBeenCalledWith(id, A);
    expect(activeRecords.has(id)).toBe(false);
  });

  it('3. record names a table with no engine state → allowed, cleared with (id, thatTable)', async () => {
    wallet = 30_000; mockStorage();
    const ghost = `ghost-${suffix()}`, id = `identity-${ghost}`;
    activeRecords.set(id, ghost);

    expect(await resolveCrossTableGuard(id, `fu-r3-b-${suffix()}`)).toEqual({ action: 'allow', clearedStale: ghost });
    expect(storage.clearPlayerActiveTable).toHaveBeenCalledWith(id, ghost);
  });

  it('5. rejoining the recorded table itself, or having no record, is always allowed', async () => {
    wallet = 30_000; mockStorage();
    const A = `fu-r3-same-${suffix()}`, id = `identity-${A}`;
    await joinGeneric(A, id, `session-${A}`);

    expect(await resolveCrossTableGuard(id, A)).toEqual({ action: 'allow', clearedStale: null });
    expect(await resolveCrossTableGuard('identity-nobody', A)).toEqual({ action: 'allow', clearedStale: null });
    expect(storage.clearPlayerActiveTable).not.toHaveBeenCalled();
  });
});
