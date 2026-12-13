// ─── Server-side Google Play Billing ─────────────────────────────────────────
// Handles server-side receipt verification via the Play Developer API.
// NEVER trust the client alone — all Stripes grants / subscription activations
// go through this module.
//
// Required env vars (set in Replit Secrets):
//   GOOGLE_PLAY_SERVICE_ACCOUNT_JSON  — full JSON of the service account key file
//   GOOGLE_PLAY_PACKAGE_NAME          — e.g. com.dgmentertainment.chaingangpoker
//   BILLING_TEST_MODE=true            — accept test_ tokens without hitting Google API
//
// Play Console setup (one-time, done by Laura):
//   1. Create a Google Cloud service account in the Play Console project
//   2. Grant it "View financial data, orders, and cancellation survey responses"
//      in Play Console → Setup → API access
//   3. Download the service account JSON key
//   4. Set GOOGLE_PLAY_SERVICE_ACCOUNT_JSON to the full JSON string

import {
  APPLE_SUBSCRIPTION_PRODUCTS,
  GOOGLE_SUBSCRIPTION_PRODUCT_IDS,
  PERSONAL_CHIP_PACKS,
  GOOGLE_PERSONAL_CHIP_PRODUCTS,
  APPLE_PERSONAL_CHIP_PRODUCTS,
  BUST_RESCUE_PRODUCT,
  FIRST_PURCHASE_BUNDLE,
} from "../shared/billingProducts";
import type { Subscription } from "../shared/schema";

// ─── Consumable pack catalog ──────────────────────────────────────────────────
// Google Play product IDs must match Play Console exactly.
// Apple App Store product IDs must match App Store Connect exactly.
export const STRIPES_PACKS: Record<string, { stripes: number; priceCents: number }> = {
  // ── Google Play ──────────────────────────────────────────────────────────────
  stripes_starter_99:  { stripes: 100,   priceCents: 99   },
  stripes_small_499:   { stripes: 550,   priceCents: 499  },
  stripes_medium_999:  { stripes: 1200,  priceCents: 999  },
  stripes_large_2499:  { stripes: 3250,  priceCents: 2499 },
  stripes_mega_9999:   { stripes: 15000, priceCents: 9999 },
  // ── Apple App Store ─────────────────────────────────────────────────────────
  'com.dgmentertainment.poker.stripes.starter.v2':  { stripes: 100,   priceCents: 99   },
  'com.dgmentertainment.poker.stripes.standard.v2': { stripes: 550,   priceCents: 499  },
  'com.dgmentertainment.poker.stripes.popular.v2':  { stripes: 1200,  priceCents: 999  },
  'com.dgmentertainment.poker.stripes.big.v2':      { stripes: 3250,  priceCents: 2499 },
  'com.dgmentertainment.poker.stripes.mega.v2':     { stripes: 15000, priceCents: 9999 },
};

// ─── Club Chip pack catalog ───────────────────────────────────────────────────
// Consumable IAPs that credit chips directly to the buyer's club bank.
// No personal chip deduction — real money is exchanged, not a transfer.
export const CLUB_CHIP_PACKS: Record<string, { chips: number; priceCents: number }> = {
  'club-chips-small-999':   { chips: 10000,  priceCents: 999  },
  'club-chips-medium-2499': { chips: 30000,  priceCents: 2499 },
  'club-chips-large-4999':  { chips: 75000,  priceCents: 4999 },
};

export function isGooglePurchaseAccountBound(
  receiptPlayerId: string | undefined,
  playerId: string,
  purchaseToken: string,
  testMode: boolean,
): boolean {
  return testMode && purchaseToken.startsWith("test_")
    ? true
    : !!receiptPlayerId && receiptPlayerId === playerId;
}

export function isApplePurchaseAccountBound(
  appAccountToken: string | undefined,
  playerId: string,
): boolean {
  return !!appAccountToken && appAccountToken === playerId;
}

// Personal chip purchases credit only the authenticated player's chipBalance.
export const PERSONAL_CHIP_PACK_CATALOG: Record<string, { chips: number; priceCents: number }> =
  Object.fromEntries(PERSONAL_CHIP_PACKS.map((pack) => {
    const productId = GOOGLE_PERSONAL_CHIP_PRODUCTS[pack.tier]
      ?? APPLE_PERSONAL_CHIP_PRODUCTS[pack.tier];
    return [productId, { chips: pack.chips, priceCents: pack.priceCents }];
  }));
for (const pack of PERSONAL_CHIP_PACKS) {
  PERSONAL_CHIP_PACK_CATALOG[APPLE_PERSONAL_CHIP_PRODUCTS[pack.tier]] = {
    chips: pack.chips,
    priceCents: pack.priceCents,
  };
}
PERSONAL_CHIP_PACK_CATALOG[BUST_RESCUE_PRODUCT.googleId] = {
  chips: BUST_RESCUE_PRODUCT.chips,
  priceCents: BUST_RESCUE_PRODUCT.priceCents,
};
PERSONAL_CHIP_PACK_CATALOG[BUST_RESCUE_PRODUCT.appleId] = {
  chips: BUST_RESCUE_PRODUCT.chips,
  priceCents: BUST_RESCUE_PRODUCT.priceCents,
};
PERSONAL_CHIP_PACK_CATALOG[FIRST_PURCHASE_BUNDLE.googleId] = {
  chips: FIRST_PURCHASE_BUNDLE.chips,
  priceCents: FIRST_PURCHASE_BUNDLE.priceCents,
};
PERSONAL_CHIP_PACK_CATALOG[FIRST_PURCHASE_BUNDLE.appleId] = {
  chips: FIRST_PURCHASE_BUNDLE.chips,
  priceCents: FIRST_PURCHASE_BUNDLE.priceCents,
};
for (const pack of PERSONAL_CHIP_PACKS) {
  PERSONAL_CHIP_PACK_CATALOG[GOOGLE_PERSONAL_CHIP_PRODUCTS[pack.tier]] = {
    chips: pack.chips,
    priceCents: pack.priceCents,
  };
}

// ─── Subscription product catalog ────────────────────────────────────────────
export type SubscriptionTier   = "gold_pro" | "diamond_elite";
export type BillingPeriod      = "monthly" | "yearly";
export type SubscriptionPlatform = "google_play" | "apple_app_store";

export interface SubscriptionProduct {
  tier:           SubscriptionTier;
  billingPeriod:  BillingPeriod;
  priceCents:     number;
  stripesOnStart: number;   // Stripes credited when subscription first activates
  stripesMonthly: number;   // Stripes credited on each renewal
  dailyChipMultiplier: number;  // Multiplier applied to base daily chip reward (e.g. 2 = 2x)
  xpMultiplier:   number;   // e.g. 1.25 = +25%
  frameId:        string;   // cosmetic frame auto-equipped while active
}

