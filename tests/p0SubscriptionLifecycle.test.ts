// P0 fixes 2, 3 and 9 — subscription lifecycle against an in-memory storage fake.
// No database needed: the store APIs and ./storage are mocked; the code under
// test is the real server/billing.ts.
import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Google Play API mock (billing.ts imports it dynamically) ────────────────
const { googleGet } = vi.hoisted(() => ({ googleGet: vi.fn() }));
vi.mock("@googleapis/androidpublisher", () => ({
  androidpublisher: () => ({ purchases: { subscriptionsv2: { get: googleGet } } }),
  auth: { GoogleAuth: class { constructor(_: unknown) {} } },
}));

// ── In-memory storage fake ───────────────────────────────────────────────────
type Sub = {
  id: string; playerId: string; tier: string; billingPeriod: string; productId: string;
  purchaseToken: string; status: string; expiresAt: Date | null; autoRenewing: boolean;
  previousFrameId: string | null; stripesGrantedCurrentCycle: number; canceledAt?: Date | null;
};
const db = vi.hoisted(() => ({
  subs: new Map<string, any>(),              // token -> sub
  credits: new Set<string>(),
  stripes: new Map<string, number>(),        // playerId -> stripes
  tier: new Map<string, string | null>(),    // playerId -> tier
  activations: 0,
}));

vi.mock("../server/storage", () => {
  const byId = (id: string) => [...db.subs.values()].find(s => s.id === id);
  return {
    storage: {
      getSubscriptionByToken: vi.fn(async (t: string) => db.subs.get(t) && { ...db.subs.get(t) }),
      activateSubscriptionAtomic: vi.fn(async (i: any) => {
        const existing = db.subs.get(i.purchaseToken);
        if (existing) return { created: false, subscription: { ...existing } };
        db.activations++;
        const sub: Sub = {
          id: `sub_${db.subs.size + 1}`, playerId: i.playerId, tier: i.tier, billingPeriod: i.billingPeriod,
          productId: i.productId, purchaseToken: i.purchaseToken, status: "active", expiresAt: i.expiresAt,
          autoRenewing: i.autoRenewing, previousFrameId: null, stripesGrantedCurrentCycle: i.stripes,
        };
        db.subs.set(i.purchaseToken, sub);
        db.stripes.set(i.playerId, (db.stripes.get(i.playerId) ?? 0) + i.stripes);
        db.tier.set(i.playerId, i.tier);
        return { created: true, subscription: { ...sub } };
      }),
      applySubscriptionPeriodCredit: vi.fn(async (i: any) => {
        if (db.credits.has(i.creditKey)) return false;
        db.credits.add(i.creditKey);
        const sub = byId(i.subscriptionId)!;
        Object.assign(sub, { expiresAt: i.newExpiry, status: "active", tier: i.tier, productId: i.productId });
        db.stripes.set(i.playerId, (db.stripes.get(i.playerId) ?? 0) + i.stripes);
        db.tier.set(i.playerId, i.tier);
        return true;
      }),
      syncSubscriptionState: vi.fn(async (id: string, patch: any) => { Object.assign(byId(id)!, patch); }),
      updateSubscriptionStatus: vi.fn(async (id: string, status: string) => { byId(id)!.status = status; }),
      markSubscriptionRevoked: vi.fn(async (id: string) => {
        const s = byId(id)!; if (s.status === "revoked") return false; s.status = "revoked"; return true;
      }),
      getLiveSubscriptionForPlayer: vi.fn(async () => undefined),
      setPlayerSubscriptionTier: vi.fn(async (p: string, t: string) => { db.tier.set(p, t); }),
      clearPlayerSubscriptionTier: vi.fn(async (p: string) => { db.tier.set(p, null); }),
      restorePreviousFrame: vi.fn(async () => {}),
      forceEquipFrame: vi.fn(async () => {}),
      logSubscriptionEvent: vi.fn(async () => {}),
      debitStripes: vi.fn(async (p: string, n: number) => {
        db.stripes.set(p, (db.stripes.get(p) ?? 0) - n); return true;
      }),
      getPlayerProfile: vi.fn(async () => ({ equippedFrameId: null, chipBalance: 0 })),
    },
  };
});

import {
  processSubscriptionPurchase,
  reconcileGoogleSubscription,
  reconcileAppleSubscription,
  handleSubscriptionRefund,
  SUBSCRIPTION_PRODUCTS,
  type ApplePurchaseData,
} from "../server/billing";
import { storage } from "../server/storage";
import { GOOGLE_SUBSCRIPTION_PRODUCT_IDS, APPLE_SUBSCRIPTION_PRODUCTS } from "../shared/billingProducts";

const PLAYER = "11111111-1111-4111-8111-111111111111";
const G_PRODUCT = GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly;
const A_PRODUCT = APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteMonthly;
const DAY = 86_400_000;

