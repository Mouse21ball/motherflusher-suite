// ─── Batch 2 (Phase 2) — Broke Rescue storage integration ───────────────────
// DB-gated like authoritativeClaims.integration: exercises the real
// storage.claimBrokeRescue against a development database — row-locked
// claim, chip-ledger entry (admin-panel auditable), and the coded refusals
// for cooldown / balance / guest accounts. Skipped without DATABASE_URL.

import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../server/db';
import { storage } from '../server/storage';
import { chipTransactions, playerProfiles } from '../shared/schema';

const registeredId = `test-rescue-${randomUUID()}`;
const guestId = `test-rescue-guest-${randomUUID()}`;
const codeOf = (error: unknown) => (error as { code?: string }).code;

/** Move a test player's balance THROUGH the ledger: the profile update and a
 *  matching adjustment row commit in one row-locked transaction, exactly
 *  like a real admin adjustment, so the forensic verifier's invariant
 *  (ledger sum == live balance) holds honestly. */
async function setBalanceWithLedger(playerId: string, target: number): Promise<void> {
  await db.transaction(async tx => {
    const [p] = await tx.select({ chipBalance: playerProfiles.chipBalance })
      .from(playerProfiles).where(eq(playerProfiles.id, playerId)).for('update');
    if (!p) throw new Error(`test setup: player ${playerId} not found`);
    const delta = target - p.chipBalance;
    if (delta === 0) return;
    await tx.update(playerProfiles)
      .set({ chipBalance: target, updatedAt: new Date() })
      .where(eq(playerProfiles.id, playerId));
    await (storage as any)._insertChipLedger(tx, {
      playerId, beforeBalance: p.chipBalance, amountChange: delta, afterBalance: target,
      reason: 'other', source: 'test_setup', metadata: { setup: 'batch2BrokeRescue' },
    });
  });
}

async function setProfile(id: string, fields: Partial<{ chipBalance: number; email: string | null; passwordHash: string | null; lastRescueClaimAt: Date | null }>) {
  // Balance changes go through the ledger (setBalanceWithLedger) so the
  // forensic consistency invariant holds; the remaining fields are not
  // chips and keep the direct write.
  const { chipBalance, ...rest } = fields;
  if (chipBalance !== undefined) await setBalanceWithLedger(id, chipBalance);
  if (Object.keys(rest).length > 0) {
    await db.update(playerProfiles).set(rest).where(eq(playerProfiles.id, id));
  }
}