export const SUBSCRIPTION_PRODUCTS: Record<string, SubscriptionProduct> = {
  // ── Google Play ──────────────────────────────────────────────────────────────
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly]: {
    tier: "gold_pro", billingPeriod: "monthly",
    priceCents: 499, stripesOnStart: 1000, stripesMonthly: 1000,
    dailyChipMultiplier: 2, xpMultiplier: 1.5, frameId: "frame_gold_subscription",
  },
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly]: {
    tier: "gold_pro", billingPeriod: "yearly",
    priceCents: 2999, stripesOnStart: 1000, stripesMonthly: 1000,
    dailyChipMultiplier: 2, xpMultiplier: 1.5, frameId: "frame_gold_subscription",
  },
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly]: {
    tier: "diamond_elite", billingPeriod: "monthly",
    priceCents: 999, stripesOnStart: 2500, stripesMonthly: 2500,
    dailyChipMultiplier: 3, xpMultiplier: 2.0, frameId: "frame_diamond_animated",
  },
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly]: {
    tier: "diamond_elite", billingPeriod: "yearly",
    priceCents: 5999, stripesOnStart: 2500, stripesMonthly: 2500,
    dailyChipMultiplier: 3, xpMultiplier: 2.0, frameId: "frame_diamond_animated",
  },
  // ── Apple App Store ─────────────────────────────────────────────────────────
  [APPLE_SUBSCRIPTION_PRODUCTS.goldProMonthly]: {
    tier: "gold_pro", billingPeriod: "monthly",
    priceCents: 499, stripesOnStart: 1000, stripesMonthly: 1000,
    dailyChipMultiplier: 2, xpMultiplier: 1.5, frameId: "frame_gold_subscription",
  },
  // Detroit must update the existing monthly price tier in App Store Connect
  // and create the new yearly product there to match these code-side prices.
  [APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteMonthly]: {
    tier: "diamond_elite", billingPeriod: "monthly",
    priceCents: 999, stripesOnStart: 2500, stripesMonthly: 2500,
    dailyChipMultiplier: 3, xpMultiplier: 2.0, frameId: "frame_diamond_animated",
  },
  [APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteYearly]: {
    tier: "diamond_elite", billingPeriod: "yearly",
    priceCents: 5999, stripesOnStart: 2500, stripesMonthly: 2500,
    dailyChipMultiplier: 3, xpMultiplier: 2.0, frameId: "frame_diamond_animated",
  },
};

const PACKAGE_NAME = process.env.GOOGLE_PLAY_PACKAGE_NAME ?? "com.dgmentertainment.poker";
const TEST_MODE    = process.env.BILLING_TEST_MODE === "true";
console.log(`[billing] BILLING_TEST_MODE = ${TEST_MODE}`);

// ── Production safety guard ───────────────────────────────────────────────────
// Test mode accepts test_ tokens without hitting Google's API, which means
// anyone who knows the token prefix can credit themselves Stripes for free.
// This MUST never run in production. Throw at boot so a misconfigured
// deployment fails loudly rather than silently accepting fake purchases.
if (process.env.NODE_ENV === 'production' && TEST_MODE) {
  throw new Error(
    '[billing] FATAL: BILLING_TEST_MODE=true is set in a production environment. ' +
    'Test mode bypasses Google Play receipt verification and must never run in ' +
    'production. Remove BILLING_TEST_MODE or set it to false before deploying.'
  );
}

export interface GooglePurchaseData {
  purchaseState:    number;   // 0 = purchased, 1 = canceled, 2 = pending
  orderId:          string;
  consumptionState: number;   // 0 = not consumed, 1 = already consumed
  regionCode?:      string;
  // Fix C: present when the client passed applicationUsername to offer.order().
  // Used to bind the purchase to the authenticated player server-side.
  obfuscatedExternalAccountId?: string;
  purchaseTimeMillis?: string;
}

// Fix A: updated for purchases.subscriptionsv2.get (v2 API).
// v1 fields startTimeMillis / expiryTimeMillis / paymentState are removed.
export interface GoogleSubscriptionData {
  startTime:    string;   // ISO 8601 (SubscriptionPurchaseV2.startTime)
  expiryTime:   string;   // ISO 8601 (lineItems[0].expiryTime)
  autoRenewing: boolean;  // lineItems[0].autoRenewingPlan?.autoRenewEnabled
  orderId:      string;   // latestOrderId
  // Fix C: present when the client passed applicationUsername to offer.order().
  obfuscatedExternalAccountId?: string;
  // P0 fix 2: SubscriptionPurchaseV2.subscriptionState, e.g. "SUBSCRIPTION_STATE_ACTIVE".
  state?: string;
}

// ─── Verify consumable purchase ───────────────────────────────────────────────
/**
 * Verifies a Google Play purchase token via the Play Developer API.
 * Returns raw purchase data on success; throws a descriptive Error on failure.
 * This is the ONLY function that may authorize a Stripes credit.
 */
export async function verifyGooglePlayPurchase(
  productId:     string,
  purchaseToken: string,
): Promise<GooglePurchaseData> {
  console.log(
    `[billing] verify start: productId=${productId} testMode=${TEST_MODE}`
  );
  console.log("[diagnostic] verifyGooglePlayPurchase calling Google with packageName:", PACKAGE_NAME);

  if (TEST_MODE && purchaseToken.startsWith("test_")) {
    console.log(`[billing] TEST_MODE: accepted test token for ${productId}`);
    return {
      purchaseState:    0,
      orderId:          `test_order_${Date.now()}`,
      consumptionState: 0,
      purchaseTimeMillis: String(Date.now()),
    };
  }

  const credJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!credJson) {
    throw new Error(
      "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON env var not set — " +
      "add the service account key JSON in Replit Secrets"
    );
  }

  const { androidpublisher, auth: gAuth } = await import("@googleapis/androidpublisher");
  const credentials = JSON.parse(credJson);
  const auth = new gAuth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  const androidPublisher = androidpublisher({ version: "v3", auth });
  const response = await androidPublisher.purchases.products.get({
    packageName: PACKAGE_NAME,
    productId,
    token: purchaseToken,
  });
  const d = response.data;
  console.log(
    `[billing] Google API response: ` +
    `state=${d.purchaseState} orderId=${d.orderId} consumption=${d.consumptionState}`
  );
  return {
    purchaseState:    d.purchaseState    ?? -1,
    orderId:          d.orderId          ?? "",
    consumptionState: d.consumptionState ?? 0,
    regionCode:       d.regionCode       ?? undefined,
    // Fix C: obfuscatedExternalAccountId is set when client passes applicationUsername
    obfuscatedExternalAccountId: d.obfuscatedExternalAccountId ?? undefined,
    purchaseTimeMillis: d.purchaseTimeMillis ?? undefined,
  };
}