function googleSub(expiry: Date, state = "SUBSCRIPTION_STATE_ACTIVE", account = PLAYER) {
  return {
    data: {
      subscriptionState: state, startTime: new Date(Date.now() - 40 * DAY).toISOString(),
      latestOrderId: "GPA.1", lineItems: [{ expiryTime: expiry.toISOString(), autoRenewingPlan: { autoRenewEnabled: true } }],
      externalAccountIdentifiers: { obfuscatedExternalAccountId: account },
    },
  };
}
function appleTx(over: Partial<ApplePurchaseData>): ApplePurchaseData {
  return {
    transactionId: "2000000001", originalTransactionId: "1000000001", productId: A_PRODUCT,
    bundleId: "com.dgmentertainment.poker", purchaseDate: Date.now(), expiresDate: Date.now() + 30 * DAY,
    quantity: 1, type: "Auto-Renewable Subscription", appAccountToken: PLAYER, environment: "Production", ...over,
  };
}

beforeEach(() => {
  db.subs.clear(); db.credits.clear(); db.stripes.clear(); db.tier.clear(); db.activations = 0;
  vi.clearAllMocks();
  googleGet.mockReset();
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = "{}";
});

describe("P0 fix 9 — activation is one atomic, idempotent write", () => {
  it("routes activation through activateSubscriptionAtomic and grants once for a replayed token", async () => {
    googleGet.mockResolvedValue(googleSub(new Date(Date.now() + 30 * DAY)));
    const first = await processSubscriptionPurchase(PLAYER, G_PRODUCT, "tok-A");
    const second = await processSubscriptionPurchase(PLAYER, G_PRODUCT, "tok-A");
    expect(first.idempotent).toBe(false);
    expect(first.stripesGranted).toBe(SUBSCRIPTION_PRODUCTS[G_PRODUCT].stripesOnStart);
    expect(second.idempotent).toBe(true);
    expect(second.stripesGranted).toBe(0);
    expect(db.activations).toBe(1);
    expect(db.stripes.get(PLAYER)).toBe(SUBSCRIPTION_PRODUCTS[G_PRODUCT].stripesOnStart);
    expect(storage.activateSubscriptionAtomic).toHaveBeenCalledTimes(1);
  });

  it("billing.ts no longer performs activation as separate statements", async () => {
    const { readFileSync } = await import("fs");
    const { resolve } = await import("path");
    const src = readFileSync(resolve(__dirname, "../server/billing.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function processSubscriptionPurchase"), src.indexOf("async function answerExistingSubscription"));
    expect(fn).not.toContain("storage.upsertSubscription(");
    expect(fn).not.toContain("storage.creditStripes(");
  });

  it("never invents an expiry when Google omits one", async () => {
    googleGet.mockResolvedValue({ data: { subscriptionState: "SUBSCRIPTION_STATE_PENDING", lineItems: [{}] } });
    await expect(processSubscriptionPurchase(PLAYER, G_PRODUCT, "tok-pending")).rejects.toThrow(/no expiryTime/);
    expect(db.activations).toBe(0);
  });
});

describe("P0 fix 2 — Google renewals come from Google, once per period", () => {
  async function activate(expiry: Date) {
    googleGet.mockResolvedValue(googleSub(expiry));
    await processSubscriptionPurchase(PLAYER, G_PRODUCT, "tok-G");
  }

  it("a RENEWED message with no new period at Google credits nothing (forged or stale)", async () => {
    const exp = new Date(Date.now() + 10 * DAY);
    await activate(exp);
    googleGet.mockResolvedValue(googleSub(exp));
    const before = db.stripes.get(PLAYER);
    const r = await reconcileGoogleSubscription("tok-G", 2);
    expect(r.stripesGranted).toBe(0);
    expect(db.stripes.get(PLAYER)).toBe(before);
    expect(db.subs.get("tok-G").expiresAt.getTime()).toBe(exp.getTime());
  });

  it("a real renewal credits stripesMonthly once, even when Pub/Sub redelivers it", async () => {
    await activate(new Date(Date.now() + 1 * DAY));
    const renewed = new Date(Date.now() + 31 * DAY);
    googleGet.mockResolvedValue(googleSub(renewed));
    const before = db.stripes.get(PLAYER)!;
    const a = await reconcileGoogleSubscription("tok-G", 2);
    const b = await reconcileGoogleSubscription("tok-G", 2);
    const c = await processSubscriptionPurchase(PLAYER, G_PRODUCT, "tok-G"); // app-launch re-verify
    expect(a.action).toBe("renewed");
    expect(b.stripesGranted + c.stripesGranted).toBe(0);
    expect(db.stripes.get(PLAYER)).toBe(before + SUBSCRIPTION_PRODUCTS[G_PRODUCT].stripesMonthly);
    expect(db.subs.get("tok-G").expiresAt.toISOString()).toBe(renewed.toISOString()); // Google's expiry, no drift
  });

  it("a renewal charged before the player cancelled auto-renew is still credited, once", async () => {
    await activate(new Date(Date.now() + 1 * DAY));
    googleGet.mockResolvedValue(googleSub(new Date(Date.now() + 31 * DAY), "SUBSCRIPTION_STATE_CANCELED"));
    const before = db.stripes.get(PLAYER)!;
    const a = await reconcileGoogleSubscription("tok-G", 3);
    const b = await reconcileGoogleSubscription("tok-G", 3);
    expect(a.action).toBe("renewed");
    expect(b.action).toBe("canceled");
    expect(db.stripes.get(PLAYER)).toBe(before + SUBSCRIPTION_PRODUCTS[G_PRODUCT].stripesMonthly);
    expect(db.subs.get("tok-G").status).toBe("canceled");
  });

  it("ignores a period bound to a different account", async () => {
    await activate(new Date(Date.now() + 1 * DAY));
    googleGet.mockResolvedValue(googleSub(new Date(Date.now() + 31 * DAY), "SUBSCRIPTION_STATE_ACTIVE", "someone-else"));
    const r = await reconcileGoogleSubscription("tok-G", 2);
    expect(r.action).toBe("account_mismatch");
    expect(r.stripesGranted).toBe(0);
  });

  it("EXPIRED at Google clears the tier", async () => {
    await activate(new Date(Date.now() + 1 * DAY));
    googleGet.mockResolvedValue(googleSub(new Date(Date.now() - DAY), "SUBSCRIPTION_STATE_EXPIRED"));
    await reconcileGoogleSubscription("tok-G", 12);
    expect(db.tier.get(PLAYER)).toBeNull();
    expect(db.subs.get("tok-G").status).toBe("expired");
  });

  it("REVOKED claws back once, even when delivered twice", async () => {
    await activate(new Date(Date.now() + 20 * DAY));
    await reconcileGoogleSubscription("tok-G", 13);
    await handleSubscriptionRefund("tok-G");
    expect(storage.debitStripes).toHaveBeenCalledTimes(1);
    expect(db.tier.get(PLAYER)).toBeNull();
  });
});