describe.skipIf(!process.env.DATABASE_URL)('broke rescue claims (development database)', () => {
  afterAll(async () => {
    await db.delete(playerProfiles).where(eq(playerProfiles.id, registeredId));
    await db.delete(playerProfiles).where(eq(playerProfiles.id, guestId));
  });

  it('grants once under the threshold, writes the ledger entry, then enforces the cooldown', async () => {
    await storage.getOrCreatePlayer(registeredId);
    await setProfile(registeredId, { chipBalance: 50, email: 'rescue-test@example.com', passwordHash: 'test-hash', lastRescueClaimAt: null });

    const [first, second] = await Promise.allSettled([
      storage.claimBrokeRescue(registeredId),
      storage.claimBrokeRescue(registeredId),
    ]);
    const fulfilled = [first, second].filter(r => r.status === 'fulfilled');
    const rejected = [first, second].filter(r => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(codeOf((rejected[0] as PromiseRejectedResult).reason)).toBe('ON_COOLDOWN');
    expect((fulfilled[0] as PromiseFulfilledResult<{ chips: number; newBalance: number }>).value).toEqual({ chips: 1000, newBalance: 1050 });

    const profile = await storage.getPlayerProfile(registeredId);
    expect(profile?.chipBalance).toBe(1050);
    expect(profile?.lastRescueClaimAt).toBeInstanceOf(Date);

    const ledger = await db.select().from(chipTransactions).where(and(
      eq(chipTransactions.playerId, registeredId),
      eq(chipTransactions.source, 'brokeRescue'),
    ));
    expect(ledger).toHaveLength(1);
    expect(ledger[0].amountChange).toBe(1000);
    expect(ledger[0].beforeBalance).toBe(50);
    expect(ledger[0].afterBalance).toBe(1050);
    expect((await storage.verifyPlayerBalanceConsistency(registeredId)).consistent).toBe(true);

    // Still on cooldown even after dropping back below the threshold.
    await setProfile(registeredId, { chipBalance: 10 });
    await expect(storage.claimBrokeRescue(registeredId)).rejects.toMatchObject({ code: 'ON_COOLDOWN' });

    // Cooldown served (25h) → claimable again.
    await setProfile(registeredId, { lastRescueClaimAt: new Date(Date.now() - 25 * 3600 * 1000) });
    await expect(storage.claimBrokeRescue(registeredId)).resolves.toEqual({ chips: 1000, newBalance: 1010 });
  });

  it('refuses a registered player at or above the threshold', async () => {
    await setProfile(registeredId, { chipBalance: 100, lastRescueClaimAt: null });
    await expect(storage.claimBrokeRescue(registeredId)).rejects.toMatchObject({ code: 'BALANCE_TOO_HIGH' });
    await setProfile(registeredId, { chipBalance: 25_000 });
    await expect(storage.claimBrokeRescue(registeredId)).rejects.toMatchObject({ code: 'BALANCE_TOO_HIGH' });
  });

  it('WS2: grants guest accounts — persistent guests have no reset refill', async () => {
    await storage.getOrCreatePlayer(guestId);
    await setProfile(guestId, { chipBalance: 0, email: null, passwordHash: null, lastRescueClaimAt: null });
    await expect(storage.claimBrokeRescue(guestId)).resolves.toEqual({ chips: 1000, newBalance: 1000 });
    const ledger = await db.select().from(chipTransactions).where(and(
      eq(chipTransactions.playerId, guestId),
      eq(chipTransactions.source, 'brokeRescue'),
    ));
    expect(ledger).toHaveLength(1);
  });

  it('reports rescue state through getBonusStatus', async () => {
    await setProfile(registeredId, { chipBalance: 25_000, lastRescueClaimAt: null });
    const funded = await storage.getBonusStatus(registeredId);
    expect(funded.rescue.available).toBe(false);
    expect(funded.rescue.blockedBy).toBe('balance_too_high');

    await setProfile(registeredId, { chipBalance: 0 });
    const broke = await storage.getBonusStatus(registeredId);
    expect(broke.rescue.available).toBe(true);
    expect(broke.rescue.chips).toBe(1000);

    await setProfile(guestId, { chipBalance: 0, lastRescueClaimAt: null });
    const guestStatus = await storage.getBonusStatus(guestId);
    expect(guestStatus.rescue.available).toBe(true);
    expect(guestStatus.rescue.blockedBy).toBeNull();
  });

  it('clearPlayerActiveTable is conditional: a stale table id never erases a newer record', async () => {
    await storage.setPlayerActiveTable(registeredId, 'r3-table-B', 'p1', 'flushed_up');
    expect(await storage.clearPlayerActiveTable(registeredId, 'r3-table-A')).toBe(false);
    expect(await storage.getPlayerActiveTable(registeredId)).toBe('r3-table-B');
    expect(await storage.clearPlayerActiveTable(registeredId, 'r3-table-B')).toBe(true);
    expect(await storage.getPlayerActiveTable(registeredId)).toBeNull();
  });

  it('refuses a wallet-broke registered player while seated (SEATED), grants once unseated', async () => {
    await setProfile(registeredId, { chipBalance: 50, lastRescueClaimAt: null });
    await storage.setPlayerActiveTable(registeredId, 'r3-seated-table', 'p1', 'flushed_up');
    const before = await db.select().from(chipTransactions).where(and(
      eq(chipTransactions.playerId, registeredId), eq(chipTransactions.source, 'brokeRescue'),
    ));

    await expect(storage.claimBrokeRescue(registeredId))
      .rejects.toMatchObject({ code: 'SEATED', activeTableId: 'r3-seated-table' });
    expect((await storage.getBonusStatus(registeredId)).rescue.blockedBy).toBe('seated');
    const after = await db.select().from(chipTransactions).where(and(
      eq(chipTransactions.playerId, registeredId), eq(chipTransactions.source, 'brokeRescue'),
    ));
    expect(after).toHaveLength(before.length); // refusal wrote nothing

    expect(await storage.clearPlayerActiveTable(registeredId, 'r3-seated-table')).toBe(true);
    await expect(storage.claimBrokeRescue(registeredId)).resolves.toEqual({ chips: 1000, newBalance: 1050 });
    expect((await storage.verifyPlayerBalanceConsistency(registeredId)).consistent).toBe(true);
  });
});