// ─── Verify subscription ──────────────────────────────────────────────────────
/**
 * Verifies a Google Play subscription token via purchases.subscriptions.get.
 * Subscriptions are NOT consumed — they expire and renew automatically.
 * Returns subscription data on success; throws on failure.
 */
export async function verifyGooglePlaySubscription(
  productId:     string,
  purchaseToken: string,
): Promise<GoogleSubscriptionData> {
  console.log(
    `[billing:sub] verify start: productId=${productId} testMode=${TEST_MODE}`
  );

  if (TEST_MODE && purchaseToken.startsWith("test_")) {
    const isYearly     = productId.includes("yearly");
    const periodMs     = isYearly ? 365 * 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
    const expiryMillis = Date.now() + periodMs;
    console.log(`[billing:sub] TEST_MODE: accepted test subscription token for ${productId}`);
    // Fix A: return v2-shaped data (ISO strings, no paymentState)
    return {
      startTime:    new Date().toISOString(),
      expiryTime:   new Date(expiryMillis).toISOString(),
      autoRenewing: true,
      orderId:      `test_sub_order_${Date.now()}`,
      state:        "SUBSCRIPTION_STATE_ACTIVE",
    };
  }

  const credJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!credJson) {
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON env var not set");
  }
  const { androidpublisher, auth: gAuth } = await import("@googleapis/androidpublisher");
  const credentials = JSON.parse(credJson);
  const auth = new gAuth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  const androidPublisher = androidpublisher({ version: "v3", auth });
  // Fix A: subscriptionsv2.get replaces the deprecated subscriptions.get (v1).
  // v2 uses `token` (not `subscriptionId`) and returns SubscriptionPurchaseV2.
  const response = await androidPublisher.purchases.subscriptionsv2.get({
    packageName: PACKAGE_NAME,
    token:       purchaseToken,
  });
  const d = response.data;
  // P0 fix 2: never invent an expiry. A response without one (e.g. a pending
  // purchase) is not proof of a paid period, so fail instead of granting 30 days.
  const expiryTime = d.lineItems?.[0]?.expiryTime;
  if (!expiryTime) {
    throw new Error(`Google subscription has no expiryTime (state=${d.subscriptionState ?? "unknown"})`);
  }
  console.log(
    `[billing:sub] Google API v2 response: ` +
    `state=${d.subscriptionState} orderId=${d.latestOrderId} expiry=${expiryTime}`,
  );
  return {
    startTime:    d.startTime ?? new Date().toISOString(),
    expiryTime,
    // lineItems[0].autoRenewingPlan is absent when subscription is cancelled
    autoRenewing: d.lineItems?.[0]?.autoRenewingPlan?.autoRenewEnabled ?? false,
    orderId:      d.latestOrderId ?? "",
    // Fix C: set by Google when client passes applicationUsername to offer.order()
    obfuscatedExternalAccountId:
      d.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? undefined,
    state: d.subscriptionState ?? undefined,
  };
}

// ─── Verification failure classification (P0 fix 5) ─────────────────────────
/**
 * Only Google's definitive "this token is not a valid purchase" answers are
 * permanent. Quota (429), server errors (5xx), timeouts, and our own
 * credential/config problems (401/403) are retryable: the player paid, and
 * the next verify attempt must be allowed to succeed.
 */
export function googleVerifyFailureStatus(err: unknown): "rejected" | "failed_retryable" {
  const e = err as { response?: { status?: unknown }; status?: unknown; code?: unknown } | null;
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  if (status === 400 || status === 404 || status === 410) return "rejected";
  return "failed_retryable";
}

// ─── Acknowledge (consume) consumable ────────────────────────────────────────
/**
 * Consumes (acknowledges) a Google Play purchase so it becomes re-purchasable.
 * Must be called after Stripes are credited. Google auto-refunds unacknowledged
 * purchases after 3 days.
 */
export async function acknowledgeGooglePlayPurchase(
  productId:     string,
  purchaseToken: string,
): Promise<void> {
  if (TEST_MODE) {
    console.log(`[billing] TEST_MODE: skipping acknowledge for ${productId}`);
    return;
  }
  const credJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!credJson) return;
  const { androidpublisher, auth: gAuth } = await import("@googleapis/androidpublisher");
  const credentials = JSON.parse(credJson);
  const auth = new gAuth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  const androidPublisher = androidpublisher({ version: "v3", auth });
  await androidPublisher.purchases.products.consume({
    packageName: PACKAGE_NAME,
    productId,
    token: purchaseToken,
  });
  console.log(`[billing] acknowledged (consumed): ${productId}`);
}

// ─── Subscription lifecycle handlers ─────────────────────────────────────────
// All handlers are imported and called from routes.ts.
// They rely on storage methods injected at call-time to avoid circular imports.

import { storage } from "./storage";

/**
 * processSubscriptionPurchase — idempotent on purchaseToken.
 * Called by POST /api/billing/verify-subscription.
 */