describe("P0 fix 3 — Apple subscriptions renew, expire and refund on the server", () => {
  async function activateApple() {
    const tx = appleTx({ transactionId: "1000000001", expiresDate: Date.now() + 1 * DAY });
    await processSubscriptionPurchase(PLAYER, A_PRODUCT, tx.originalTransactionId, "apple_app_store", tx);
  }

  it("a renewal transaction extends expiry and grants Stripes exactly once", async () => {
    await activateApple();
    const before = db.stripes.get(PLAYER)!;
    const renewal = appleTx({ transactionId: "2000000002", expiresDate: Date.now() + 31 * DAY });
    // Client verify on app launch (native 1.10 path) …
    const viaClient = await processSubscriptionPurchase(PLAYER, A_PRODUCT, renewal.originalTransactionId, "apple_app_store", renewal);
    // … and the App Store Server Notification for the same renewal.
    const viaNotification = await reconcileAppleSubscription(renewal);
    expect(viaClient.idempotent).toBe(false);
    expect(viaClient.stripesGranted).toBe(SUBSCRIPTION_PRODUCTS[A_PRODUCT].stripesMonthly);
    expect(viaNotification.stripesGranted).toBe(0);
    expect(db.stripes.get(PLAYER)).toBe(before + SUBSCRIPTION_PRODUCTS[A_PRODUCT].stripesMonthly);
    expect(db.subs.get("1000000001").expiresAt.getTime()).toBe(renewal.expiresDate);
  });

  it("re-sending the original transaction grants nothing", async () => {
    await activateApple();
    const r = await processSubscriptionPurchase(PLAYER, A_PRODUCT, "1000000001", "apple_app_store",
      appleTx({ transactionId: "1000000001", expiresDate: db.subs.get("1000000001").expiresAt.getTime() }));
    expect(r.idempotent).toBe(true);
    expect(r.stripesGranted).toBe(0);
  });

  it("a lapsed subscription loses its tier (cancelled players don't keep Diamond)", async () => {
    await activateApple();
    await reconcileAppleSubscription(appleTx({ transactionId: "1000000001", expiresDate: Date.now() - 60_000 }));
    expect(db.tier.get(PLAYER)).toBeNull();
  });

  it("billing grace keeps benefits and credits nothing", async () => {
    await activateApple();
    const r = await reconcileAppleSubscription(appleTx({
      transactionId: "1000000001", expiresDate: Date.now() - 60_000, graceExpiresDate: Date.now() + 5 * DAY,
    }));
    expect(r.action).toBe("grace_period");
    expect(db.tier.get(PLAYER)).not.toBeNull();
  });

  it("a refund revokes once", async () => {
    await activateApple();
    const refunded = appleTx({ transactionId: "1000000001", revocationReason: 1 });
    await reconcileAppleSubscription(refunded);
    await reconcileAppleSubscription(refunded);
    expect(storage.debitStripes).toHaveBeenCalledTimes(1);
    expect(db.tier.get(PLAYER)).toBeNull();
  });

  it("never reconciles on behalf of a different game account", async () => {
    await activateApple();
    const r = await reconcileAppleSubscription(appleTx({ transactionId: "2000000009", appAccountToken: "other", expiresDate: Date.now() + 40 * DAY }));
    expect(r.action).toBe("account_mismatch");
  });
});
