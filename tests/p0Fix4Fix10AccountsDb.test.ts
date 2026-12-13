// P0 fixes 4, 9, 10 — need a real Postgres (DATABASE_URL), like the existing DB suite.
// Every row created here uses a unique "p0t_" prefix and is removed in afterAll.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { randomUUID } from "crypto";
import { eq, inArray, like, sql } from "drizzle-orm";

const HAS_DB = !!process.env.DATABASE_URL;

describe("P0 fix 4 — route never hard-deletes (source check, no DB)", () => {
  const routes = readFileSync(resolve(__dirname, "../server/routes.ts"), "utf8");
  const handler = routes.slice(routes.indexOf('app.delete("/api/players/:id"'), routes.indexOf('app.delete("/api/players/:id"') + 3000);
  it("DELETE /api/players/:id tombstones instead of deleting", () => {
    expect(handler).toContain("storage.selfDeleteAccount(id)");
    expect(handler).not.toContain("storage.deletePlayer(");
    expect(handler).toContain('res.status(200).json({ deleted: true })'); // 1.10 response unchanged
  });
  it("refuses while seated and exits the crew first", () => {
    expect(handler).toContain('code: "SEATED"');
    expect(handler).toContain("storage.leaveCrewTx(");
  });
});

describe.skipIf(!HAS_DB)("P0 fixes 4, 9, 10 against Postgres", () => {
  let db: any, storage: any, S: any;
  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    ({ storage } = await import("../server/storage"));
    S = await import("../shared/schema");
  });
  const ids: string[] = [];
  const mkPlayer = async (extra: Record<string, unknown> = {}) => {
    const id = `p0t_${randomUUID()}`;
    ids.push(id);
    await db.insert(S.playerProfiles).values({ id, displayName: "P0 Test", ...extra });
    return id;
  };

  afterAll(async () => {
    if (ids.length === 0) return;
    await db.delete(S.subscriptionEvents).where(inArray(S.subscriptionEvents.playerId, ids));
    await db.execute(sql`DELETE FROM subscription_period_credits WHERE player_id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)})`);
    await db.delete(S.subscriptions).where(inArray(S.subscriptions.playerId, ids));
    await db.delete(S.purchaseTransactions).where(inArray(S.purchaseTransactions.playerId, ids));
    await db.delete(S.stripeTransactions).where(inArray(S.stripeTransactions.playerId, ids));
    await db.delete(S.chipTransactions).where(inArray(S.chipTransactions.playerId, ids));
    await db.delete(S.crewEvents).where(inArray(S.crewEvents.playerId, ids));
    await db.delete(S.crewMembers).where(inArray(S.crewMembers.playerId, ids));
    await db.delete(S.crews).where(like(S.crews.name, "p0t_%"));
    await db.delete(S.sessions).where(inArray(S.sessions.playerId, ids));
    await db.delete(S.playerProfiles).where(inArray(S.playerProfiles.id, ids));
  });

  it("fix 4: a crew captain with purchases can delete; PII gone, ledgers kept, captaincy moves", async () => {
    const captain = await mkPlayer({ email: `p0t_${randomUUID()}@example.com`, chipBalance: 5000, stripes: 300 });
    const member = await mkPlayer();
    const crewId = randomUUID();
    await db.insert(S.crews).values({ id: crewId, name: `p0t_${crewId.slice(0, 8)}`, inviteCode: crewId.slice(0, 6), captainId: captain, memberCount: 2 } as any);
    await db.insert(S.crewMembers).values([
      { crewId, playerId: captain, role: "owner" },
      { crewId, playerId: member, role: "member" },
    ] as any);
    await db.update(S.playerProfiles).set({ currentCrewId: crewId }).where(eq(S.playerProfiles.id, captain));
    await db.insert(S.purchaseTransactions).values({
      playerId: captain, productId: "stripes_small_499", stripesGranted: 550, priceUsdCents: 499,
      purchaseToken: `p0t_${randomUUID()}`, verificationStatus: "verified",
    } as any);

    // Same sequence as the route: crew exit, then tombstone.
    const { newCaptainId } = await storage.leaveCrewTx({ playerId: captain, crewId });
    await storage.selfDeleteAccount(captain);
    await storage.selfDeleteAccount(captain); // idempotent

    const [p] = await db.select().from(S.playerProfiles).where(eq(S.playerProfiles.id, captain));
    expect(p.isDeleted).toBe(true);
    expect(p.email).toBeNull();
    expect(p.displayName).toBe("Deleted User");
    expect(p.chipBalance).toBe(0);
    expect(p.stripes).toBe(0);
    expect(newCaptainId).toBe(member);
    const kept = await db.select().from(S.purchaseTransactions).where(eq(S.purchaseTransactions.playerId, captain));
    expect(kept).toHaveLength(1);
    const zeroing = await db.select().from(S.chipTransactions).where(eq(S.chipTransactions.playerId, captain));
    expect(zeroing.some(r => r.amountChange === -5000)).toBe(true);
  });

  it("fix 9: concurrent activation of one token creates one row and one Stripes credit", async () => {
    const player = await mkPlayer({ stripes: 0 });
    const token = `p0t_${randomUUID()}`;
    const input = {
      playerId: player, tier: "gold_pro", billingPeriod: "monthly", productId: "sub_gold_pro_monthly",
      purchaseToken: token, expiresAt: new Date(Date.now() + 30 * 86_400_000), autoRenewing: true,
      stripes: 1000, frameId: "frame_gold_subscription", platform: "google_play", auditMetadata: {},
    };
    const results = await Promise.all([storage.activateSubscriptionAtomic(input), storage.activateSubscriptionAtomic(input)]);
    expect(results.filter(r => r.created)).toHaveLength(1);
    const rows = await db.select().from(S.subscriptions).where(eq(S.subscriptions.purchaseToken, token));
    expect(rows).toHaveLength(1);
    const [p] = await db.select().from(S.playerProfiles).where(eq(S.playerProfiles.id, player));
    expect(p.stripes).toBe(1000);
    expect(p.activeSubscriptionTier).toBe("gold_pro");
  });

  it("fixes 2/3: a period credit applies once per key", async () => {
    const player = await mkPlayer({ stripes: 0 });
    const token = `p0t_${randomUUID()}`;
    const { subscription } = await storage.activateSubscriptionAtomic({
      playerId: player, tier: "diamond_elite", billingPeriod: "monthly", productId: "sub_diamond_elite_monthly",
      purchaseToken: token, expiresAt: new Date(Date.now() + 86_400_000), autoRenewing: true,
      stripes: 2500, frameId: "frame_diamond_animated", platform: "google_play", auditMetadata: {},
    });
    const credit = {
      creditKey: `google:${token}:2027-01-13T00:00:00.000Z`, subscriptionId: subscription.id, playerId: player,
      tier: "diamond_elite", productId: "sub_diamond_elite_monthly", billingPeriod: "monthly",
      newExpiry: new Date("2027-01-13T00:00:00.000Z"), stripes: 2500, frameId: "frame_diamond_animated",
      platform: "google_play", eventData: {},
    };
    expect(await storage.applySubscriptionPeriodCredit(credit)).toBe(true);
    expect(await storage.applySubscriptionPeriodCredit(credit)).toBe(false);
    const [p] = await db.select().from(S.playerProfiles).where(eq(S.playerProfiles.id, player));
    expect(p.stripes).toBe(5000);
  });

  it("fix 10: guest reset skips paying guests and seated guests", async () => {
    const old = new Date(Date.now() - 3 * 86_400_000);
    const payer = await mkPlayer({ chipBalance: 200_000, createdAt: old });
    const seated = await mkPlayer({ chipBalance: 9_000, createdAt: old, activeTableId: "p0t-table" });
    const plain = await mkPlayer({ chipBalance: 9_000, createdAt: old });
    await db.insert(S.purchaseTransactions).values({
      playerId: payer, productId: "personal_chips_mega_9999", stripesGranted: 0, chipsGranted: 200_000,
      priceUsdCents: 9999, purchaseToken: `p0t_${randomUUID()}`, verificationStatus: "verified",
    } as any);
    const eligible = (await storage.getEligibleGuestResets(new Date(Date.now() - 86_400_000))).map(p => p.id);
    expect(eligible).toContain(plain);
    expect(eligible).not.toContain(payer);
    expect(eligible).not.toContain(seated);
    await storage.resetGuestAccount(payer);
    const [p] = await db.select().from(S.playerProfiles).where(eq(S.playerProfiles.id, payer));
    expect(p.chipBalance).toBe(200_000);
  });
});