export async function processSubscriptionPurchase(
  playerId:      string,
  productId:     string,
  purchaseToken: string,
  platform:      SubscriptionPlatform = "google_play",
  appleData?:    ApplePurchaseData,
): Promise<{
  idempotent:    boolean;
  tier:          SubscriptionTier;
  expiresAt:     Date;
  stripesGranted: number;
}> {
  const product = SUBSCRIPTION_PRODUCTS[productId];
  if (!product) throw new Error(`Unknown subscription product: ${productId}`);

  // Idempotency + renewal path. Google re-sends the same purchase token on every
  // app launch; Apple re-sends the originalTransactionId with a NEW transactionId
  // on every renewal (P0 fix 3). Both reconcile against the store before answering.
  const existing = await storage.getSubscriptionByToken(purchaseToken);
  if (existing) {
    return answerExistingSubscription(existing, playerId, purchaseToken, platform, appleData);
  }

  let expiresAt: Date;
  let autoRenewing: boolean;
  let accountIdentifier: string | undefined;

  if (platform === "apple_app_store") {
    // Apple transactions have already been authenticated by the App Store
    // Server API in the route. Never send the Apple transaction ID to Google.
    if (!appleData) {
      throw new Error("Apple subscription activation requires Apple verification data");
    }
    if (appleData.productId !== productId) {
      throw new Error("Apple subscription product ID mismatch");
    }
    if (appleData.revocationReason !== undefined) {
      throw new Error("Apple subscription was refunded or revoked");
    }
    if (!appleData.appAccountToken) {
      throw new Error("Purchase authorization failed: Apple account identifier missing");
    }
    if (appleData.appAccountToken !== playerId) {
      throw new Error("Purchase authorization failed: Apple account ID mismatch");
    }
    if (!appleData.expiresDate) {
      throw new Error("Apple subscription verification missing expiration date");
    }
    expiresAt = new Date(appleData.expiresDate);
    if (!Number.isFinite(expiresAt.getTime())) {
      throw new Error("Apple subscription verification returned an invalid expiration date");
    }
    // Apple's renewal payload reports autoRenewStatus as 1/0 when available.
    // A newly activated auto-renewable subscription should otherwise be
    // considered renewing until Apple tells us it has been turned off.
    autoRenewing = appleData.autoRenewing ?? true;
    accountIdentifier = appleData.appAccountToken;
  } else {
    // Google transactions are verified here and remain fail-closed to the
    // authenticated player account.
    const subData = await verifyGooglePlaySubscription(productId, purchaseToken);
    if (!(TEST_MODE && purchaseToken.startsWith("test_"))) {
      if (!subData.obfuscatedExternalAccountId) {
        console.log(
          `[BILLING_AUTHZ] obfuscatedExternalAccountId missing — ` +
          `player=${playerId.slice(0, 8)} product=${productId}`,
        );
        throw new Error("Purchase authorization failed: account identifier missing");
      }
      if (subData.obfuscatedExternalAccountId !== playerId) {
        console.log(
          `[BILLING_AUTHZ] mismatch: session=${playerId.slice(0, 8)} ` +
          `purchase=${subData.obfuscatedExternalAccountId.slice(0, 8)} product=${productId}`,
        );
        throw new Error("Purchase authorization failed: account ID mismatch");
      }
    }
    // Google Play v2 returns expiryTime as an ISO 8601 string.
    expiresAt = new Date(subData.expiryTime);
    autoRenewing = subData.autoRenewing;
    accountIdentifier = subData.obfuscatedExternalAccountId;
  }

  // P0 fix 9: one transaction for row, tier, Stripes, frame, audit and event.
  const { created, subscription } = await storage.activateSubscriptionAtomic({
    playerId,
    tier:          product.tier,
    billingPeriod: product.billingPeriod,
    productId,
    purchaseToken,
    expiresAt,
    autoRenewing,
    stripes:       product.stripesOnStart,
    frameId:       product.frameId,
    platform,
    auditMetadata: {
      productId,
      purchaseToken:     purchaseToken.slice(0, 20),
      platform,
      accountIdentifier: accountIdentifier?.slice(0, 20),
    },
  });
  if (!created) {
    // A concurrent request activated the same token first.
    return answerExistingSubscription(subscription, playerId, purchaseToken, platform, appleData);
  }

  console.log(
    `[billing:sub] activated player=${playerId} tier=${product.tier} ` +
    `expires=${expiresAt.toISOString()} stripes=+${product.stripesOnStart}`
  );

  return {
    idempotent:    false,
    tier:          product.tier,
    expiresAt,
    stripesGranted: product.stripesOnStart,
  };
}

/** Response for a token we already hold. Response shape is unchanged for
 *  native 1.10; a renewal now actually extends expiry and grants Stripes. */
async function answerExistingSubscription(
  existing:      Subscription,
  playerId:      string,
  purchaseToken: string,
  platform:      SubscriptionPlatform,
  appleData?:    ApplePurchaseData,
): Promise<{ idempotent: boolean; tier: SubscriptionTier; expiresAt: Date; stripesGranted: number }> {
  let stripesGranted = 0;
  if (existing.playerId !== playerId) {
    // Same store account signed into a different game account. Keep the old
    // response (1.10 compatibility) but never reconcile on another player's behalf.
    console.log(
      `[BILLING_AUTHZ] subscription token held by another player — ` +
      `session=${playerId.slice(0, 8)} owner=${existing.playerId.slice(0, 8)}`,
    );
  } else {
    try {
      if (platform === "apple_app_store" && appleData) {
        stripesGranted = (await reconcileAppleSubscription(appleData)).stripesGranted;
      } else if (platform === "google_play" && !(TEST_MODE && purchaseToken.startsWith("test_"))) {
        stripesGranted = (await reconcileGoogleSubscription(purchaseToken)).stripesGranted;
      }
    } catch (err: any) {
      // Never fail an idempotent re-verify on a store hiccup; the sweeper retries.
      console.warn(`[billing:sub] reconcile on re-verify failed: ${err?.message ?? err}`);
    }
  }
  const fresh = (await storage.getSubscriptionByToken(purchaseToken)) ?? existing;
  return {
    idempotent:     stripesGranted === 0,
    tier:           fresh.tier as SubscriptionTier,
    expiresAt:      fresh.expiresAt ?? new Date(),
    stripesGranted,
  };
}

// ─── Google reconciliation (P0 fix 2) ─────────────────────────────────────────
// Webhook bodies are only a hint. Every Google lifecycle change is decided by a
// fresh purchases.subscriptionsv2.get, and every Stripes grant is keyed on the
// period Google reports — so a forged, replayed or redelivered message can at
// most trigger a harmless re-read.

export interface ReconcileOutcome {
  action:         string;
  stripesGranted: number;
}

const GOOGLE_NOTIFICATION_REVOKED = 13;
const EXPIRY_TOLERANCE_MS = 60_000;

export async function reconcileGoogleSubscription(
  purchaseToken:     string,
  notificationType?: number,
): Promise<ReconcileOutcome> {
  const sub = await storage.getSubscriptionByToken(purchaseToken);
  if (!sub) return { action: "unknown_token", stripesGranted: 0 };
  const product = SUBSCRIPTION_PRODUCTS[sub.productId];
  if (!product) return { action: "unknown_product", stripesGranted: 0 };

  if (notificationType === GOOGLE_NOTIFICATION_REVOKED) {
    await handleSubscriptionRefund(purchaseToken);
    return { action: "revoked", stripesGranted: 0 };
  }

  // Throws on API failure — webhook callers answer 5xx so Pub/Sub retries.
  const g = await verifyGooglePlaySubscription(sub.productId, purchaseToken);
  if (g.obfuscatedExternalAccountId && g.obfuscatedExternalAccountId !== sub.playerId) {
    console.log(`[BILLING_AUTHZ] reconcile: account mismatch sub=${sub.id.slice(0, 8)}`);
    return { action: "account_mismatch", stripesGranted: 0 };
  }

  const apiExpiry    = new Date(g.expiryTime);
  const storedExpiry = sub.expiresAt?.getTime() ?? 0;
  const state        = g.state ?? "SUBSCRIPTION_STATE_UNSPECIFIED";

  // A paid period Google reports beyond our stored expiry is credited once —
  // also when the player cancelled auto-renew after that renewal was charged.
  const paidPeriodState = state === "SUBSCRIPTION_STATE_ACTIVE" || state === "SUBSCRIPTION_STATE_CANCELED";
  if (paidPeriodState && apiExpiry.getTime() > storedExpiry + EXPIRY_TOLERANCE_MS) {
    const credited = await storage.applySubscriptionPeriodCredit({
      creditKey:      `google:${purchaseToken}:${apiExpiry.toISOString()}`,
      subscriptionId: sub.id,
      playerId:       sub.playerId,
      tier:           product.tier,
      productId:      sub.productId,
      billingPeriod:  product.billingPeriod,
      newExpiry:      apiExpiry,
      stripes:        product.stripesMonthly,
      frameId:        product.frameId,
      platform:       "google_play",
      autoRenewing:   g.autoRenewing,
      eventData:      { source: "google_reconcile", orderId: g.orderId },
    });
    if (credited) {
      if (state === "SUBSCRIPTION_STATE_CANCELED") {
        await storage.syncSubscriptionState(sub.id, { status: "canceled", autoRenewing: false });
      }
      console.log(`[billing:sub] renewed player=${sub.playerId} tier=${product.tier} newExpiry=${apiExpiry.toISOString()}`);
      return { action: "renewed", stripesGranted: product.stripesMonthly };
    }
  }

  switch (state) {
    case "SUBSCRIPTION_STATE_ACTIVE": {
      await storage.syncSubscriptionState(sub.id, { status: "active", autoRenewing: g.autoRenewing });
      if (sub.status !== "active" && sub.expiresAt) {
        // Recovered from grace / hold without a new period.
        await storage.setPlayerSubscriptionTier(sub.playerId, product.tier, sub.expiresAt);
        await storage.forceEquipFrame(sub.playerId, product.frameId);
        await storage.logSubscriptionEvent({
          playerId: sub.playerId, subscriptionId: sub.id, eventType: "recovered", eventData: { tier: product.tier },
        });
        return { action: "recovered", stripesGranted: 0 };
      }
      return { action: "no_change", stripesGranted: 0 };
    }
    case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD":
      await storage.syncSubscriptionState(sub.id, { status: "in_grace_period", autoRenewing: g.autoRenewing });
      return { action: "grace_period", stripesGranted: 0 };
    case "SUBSCRIPTION_STATE_CANCELED":
      if (apiExpiry.getTime() <= Date.now()) {
        await handleSubscriptionExpiration(purchaseToken);
        return { action: "expired", stripesGranted: 0 };
      }
      await storage.syncSubscriptionState(sub.id, { status: "canceled", autoRenewing: false });
      return { action: "canceled", stripesGranted: 0 };
    case "SUBSCRIPTION_STATE_ON_HOLD":
    case "SUBSCRIPTION_STATE_PAUSED":
      if (sub.status !== "on_hold") await handleSubscriptionOnHold(purchaseToken);
      return { action: "on_hold", stripesGranted: 0 };
    case "SUBSCRIPTION_STATE_EXPIRED":
      await handleSubscriptionExpiration(purchaseToken);
      return { action: "expired", stripesGranted: 0 };
    default:
      return { action: `ignored:${state}`, stripesGranted: 0 };
  }
}

/** Kept for existing imports. RENEWED is now decided by Google, not the message. */
export async function handleSubscriptionRenewal(purchaseToken: string): Promise<void> {
  await reconcileGoogleSubscription(purchaseToken, 2);
}

/**
 * handleSubscriptionCancellation — called on SUBSCRIPTION_CANCELED webhook.
 * Marks auto_renewing=false and status=canceled. Benefits continue until expires_at.
 */
export async function handleSubscriptionCancellation(purchaseToken: string): Promise<void> {
  const sub = await storage.getSubscriptionByToken(purchaseToken);
  if (!sub) return;

  await storage.updateSubscriptionStatus(sub.id, "canceled", { autoRenewing: false, canceledAt: new Date() });

  await storage.logSubscriptionEvent({
    playerId:       sub.playerId,
    subscriptionId: sub.id,
    eventType:      "canceled",
    eventData:      { expiresAt: sub.expiresAt?.toISOString() },
  });

  console.log(`[billing:sub] canceled player=${sub.playerId} benefits until ${sub.expiresAt?.toISOString()}`);
}

/**
 * handleSubscriptionExpiration — called on SUBSCRIPTION_EXPIRED webhook.
 * Clears tier on player, unequips subscription frame, restores previous frame.
 */
export async function handleSubscriptionExpiration(purchaseToken: string): Promise<void> {
  const sub = await storage.getSubscriptionByToken(purchaseToken);
  if (!sub) return;
  if (sub.status === "expired" || sub.status === "revoked") return;

  await storage.updateSubscriptionStatus(sub.id, "expired", {});
  await releaseSubscriptionBenefits(sub);

  await storage.logSubscriptionEvent({
    playerId:       sub.playerId,
    subscriptionId: sub.id,
    eventType:      "expired",
    eventData:      { tier: sub.tier },
  });

  console.log(`[billing:sub] expired player=${sub.playerId} tier=${sub.tier} frame restored`);
}

/**
 * handleSubscriptionGracePeriod — called on SUBSCRIPTION_IN_GRACE_PERIOD webhook.
 * Benefits continue during grace period; sets status but keeps tier active.
 */
export async function handleSubscriptionGracePeriod(purchaseToken: string): Promise<void> {
  const sub = await storage.getSubscriptionByToken(purchaseToken);
  if (!sub) return;

  await storage.updateSubscriptionStatus(sub.id, "in_grace_period", {});

  await storage.logSubscriptionEvent({
    playerId:       sub.playerId,
    subscriptionId: sub.id,
    eventType:      "grace_period_entered",
    eventData:      { expiresAt: sub.expiresAt?.toISOString() },
  });

  console.log(`[billing:sub] grace_period player=${sub.playerId}`);
}

/**
 * handleSubscriptionOnHold — called on SUBSCRIPTION_ON_HOLD webhook.
 * Benefits PAUSED — tier cleared but subscription row kept.
 */
export async function handleSubscriptionOnHold(purchaseToken: string): Promise<void> {
  const sub = await storage.getSubscriptionByToken(purchaseToken);
  if (!sub) return;

  await storage.updateSubscriptionStatus(sub.id, "on_hold", {});
  await storage.clearPlayerSubscriptionTier(sub.playerId);

  await storage.logSubscriptionEvent({
    playerId:       sub.playerId,
    subscriptionId: sub.id,
    eventType:      "on_hold",
    eventData:      {},
  });

  console.log(`[billing:sub] on_hold player=${sub.playerId} benefits paused`);
}

/**
 * handleSubscriptionRecovered — called on SUBSCRIPTION_RECOVERED webhook.
 * Player fixed payment. Re-activate tier.
 */
export async function handleSubscriptionRecovered(purchaseToken: string): Promise<void> {
  // P0 fix 2: decided by Google's current state, not by the message.
  await reconcileGoogleSubscription(purchaseToken, 1);
}

/**
 * handleSubscriptionRefund — called on SUBSCRIPTION_REVOKED webhook.
 * Immediate revocation: clear tier, debit Stripes granted in current cycle,
 * unequip subscription frame.
 */
export async function handleSubscriptionRefund(purchaseToken: string): Promise<void> {
  const sub = await storage.getSubscriptionByToken(purchaseToken);
  if (!sub) return;

  // P0 fix 2: conditional transition — a redelivered REVOKED can't claw back twice.
  if (!await storage.markSubscriptionRevoked(sub.id)) return;
  await releaseSubscriptionBenefits(sub);

  // Debit Stripes granted in current billing cycle
  if (sub.stripesGrantedCurrentCycle > 0) {
    await storage.debitStripes(
      sub.playerId,
      sub.stripesGrantedCurrentCycle,
      `subscription:${sub.tier}:refund_clawback`,
    );
  }

  await storage.logSubscriptionEvent({
    playerId:       sub.playerId,
    subscriptionId: sub.id,
    eventType:      "refunded",
    eventData:      { tier: sub.tier, stripesDebited: sub.stripesGrantedCurrentCycle },
  });

  console.log(
    `[billing:sub] refunded player=${sub.playerId} tier=${sub.tier} ` +
    `stripes_debited=${sub.stripesGrantedCurrentCycle}`
  );
}

/** Clears the tier unless another unexpired subscription still entitles the player. */
async function releaseSubscriptionBenefits(sub: Subscription): Promise<void> {
  const other = await storage.getLiveSubscriptionForPlayer(sub.playerId, sub.id);
  if (other?.expiresAt) {
    await storage.setPlayerSubscriptionTier(sub.playerId, other.tier as SubscriptionTier, other.expiresAt);
    return;
  }
  await storage.clearPlayerSubscriptionTier(sub.playerId);
  await storage.restorePreviousFrame(sub.playerId, sub.previousFrameId);
}

// ─── Apple App Store Server API ───────────────────────────────────────────────
// Verifies Apple IAP consumables via the App Store Server API (REST v1, JWT auth).
// No new packages required — JWT signing uses Node's built-in `crypto` module.
//
// Required env vars (set in Replit Secrets when Apple credentials are available):
//   APPLE_KEY_ID      — 10-character key ID from App Store Connect → Users & Access → Keys
//   APPLE_ISSUER_ID   — Issuer UUID shown at the top of the Keys page
//   APPLE_PRIVATE_KEY — Full ES256 PEM private key (contents of the downloaded .p8 file)
//   APPLE_BUNDLE_ID   — App bundle identifier, e.g. com.dgmentertainment.poker
//
// If any credential is missing the function throws a clear error (logged but never crashes
// the server). The route handler catches it and returns HTTP 402 to the client.

import crypto from 'crypto';

// Keep the upstream deadline comfortably inside the client's 30-second
// verification deadline so timeout errors reach the UI before it aborts.
const APPLE_API_TIMEOUT_MS = 20_000;

function getAppleCredentials(): { keyId: string; issuerId: string; privateKey: string; bundleId: string } | null {
  const keyId      = process.env.APPLE_KEY_ID;
  const issuerId   = process.env.APPLE_ISSUER_ID;
  const privateKey = process.env.APPLE_PRIVATE_KEY;
  const bundleId   = process.env.APPLE_BUNDLE_ID;
  if (!keyId || !issuerId || !privateKey || !bundleId) {
    const missing = (['APPLE_KEY_ID', 'APPLE_ISSUER_ID', 'APPLE_PRIVATE_KEY', 'APPLE_BUNDLE_ID'] as const)
      .filter(k => !process.env[k]);
    console.warn(`[billing:apple] Apple IAP disabled — missing env vars: ${missing.join(', ')}`);
    return null;
  }
  return { keyId, issuerId, privateKey, bundleId };
}

/** Build an App Store Server API JWT signed with ES256 via Node's built-in crypto. */
function buildAppleJWT(keyId: string, issuerId: string, privateKeyPem: string, bundleId: string): string {
  const header  = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' })).toString('base64url');
  const now     = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    iss: issuerId, iat: now, exp: now + 3600,
    aud: 'appstoreconnect-v1', bid: bundleId,
  })).toString('base64url');
  const signer = crypto.createSign('SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  // dsaEncoding: 'ieee-p1363' produces the compact r||s signature format required by JWA ES256
  const sig = signer.sign({ key: privateKeyPem, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

/** Decode a JWS string (Apple-signed transaction info) without re-verifying Apple's signature.
 *  The payload is fetched over HTTPS from Apple's own servers so the transport provides trust. */
function decodeAppleJWS(jws: string): Record<string, unknown> {
  const parts = jws.split('.');
  if (parts.length !== 3) throw new Error('Invalid JWS format (expected 3 dot-separated segments)');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

/**
 * Extracts a transaction id from an App Store Server Notification v2 body.
 * Neither JWS here is treated as proof: the refund handler must fetch the
 * transaction from Apple's Server API and check its revocation and account.
 */
export function extractAppleNotificationTransactionId(signedPayload: string): string {
  const notification = decodeAppleJWS(signedPayload);
  const data = notification["data"] as Record<string, unknown> | undefined;
  const signedTransactionInfo = data?.["signedTransactionInfo"];
  if (typeof signedTransactionInfo !== "string") {
    throw new Error("Apple notification is missing signed transaction information");
  }
  const transaction = decodeAppleJWS(signedTransactionInfo);
  if (typeof transaction["transactionId"] !== "string" || !transaction["transactionId"]) {
    throw new Error("Apple notification is missing transactionId");
  }
  return transaction["transactionId"];
}

export interface ApplePurchaseData {
  transactionId:         string;
  originalTransactionId: string;
  productId:             string;
  bundleId:              string;
  purchaseDate:          number;   // epoch ms
  expiresDate?:          number;   // epoch ms; present for auto-renewable subscriptions
  quantity:              number;
  type:                  string;   // "Consumable" | "Non-Consumable" | "Auto-Renewable Subscription" | etc.
  revocationReason?:     number;   // present when Apple has refunded / revoked the purchase
  appAccountToken?:      string;   // UUID sent by the client via store.applicationUsername (links to player)
  autoRenewing?:         boolean;  // derived from Apple's autoRenewStatus when renewal info is available
  graceExpiresDate?:     number;   // P0 fix 3: set only while Apple reports billing grace (status 4)
  environment:           'Sandbox' | 'Production';
}

/**
 * Verifies an Apple App Store transaction via the App Store Server API.
 * Tries production first; automatically falls back to sandbox for TestFlight / dev builds.
 * Returns parsed transaction data on success; throws a descriptive Error on any failure.
 *
 * When Apple credentials are not configured the thrown message says exactly which env vars to set.
 * The route catches it and returns HTTP 402 so the server never crashes at startup or at runtime.
 */
export async function verifyAppleAppStorePurchase(transactionId: string): Promise<ApplePurchaseData> {
  console.log(`[billing:apple] verify start: transactionIdPresent=${Boolean(transactionId)}`);

  const creds = getAppleCredentials();
  if (!creds) {
    throw new Error(
      'Apple IAP credentials not configured — set APPLE_KEY_ID, APPLE_ISSUER_ID, ' +
      'APPLE_PRIVATE_KEY, and APPLE_BUNDLE_ID in Replit Secrets',
    );
  }

  const jwt = buildAppleJWT(creds.keyId, creds.issuerId, creds.privateKey, creds.bundleId);

  // Try production first; fall back to sandbox for TestFlight and development builds.
  const endpoints: { env: 'Production' | 'Sandbox'; base: string }[] = [
    { env: 'Production', base: 'https://api.storekit.itunes.apple.com'         },
    { env: 'Sandbox',    base: 'https://api.storekit-sandbox.itunes.apple.com' },
  ];

  let lastErr: Error | null = null;
  const deadline = Date.now() + APPLE_API_TIMEOUT_MS;
  for (const { env, base } of endpoints) {
    const url  = `${base}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`;
    let resp: Response;
    try {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new DOMException('Apple verification deadline exceeded', 'TimeoutError');
      }
      resp = await fetch(url, {
        headers: { Authorization: `Bearer ${jwt}` },
        signal: AbortSignal.timeout(remainingMs),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new Error(`Apple App Store Server API (${env}) timed out after ${APPLE_API_TIMEOUT_MS / 1000} seconds`);
      }
      throw err;
    }

    if (resp.status === 404) {
      lastErr = new Error(`Transaction not found on Apple ${env}`);
      continue; // try the other environment
    }
    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`Apple App Store Server API (${env}) returned ${resp.status}: ${body.slice(0, 200)}`);
    }

    const body = await resp.json() as {
      signedTransactionInfo?: string;
      signedRenewalInfo?: string;
    };
    if (!body.signedTransactionInfo) {
      throw new Error(`Apple API (${env}) response missing signedTransactionInfo field`);
    }

    const tx = decodeAppleJWS(body.signedTransactionInfo) as Record<string, any>;
    const renewal = body.signedRenewalInfo
      ? decodeAppleJWS(body.signedRenewalInfo) as Record<string, any>
      : undefined;
    const autoRenewStatus =
      renewal?.['autoRenewStatus'] ??
      tx['autoRenewStatus'] ??
      tx['autoRenewing'];
    const autoRenewing =
      autoRenewStatus === true || autoRenewStatus === 1 || autoRenewStatus === '1'
        ? true
        : autoRenewStatus === false || autoRenewStatus === 0 || autoRenewStatus === '0'
          ? false
          : undefined;

    if (tx['bundleId'] !== creds.bundleId) {
      throw new Error(
        `Apple transaction bundleId mismatch: expected ${creds.bundleId}, got ${tx['bundleId']}`,
      );
    }

    console.log(
      `[billing:apple] verified (${env}): product=${tx['productId']} ` +
      `type=${tx['type']} revoked=${tx['revocationReason'] ?? 'none'}`,
    );

    return {
      transactionId:         tx['transactionId']         ?? transactionId,
      originalTransactionId: tx['originalTransactionId'] ?? transactionId,
      productId:             tx['productId']             ?? '',
      bundleId:              tx['bundleId']              ?? '',
      purchaseDate:          tx['purchaseDate']          ?? Date.now(),
      expiresDate:           tx['expiresDate'],
      quantity:              tx['quantity']              ?? 1,
      type:                  tx['type']                  ?? 'Consumable',
      revocationReason:      tx['revocationReason'],
      appAccountToken:       tx['appAccountToken'],
      autoRenewing,
      environment:           env,
    };
  }

  throw lastErr ?? new Error(`Apple transaction ${transactionId} not found on any Apple environment`);
}

// ─── Apple subscription lifecycle (P0 fix 3) ──────────────────────────────────
// Every decision uses transaction data fetched from the App Store Server API
// over TLS (verifyAppleAppStorePurchase / fetchAppleSubscriptionStatus). A
// notification body is only a lookup key, so it needs no JWS chain check.

export function isAppleSubscriptionProduct(productId: string): boolean {
  return (Object.values(APPLE_SUBSCRIPTION_PRODUCTS) as string[]).includes(productId);
}

export async function reconcileAppleSubscription(apple: ApplePurchaseData): Promise<ReconcileOutcome> {
  const sub = await storage.getSubscriptionByToken(apple.originalTransactionId);
  if (!sub) return { action: "unknown_subscription", stripesGranted: 0 };
  if (!isApplePurchaseAccountBound(apple.appAccountToken, sub.playerId)) {
    console.log(`[BILLING_AUTHZ] apple reconcile: account mismatch sub=${sub.id.slice(0, 8)}`);
    return { action: "account_mismatch", stripesGranted: 0 };
  }
  // Upgrades/crossgrades inside the subscription group keep originalTransactionId
  // but change productId, so the product comes from Apple, not from our row.
  const product = SUBSCRIPTION_PRODUCTS[apple.productId] ?? SUBSCRIPTION_PRODUCTS[sub.productId];
  if (!product) return { action: "unknown_product", stripesGranted: 0 };

  if (apple.revocationReason !== undefined) {
    await handleSubscriptionRefund(sub.purchaseToken);
    return { action: "revoked", stripesGranted: 0 };
  }
  if (!apple.expiresDate) return { action: "no_expiry", stripesGranted: 0 };
  if (apple.graceExpiresDate && apple.graceExpiresDate > Date.now()) {
    // Billing grace: benefits continue, nothing is credited until Apple renews.
    if (sub.status !== "in_grace_period") await storage.syncSubscriptionState(sub.id, { status: "in_grace_period" });
    return { action: "grace_period", stripesGranted: 0 };
  }

  const storedExpiry = sub.expiresAt?.getTime() ?? 0;
  if (apple.expiresDate > storedExpiry + EXPIRY_TOLERANCE_MS) {
    const newExpiry = new Date(apple.expiresDate);
    const credited = await storage.applySubscriptionPeriodCredit({
      creditKey:      `apple:${apple.transactionId}`,
      subscriptionId: sub.id,
      playerId:       sub.playerId,
      tier:           product.tier,
      productId:      SUBSCRIPTION_PRODUCTS[apple.productId] ? apple.productId : sub.productId,
      billingPeriod:  product.billingPeriod,
      newExpiry,
      stripes:        product.stripesMonthly,
      frameId:        product.frameId,
      platform:       "apple_app_store",
      autoRenewing:   apple.autoRenewing,
      eventData:      { source: "apple_reconcile", environment: apple.environment },
    });
    if (credited) {
      console.log(`[billing:apple-sub] renewed player=${sub.playerId} tier=${product.tier} newExpiry=${newExpiry.toISOString()}`);
      return { action: "renewed", stripesGranted: product.stripesMonthly };
    }
    await storage.syncSubscriptionState(sub.id, { status: "active", expiresAt: newExpiry });
    return { action: "expiry_synced", stripesGranted: 0 };
  }

  if (apple.expiresDate <= Date.now()) {
    await handleSubscriptionExpiration(sub.purchaseToken);
    return { action: "expired", stripesGranted: 0 };
  }
  if (apple.autoRenewing === false && sub.status === "active") {
    await storage.syncSubscriptionState(sub.id, { status: "canceled", autoRenewing: false });
    return { action: "canceled", stripesGranted: 0 };
  }
  return { action: "no_change", stripesGranted: 0 };
}

/**
 * Latest transaction for a subscription, via App Store Server API
 * "Get All Subscription Statuses". Used by the sweeper, which only holds the
 * originalTransactionId. During Apple's billing grace period (status 4) the
 * grace end is returned as graceExpiresDate so benefits continue through grace.
 * Returns null when Apple has no record in either environment.
 */
export async function fetchAppleSubscriptionStatus(originalTransactionId: string): Promise<ApplePurchaseData | null> {
  const creds = getAppleCredentials();
  if (!creds) throw new Error("Apple IAP credentials not configured");
  const jwt = buildAppleJWT(creds.keyId, creds.issuerId, creds.privateKey, creds.bundleId);
  const endpoints: { env: 'Production' | 'Sandbox'; base: string }[] = [
    { env: 'Production', base: 'https://api.storekit.itunes.apple.com'         },
    { env: 'Sandbox',    base: 'https://api.storekit-sandbox.itunes.apple.com' },
  ];
  for (const { env, base } of endpoints) {
    const resp = await fetch(`${base}/inApps/v1/subscriptions/${encodeURIComponent(originalTransactionId)}`, {
      headers: { Authorization: `Bearer ${jwt}` },
      signal:  AbortSignal.timeout(APPLE_API_TIMEOUT_MS),
    });
    if (resp.status === 404) continue;
    if (!resp.ok) {
      throw new Error(`Apple subscription status (${env}) returned ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
    }
    const body = await resp.json() as {
      bundleId?: string;
      data?: { lastTransactions?: { status?: number; originalTransactionId?: string; signedTransactionInfo?: string; signedRenewalInfo?: string }[] }[];
    };
    if (body.bundleId && body.bundleId !== creds.bundleId) {
      throw new Error(`Apple subscription status bundleId mismatch: ${body.bundleId}`);
    }
    const last = (body.data ?? [])
      .flatMap(g => g.lastTransactions ?? [])
      .find(t => t.originalTransactionId === originalTransactionId);
    if (!last?.signedTransactionInfo) return null;

    const tx = decodeAppleJWS(last.signedTransactionInfo) as Record<string, any>;
    const renewal = last.signedRenewalInfo ? decodeAppleJWS(last.signedRenewalInfo) as Record<string, any> : undefined;
    if (tx['bundleId'] !== creds.bundleId) throw new Error('Apple transaction bundleId mismatch');
    const graceEnd = last.status === 4 ? Number(renewal?.['gracePeriodExpiresDate'] ?? 0) : 0;
    const autoRenewStatus = renewal?.['autoRenewStatus'];
    return {
      transactionId:         tx['transactionId'],
      originalTransactionId: tx['originalTransactionId'] ?? originalTransactionId,
      productId:             tx['productId'] ?? '',
      bundleId:              tx['bundleId'] ?? '',
      purchaseDate:          tx['purchaseDate'] ?? Date.now(),
      expiresDate:           tx['expiresDate'],
      graceExpiresDate:      graceEnd > 0 ? graceEnd : undefined,
      quantity:              tx['quantity'] ?? 1,
      type:                  tx['type'] ?? 'Auto-Renewable Subscription',
      revocationReason:      tx['revocationReason'],
      appAccountToken:       tx['appAccountToken'],
      autoRenewing:          autoRenewStatus === 1 ? true : autoRenewStatus === 0 ? false : undefined,
      environment:           env,
    };
  }
  return null;
}

// ─── Yearly plans: monthly Stripes drip (P1 fix 10) ───────────────────────────
// A yearly plan's stripesMonthly is granted every month, not once a year.
// Month 0 of each yearly cycle is the activation/renewal grant (credited by
// activateSubscriptionAtomic / applySubscriptionPeriodCredit); months 1–11 are
// granted here. Months are counted from the subscription's startedAt, which
// never changes, so the idempotency key survives expiry re-syncs, grace periods
// and renewals. A missed run catches up on every elapsed month of the current
// yearly cycle (never earlier cycles).

const DAY_MS = 24 * 60 * 60 * 1000;
export const YEARLY_DRIP_INTERVAL_MS = (365 * DAY_MS) / 12;   // ≈ 30.42 days

/** Absolute month indexes (since startedAt) due a drip grant at `now`. */
export function dueYearlyDripMonths(startedAt: Date, now: Date): number[] {
  const elapsed = now.getTime() - startedAt.getTime();
  if (elapsed <= 0) return [];
  const current = Math.floor(elapsed / YEARLY_DRIP_INTERVAL_MS);
  const cycleStart = current - (current % 12);
  const due: number[] = [];
  for (let k = cycleStart + 1; k <= current; k++) due.push(k);   // k % 12 === 0 is the renewal grant
  return due;
}

export async function runYearlyStripesDrip(now: Date = new Date()): Promise<{ checked: number; granted: number }> {
  const subs = await storage.getYearlySubscriptionsForDrip(now);
  let granted = 0;
  for (const sub of subs) {
    const product = SUBSCRIPTION_PRODUCTS[sub.productId];
    if (!product || product.billingPeriod !== "yearly" || !sub.startedAt) continue;
    for (const month of dueYearlyDripMonths(sub.startedAt, now)) {
      const credited = await storage.applySubscriptionDripCredit({
        creditKey:      `drip:${sub.id}:${month}`,
        subscriptionId: sub.id,
        playerId:       sub.playerId,
        tier:           product.tier,
        stripes:        product.stripesMonthly,
        eventData:      { month, productId: sub.productId },
      });
      if (credited) granted++;
    }
  }
  if (granted > 0) console.log(`[billing:drip] yearly monthly grants=${granted} subs=${subs.length}`);
  return { checked: subs.length, granted };
}
