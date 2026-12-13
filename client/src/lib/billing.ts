// ─── Client-side billing ──────────────────────────────────────────────────────
// Wraps cordova-plugin-purchase (CdvPurchase) for Google Play Billing.
// Falls back to a no-op stub in web/development environments.
//
// NATIVE SETUP REQUIRED (once Android project is configured):
//   npm install cordova-plugin-purchase
//   npx cap sync android
//   In android/app/build.gradle: add Google Play Billing library dependency
//   In Play Console: register the 5 consumable + 4 subscription product IDs
//   Set GOOGLE_PLAY_SERVICE_ACCOUNT_JSON + GOOGLE_PLAY_PACKAGE_NAME on server
//
// The consumable purchase flow:
//   1. billing.initialize() — connect to Play Billing, load product prices
//   2. billing.purchase(productId) — launch native payment sheet
//   3. On success → server verifies token → grants Stripes → billing.finish()
//
// The subscription purchase flow:
//   1. billing.launchSubscriptionPurchase(productId) — launch native sheet
//   2. On success → server verifies token via verify-subscription → activates tier

import { apiUrl } from "./apiConfig";
import { getSessionToken } from "./session";
import { ensurePlayerIdentity } from "./persistence";
import {
  APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID,
  APPLE_SUBSCRIPTION_PRODUCT_IDS,
  APPLE_SUBSCRIPTION_PRODUCTS as APPLE_SUBSCRIPTION_PRODUCT_ID,
  GOOGLE_PERSONAL_CHIP_PRODUCTS,
  APPLE_PERSONAL_CHIP_PRODUCTS,
  GOOGLE_PERSONAL_CHIP_PRODUCT_IDS,
  APPLE_PERSONAL_CHIP_PRODUCT_IDS,
  GOOGLE_SUBSCRIPTION_PRODUCT_ID_LIST,
  CLUB_CHIP_PACK_CATALOG,
  STRIPES_PACK_CATALOG,
  formatUsdCents,
  subscriptionPlanFor,
} from "@shared/billingProducts";

export {
  APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID,
  APPLE_SUBSCRIPTION_PRODUCT_IDS,
  GOOGLE_PERSONAL_CHIP_PRODUCTS,
  APPLE_PERSONAL_CHIP_PRODUCTS,
  GOOGLE_PERSONAL_CHIP_PRODUCT_IDS,
  APPLE_PERSONAL_CHIP_PRODUCT_IDS,
};

const PURCHASE_TIMEOUT_MS = 45_000;
const VERIFICATION_TIMEOUT_MS = 30_000;
const PENDING_PURCHASES_KEY = "cgp_pending_native_products";
const PENDING_CREW_PURCHASES_KEY = "cgp_pending_native_crew_destinations";

function purchaseErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.name === "AbortError") {
    return "Purchase verification timed out. Please check your connection and try again.";
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs = VERIFICATION_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ─── Consumable product catalog ───────────────────────────────────────────────
// P2 fix 21: derived from the shared catalog (shared/billingProducts.ts).
export const STRIPES_PRODUCT_IDS = STRIPES_PACK_CATALOG.map(p => p.googleId);

export type StripesProductId = typeof STRIPES_PRODUCT_IDS[number];

// ─── Club Chip consumable product catalog ────────────────────────────────────
export const CLUB_CHIP_PRODUCT_IDS = CLUB_CHIP_PACK_CATALOG.map(p => p.googleId);

export type ClubChipProductId = typeof CLUB_CHIP_PRODUCT_IDS[number];

export const PERSONAL_CHIP_PRODUCT_IDS = GOOGLE_PERSONAL_CHIP_PRODUCT_IDS;
export const APPLE_PERSONAL_CHIP_PRODUCT_IDS_LIST = APPLE_PERSONAL_CHIP_PRODUCT_IDS;

// ─── Subscription product catalog ────────────────────────────────────────────
export const SUBSCRIPTION_PRODUCT_IDS = GOOGLE_SUBSCRIPTION_PRODUCT_ID_LIST;

export type SubscriptionProductId = typeof SUBSCRIPTION_PRODUCT_IDS[number];

// ─── Apple App Store product catalogs ─────────────────────────────────────────
// These IDs must match App Store Connect exactly — they differ from Google Play IDs.
// Apple Stripes packs mirror the Google Play display configuration.
export const APPLE_STRIPES_PRODUCT_IDS = STRIPES_PACK_CATALOG.map(p => p.appleId);

// ─── Localized store prices (P1 fix 16) ───────────────────────────────────────
// Apple requires the price StoreKit reports for the user's storefront (currency,
// tax-inclusive amount, format). The literal "$x.xx" strings below are only the
// fallback shown before StoreKit has loaded the products (and on web).

function isIOSNative(): boolean {
  return typeof window !== "undefined"
    && (window as any)?.Capacitor?.getPlatform?.() === "ios";
}

/** The storefront-localized price StoreKit reports, or null when unavailable. */
export function appleLocalizedPrice(productId: string): string | null {
  if (!isIOSNative()) return null;
  return storeQuote(productId)?.price ?? null;
}

// ─── Store-reported prices, both platforms (P1 fix 16 part B) ────────────────
export interface StoreQuote {
  price: string;          // formatted by the store for the user's storefront
  priceMicros: number;    // 0 when the store did not report it
  currency: string | null;
}

/** The recurring price phase: an intro or trial phase is never the headline price. */
function recurringPhase(phases: any[] | undefined): any | undefined {
  if (!Array.isArray(phases) || phases.length === 0) return undefined;
  return phases.find(p => p?.recurrenceMode === "INFINITE_RECURRING") ?? phases[phases.length - 1];
}

/** What the store on this device reports for `productId`, or null (web, not loaded,
 *  unknown product). iOS reads the App Store, Android reads Google Play. */
export function storeQuote(productId: string): StoreQuote | null {
  if (typeof window === "undefined") return null;
  const platform = (window as any)?.Capacitor?.getPlatform?.();
  if (platform !== "ios" && platform !== "android") return null;
  const cdv = (window as any).CdvPurchase as typeof CdvPurchase | undefined;
  if (!cdv?.store) return null;
  try {
    const storePlatform = platform === "ios" ? cdv.Platform.APPLE_APPSTORE : cdv.Platform.GOOGLE_PLAY;
    const product: any = cdv.store.get(productId, storePlatform);
    if (!product) return null;
    const phase = recurringPhase(product.getOffer?.()?.pricingPhases) ?? product.pricing;
    const price = phase?.price;
    if (typeof price !== "string" || price.length === 0) return null;
    return {
      price,
      priceMicros: Number.isFinite(phase?.priceMicros) ? Number(phase.priceMicros) : 0,
      currency: typeof phase?.currency === "string" && phase.currency ? phase.currency : null,
    };
  } catch {
    return null;
  }
}

/** Display price: the store's localized price when loaded, else the literal fallback. */
export function storePrice(productId: string | null | undefined, fallback: string): string {
  if (!productId) return fallback;
  return storeQuote(productId)?.price ?? fallback;
}

function formatMicros(micros: number, currency: string): string | null {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(micros / 1_000_000);
  } catch {
    return null;
  }
}

/** Per-month equivalent of a yearly plan in the store's currency, e.g. "€5.42". */
export function storeMonthlyEquivalent(yearlyProductId: string | null | undefined): string | null {
  if (!yearlyProductId) return null;
  const q = storeQuote(yearlyProductId);
  if (!q || q.priceMicros <= 0 || !q.currency) return null;
  return formatMicros(Math.round(q.priceMicros / 12), q.currency);
}

/** Whole-percent saving of yearly vs 12 × monthly, from store micros (same currency only). */
export function storeYearlySavingsPercent(
  monthlyProductId: string | null | undefined,
  yearlyProductId: string | null | undefined,
): number | null {
  if (!monthlyProductId || !yearlyProductId) return null;
  const m = storeQuote(monthlyProductId);
  const y = storeQuote(yearlyProductId);
  if (!m || !y || m.priceMicros <= 0 || y.priceMicros <= 0) return null;
  if (!m.currency || m.currency !== y.currency) return null;
  const pct = Math.round(100 * (1 - y.priceMicros / (12 * m.priceMicros)));
  return pct > 0 ? pct : null;
}

/** Which store processes purchases on this device, for shop copy. */
export function storeName(): "the App Store" | "Google Play" | "your app store" {
  const platform = typeof window !== "undefined" ? (window as any)?.Capacitor?.getPlatform?.() : undefined;
  if (platform === "ios") return "the App Store";
  if (platform === "android") return "Google Play";
  return "your app store";
}

/** Turns `entry[field]` into a getter: localized StoreKit price when loaded,
 *  otherwise the original literal. Existing UI that reads `.price` picks up the
 *  localized value on its next render with no component change. */
function localizePrice<T extends object>(entry: T, field: keyof T & string, productId: string): T {
  const fallback = (entry as any)[field] as string;
  Object.defineProperty(entry, field, {
    enumerable: true,
    configurable: true,
    get: () => appleLocalizedPrice(productId) ?? fallback,
  });
  return entry;
}

// ─── Apple App Store shop display catalog ─────────────────────────────────────
// Keep the iOS UI in lockstep with the App Store Connect product configuration.
export interface AppleStripesShopProduct {
  id: typeof APPLE_STRIPES_PRODUCT_IDS[number];
  name: string;
  price: string;
  stripes: number;
  badge: string | null;
  featured: boolean;
}

const APPLE_STRIPES_SHOP_PRODUCTS_FALLBACK: AppleStripesShopProduct[] = STRIPES_PACK_CATALOG.map(p => ({
  id: p.appleId,
  name: p.name,
  price: formatUsdCents(p.priceCents),
  stripes: p.stripes,
  badge: p.badge,
  featured: p.featured,
}));

/** USD list price of a subscription product, for fallback display. */
function planUsd(productId: string): string {
  const plan = subscriptionPlanFor(productId);
  if (!plan) throw new Error(`No subscription plan for ${productId}`);
  return formatUsdCents(plan.priceCents);
}

export const APPLE_STRIPES_SHOP_PRODUCTS: AppleStripesShopProduct[] =
  APPLE_STRIPES_SHOP_PRODUCTS_FALLBACK.map(p => localizePrice(p, "price", p.id));

export const APPLE_SUBSCRIPTION_PRODUCTS = {
  goldPro: localizePrice({
    id: APPLE_SUBSCRIPTION_PRODUCT_ID.goldProMonthly,
    name: 'Chain Pro',
    price: planUsd(APPLE_SUBSCRIPTION_PRODUCT_ID.goldProMonthly),
    period: 'monthly',
  } as const, "price", APPLE_SUBSCRIPTION_PRODUCT_ID.goldProMonthly),
  diamondElite: localizePrice(localizePrice({
    id: APPLE_SUBSCRIPTION_PRODUCT_ID.diamondEliteMonthly,
    name: 'Diamond Elite',
    price: planUsd(APPLE_SUBSCRIPTION_PRODUCT_ID.diamondEliteMonthly),
    period: 'monthly',
    yearlyId: APPLE_SUBSCRIPTION_PRODUCT_ID.diamondEliteYearly,
    yearlyPrice: planUsd(APPLE_SUBSCRIPTION_PRODUCT_ID.diamondEliteYearly),
    yearlyPeriod: 'yearly',
  } as const, "price", APPLE_SUBSCRIPTION_PRODUCT_ID.diamondEliteMonthly),
    "yearlyPrice", APPLE_SUBSCRIPTION_PRODUCT_ID.diamondEliteYearly),
} as const;

/** P1 fix 16: where each platform manages subscriptions. */
export function subscriptionManagementUrl(): string {
  if (isIOSNative()) return "https://apps.apple.com/account/subscriptions";
  return "https://play.google.com/store/account/subscriptions?package=com.dgmentertainment.poker";
}

export type SubscriptionTier = "gold_pro" | "diamond_elite";

export interface ProductInfo {
  id:           string;
  title:        string;
  description:  string;
  price:        string;  // formatted local currency, e.g. "$9.99"
  priceMicros:  number;
}

export interface PurchaseResult {
  productId:      string;
  purchaseToken:  string;
  orderId:        string;
  stripesGranted: number;
  chipsGranted?:  number;
  crewId?:        string;
}

export interface SubscriptionResult {
  productId:      string;
  purchaseToken:  string;
  tier:           SubscriptionTier;
  expiresAt:      string;     // ISO string
  stripesGranted: number;
  idempotent:     boolean;
}

export interface ActiveSubscription {
  active:       boolean;
  tier:         SubscriptionTier | null;
  status:       string | null;  // "active" | "in_grace_period" | "canceled" | "on_hold" | "expired"
  expiresAt:    string | null;  // ISO string
  autoRenewing: boolean | null;
  productId:    string | null;
  billingPeriod: "monthly" | "yearly" | null;
}

export type SubscriptionProductReadiness = "loading" | "available" | "unavailable";

// ─── BillingPlugin interface ──────────────────────────────────────────────────
export interface BillingPlugin {
  initialize(): Promise<void>;
  getProducts(): ProductInfo[];
  getSubscriptionProductReadiness(productId: string): SubscriptionProductReadiness;
  purchase(productId: string, meta?: { crewId?: string }): Promise<PurchaseResult>;
  restorePurchases(): Promise<void>;
  launchSubscriptionPurchase(productId: string): Promise<SubscriptionResult>;
  getActiveSubscription(): Promise<ActiveSubscription>;
  openSubscriptionManagement(): void;
}

// ─── Native implementation (cordova-plugin-purchase v13) ─────────────────────
// Types come from cordova-plugin-purchase via tsconfig.json "types" array and
// client/src/types/cordova-purchase.d.ts. CdvPurchase is a global namespace
// injected at runtime by the Cordova plugin. All access is gated by
// isNativePlatform() so web/dev builds always fall through to WebBillingStub.
class NativeBillingPlugin implements BillingPlugin {
  private initialized = false;
  private initializationFinished = false;
  // Pending purchase promises keyed by productId.
  // Resolved/rejected inside store.when().approved() after server verification.
  private pending = new Map<string, {
    resolve: (v: any) => void;
    reject: (e: any) => void;
    timeout: ReturnType<typeof setTimeout>;
    uiSettled: boolean;
    startedAt: number;
    crewId?: string;
  }>();

  private getPersistedPending(): Set<string> {
    try {
      const values = JSON.parse(localStorage.getItem(PENDING_PURCHASES_KEY) ?? "[]");
      return new Set(Array.isArray(values) ? values.filter(v => typeof v === "string") : []);
    } catch {
      return new Set();
    }
  }

  private setPersistedPending(productId: string, pending: boolean): void {
    try {
      const values = this.getPersistedPending();
      if (pending) values.add(productId);
      else values.delete(productId);
      localStorage.setItem(PENDING_PURCHASES_KEY, JSON.stringify([...values]));
    } catch {}
  }

  private getPersistedCrewId(productId: string): string | undefined {
    try {
      const value = JSON.parse(localStorage.getItem(PENDING_CREW_PURCHASES_KEY) ?? "{}");
      const crewId = value?.[productId];
      return typeof crewId === "string" ? crewId : undefined;
    } catch {
      return undefined;
    }
  }

  private setPersistedCrewId(productId: string, crewId?: string): void {
    try {
      const value = JSON.parse(localStorage.getItem(PENDING_CREW_PURCHASES_KEY) ?? "{}");
      const destinations = value && typeof value === "object" && !Array.isArray(value) ? value : {};
      if (crewId) destinations[productId] = crewId;
      else delete destinations[productId];
      localStorage.setItem(PENDING_CREW_PURCHASES_KEY, JSON.stringify(destinations));
    } catch {}
  }

  private setPending<T>(
    productId: string,
    resolve: (value: T) => void,
    reject: (reason?: any) => void,
    crewId?: string,
  ): boolean {
    const existingForProduct = this.pending.get(productId);
    if (existingForProduct || this.getPersistedPending().has(productId)) {
      reject(new Error(
        existingForProduct?.uiSettled || this.getPersistedPending().has(productId)
          ? "Your previous purchase is still pending verification. You will not be charged again; reopen the shop after it finishes."
          : "This purchase is already in progress.",
      ));
      return false;
    }
    if ([...this.pending.values()].some(entry => !entry.uiSettled)) {
      reject(new Error("Another purchase is already in progress. Please wait for it to finish."));
      return false;
    }
    const timeout = setTimeout(() => {
      this.rejectPending(
        productId,
        new Error("Purchase is still pending. You will not be charged again; reopen the shop after StoreKit finishes verification."),
        true,
      );
    }, PURCHASE_TIMEOUT_MS);
    this.pending.set(productId, {
      resolve,
      reject,
      timeout,
      uiSettled: false,
      startedAt: Date.now(),
      crewId,
    });
    this.setPersistedPending(productId, true);
    this.setPersistedCrewId(productId, crewId);
    return true;
  }

  private resolvePending<T>(productId: string, value: T): void {
    const entry = this.pending.get(productId);
    const wasPersisted = this.getPersistedPending().has(productId);
    this.setPersistedPending(productId, false);
    this.setPersistedCrewId(productId);
    if (!entry) {
      if (wasPersisted && typeof window !== "undefined") {
        this.dispatchReconciled(productId);
      }
      return;
    }
    clearTimeout(entry.timeout);
    this.pending.delete(productId);
    const wasAlreadySettled = entry.uiSettled;
    if (!entry.uiSettled) {
      entry.uiSettled = true;
      entry.resolve(value);
    }
    if (wasAlreadySettled && typeof window !== "undefined") {
      this.dispatchReconciled(productId);
    }
  }

  private dispatchReconciled(productId: string): void {
    const isSubscription =
      (SUBSCRIPTION_PRODUCT_IDS as readonly string[]).includes(productId)
      || (APPLE_SUBSCRIPTION_PRODUCT_IDS as readonly string[]).includes(productId);
    window.dispatchEvent(new CustomEvent("billing:purchase-reconciled", {
      detail: { productId, kind: isSubscription ? "subscription" : "purchase" },
    }));
  }

  private rejectPending(productId: string, error: unknown, retainForReconciliation = false): void {
    const entry = this.pending.get(productId);
    if (!entry) return;
    clearTimeout(entry.timeout);
    if (!retainForReconciliation) {
      this.pending.delete(productId);
      this.setPersistedPending(productId, false);
      this.setPersistedCrewId(productId);
    } else {
      this.setPersistedPending(productId, true);
    }
    if (!entry.uiSettled) {
      entry.uiSettled = true;
      entry.reject(new Error(purchaseErrorMessage(error, "Purchase failed. Please try again.")));
    }
    if (retainForReconciliation) {
      console.warn(`[billing] retaining ${productId} for StoreKit transaction reconciliation`);
    }
  }

  async initialize(): Promise<void> {
    const { store, Platform, ProductType } = CdvPurchase;

    // Fix C (v13): set applicationUsername at the store level — additionalData.applicationUsername
    // is deprecated and silently ignored by the v13 Google Play adapter. The store-level setter
    // is what withObfuscatedAccountId() actually reads when building the accountId sent to Google.
    // obfuscator must be 'disabled' so the raw UUID passes through unchanged; the server's
    // BILLING_AUTHZ check compares the raw player UUID against obfuscatedExternalAccountId.
    store.applicationUsername = () => ensurePlayerIdentity().id;
    store.obfuscator = 'disabled';

    // Register Google Play Stripes packs
    store.register(
      STRIPES_PRODUCT_IDS.map(id => ({
        id,
        type:     ProductType.CONSUMABLE,
        platform: Platform.GOOGLE_PLAY,
      }))
    );
    // Register Apple App Store Stripes packs (different IDs from Google Play)
    store.register(
      APPLE_STRIPES_PRODUCT_IDS.map(id => ({
        id,
        type:     ProductType.CONSUMABLE,
        platform: Platform.APPLE_APPSTORE,
      }))
    );
    store.register(
      PERSONAL_CHIP_PRODUCT_IDS.map(id => ({
        id,
        type: ProductType.CONSUMABLE,
        platform: Platform.GOOGLE_PLAY,
      }))
    );
    store.register(
      APPLE_PERSONAL_CHIP_PRODUCT_IDS_LIST.map(id => ({
        id,
        type: ProductType.CONSUMABLE,
        platform: Platform.APPLE_APPSTORE,
      }))
    );

    // Register club chip consumable packs (Google Play only; no Apple equivalents yet)
    store.register(
      CLUB_CHIP_PRODUCT_IDS.map(id => ({
        id,
        type:     ProductType.CONSUMABLE,
        platform: Platform.GOOGLE_PLAY,
      }))
    );

    // Register Google Play subscription products
    store.register(
      SUBSCRIPTION_PRODUCT_IDS.map(id => ({
        id,
        type:     ProductType.PAID_SUBSCRIPTION,
        platform: Platform.GOOGLE_PLAY,
      }))
    );
    // Register Apple App Store subscription products (different IDs from Google Play)
    store.register(
      APPLE_SUBSCRIPTION_PRODUCT_IDS.map(id => ({
        id,
        type:     ProductType.PAID_SUBSCRIPTION,
        platform: Platform.APPLE_APPSTORE,
      }))
    );

    // FIX 3: register error handler before connecting to Play Billing so all
    // store errors (network, billing unavailable, invalid product, etc.) are
    // surfaced instead of being silently swallowed.
    store.error(err => {
      console.error("[billing] store error:", err.code, err.message);
      if (err.productId) {
        if (this.pending.has(err.productId)) {
          this.rejectPending(err.productId, new Error(err.message || "StoreKit purchase failed."));
        } else {
          this.setPersistedPending(err.productId, false);
        }
        return;
      }
      // Some StoreKit errors do not include a product ID. If a purchase is
      // actively pending, fail it rather than leaving the UI waiting forever.
      if (this.pending.size > 0) {
        const pendingProductIds = [...this.pending.keys()];
        for (const pendingProductId of pendingProductIds) {
          this.rejectPending(pendingProductId, new Error(err.message || "StoreKit purchase failed."));
        }
      }
    });

    // ── Google Play approved handler ──────────────────────────────────────────
    // Fires only for Google Play transactions. Server verification must succeed
    // before transaction.finish() is called to acknowledge to Google (required
    // within 3 days for consumables, otherwise Google auto-refunds).
    store.when().approved(async (transaction) => {
      // Skip non-Google transactions — Apple transactions are handled by the
      // separate handler registered below.
      if (transaction.platform !== Platform.GOOGLE_PLAY) return;

      const productId = transaction.products[0]?.id ?? "";
      if (!productId) return;
      const pendingAttempt = this.pending.get(productId);
      const purchaseTime = transaction.purchaseDate?.getTime();
      const belongsToPending = !!pendingAttempt
        && (!purchaseTime || purchaseTime >= pendingAttempt.startedAt - 5_000);

      // purchaseToken lives on nativePurchase (Bridge.Purchase), NOT on Transaction.
      // Receipt also has purchaseToken, but we receive a Transaction here, so we
      // drill through nativePurchase which is typed on the GooglePlay subclass.
      const gpTx          = transaction as unknown as CdvPurchase.GooglePlay.Transaction;
      const purchaseToken = gpTx.nativePurchase?.purchaseToken ?? transaction.transactionId;
      const sessionToken  = getSessionToken() ?? "";
      const isStripesPack  = (STRIPES_PRODUCT_IDS as readonly string[]).includes(productId);
      const isClubChipPack = (CLUB_CHIP_PRODUCT_IDS as readonly string[]).includes(productId);
      const isPersonalChipPack = (PERSONAL_CHIP_PRODUCT_IDS as readonly string[]).includes(productId);
      const isConsumable   = isStripesPack || isClubChipPack || isPersonalChipPack;

      try {
        if (isConsumable) {
          const body: Record<string, unknown> = { productId, purchaseToken };
          const destinationCrewId = pendingAttempt?.crewId ?? this.getPersistedCrewId(productId);
          if (isClubChipPack && destinationCrewId) {
            body.crewId = destinationCrewId;
          }
          const resp = await fetchWithTimeout(apiUrl("/api/billing/verify-purchase"), {
            method:  "POST",
            headers: { "Content-Type": "application/json", "X-Session-Token": sessionToken },
            body:    JSON.stringify(body),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            if (belongsToPending) {
              this.rejectPending(
                productId,
                new Error((err as any).error ?? `Verification failed: ${resp.status}`),
                true,
              );
            }
            return;
          }
          const data = await resp.json() as {
            stripesGranted?: number; orderId?: string;
            chipsGranted?:   number; crewId?:  string;
          };
          // Consumables must be finished (acknowledged + consumed) to become re-purchasable
          await transaction.finish();
          if (belongsToPending || !pendingAttempt) {
            this.resolvePending(productId, {
              productId,
              purchaseToken,
              orderId:        data.orderId        ?? '',
              stripesGranted: data.stripesGranted ?? 0,
              chipsGranted:   data.chipsGranted,
              crewId:         data.crewId,
            });
          }
        } else {
          // Subscription
          const resp = await fetchWithTimeout(apiUrl("/api/billing/verify-subscription"), {
            method:  "POST",
            headers: { "Content-Type": "application/json", "X-Session-Token": sessionToken },
            body:    JSON.stringify({ productId, purchaseToken }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            if (belongsToPending) {
              this.rejectPending(
                productId,
                new Error((err as any).error ?? `Subscription verification failed: ${resp.status}`),
                true,
              );
            }
            return;
          }
          const data = await resp.json() as SubscriptionResult;
          // Subscriptions are NOT finished here — Google manages their lifecycle
          if (belongsToPending || !pendingAttempt) {
            this.resolvePending(productId, {
              productId, purchaseToken,
              tier: data.tier, expiresAt: data.expiresAt,
              stripesGranted: data.stripesGranted, idempotent: data.idempotent,
            });
          }
        }
      } catch (err) {
        const retain = err instanceof Error && err.name === "AbortError";
        if (belongsToPending) this.rejectPending(productId, err, retain);
      }
    });

    // ── Apple App Store approved handler ─────────────────────────────────────
    // Fires only for Apple AppStore transactions. Posts the Apple transactionId
    // to the server for App Store Server API verification, then calls
    // transaction.finish() to tell StoreKit the purchase is consumed.
    // (No separate server acknowledge needed — finish() IS the acknowledgement.)
    store.when().approved(async (transaction) => {
      if (transaction.platform !== Platform.APPLE_APPSTORE) return;

      const productId = transaction.products[0]?.id ?? "";
      if (!productId) return;
      const pendingAttempt = this.pending.get(productId);
      const purchaseTime = transaction.purchaseDate?.getTime();
      const belongsToPending = !!pendingAttempt
        && (!purchaseTime || purchaseTime >= pendingAttempt.startedAt - 5_000);

      // transaction.transactionId is the cross-platform field the Apple adapter
      // populates with the StoreKit transactionIdentifier. SKTransaction also
      // exposes originalTransactionId as a fallback for restored purchases.
      const appleTx      = transaction as unknown as CdvPurchase.AppleAppStore.SKTransaction;
      const transactionId = transaction.transactionId ?? appleTx.originalTransactionId ?? "";
      const sessionToken = getSessionToken() ?? "";

      // Consumable check: Apple Stripes packs + any club chip packs registered for Apple.
      // Apple subscription products are handled separately below.
      const isAppleStripesPack = (APPLE_STRIPES_PRODUCT_IDS as readonly string[]).includes(productId);
      const isGoogleStripesPack = (STRIPES_PRODUCT_IDS as readonly string[]).includes(productId);
      const isStripesPack  = isAppleStripesPack || isGoogleStripesPack;
      const isClubChipPack = (CLUB_CHIP_PRODUCT_IDS as readonly string[]).includes(productId);
      const isPersonalChipPack =
        (PERSONAL_CHIP_PRODUCT_IDS as readonly string[]).includes(productId)
        || (APPLE_PERSONAL_CHIP_PRODUCT_IDS_LIST as readonly string[]).includes(productId);
      const isConsumable   = isStripesPack || isClubChipPack || isPersonalChipPack;

      try {
        if (isConsumable) {
          const body: Record<string, unknown> = { productId, transactionId };
          const destinationCrewId = pendingAttempt?.crewId ?? this.getPersistedCrewId(productId);
          if (isClubChipPack && destinationCrewId) {
            body.crewId = destinationCrewId;
          }
          const resp = await fetchWithTimeout(apiUrl("/api/billing/verify-apple-purchase"), {
            method:  "POST",
            headers: { "Content-Type": "application/json", "X-Session-Token": sessionToken },
            body:    JSON.stringify(body),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            if (belongsToPending) {
              this.rejectPending(
                productId,
                new Error((err as any).error ?? `Apple verification failed: ${resp.status}`),
                true,
              );
            }
            return;
          }
          const data = await resp.json() as {
            stripesGranted?: number; orderId?: string;
            chipsGranted?:   number; crewId?:  string;
          };
          // finish() tells StoreKit the consumable is processed — equivalent of Google's consume call.
          await transaction.finish();
          if (belongsToPending || !pendingAttempt) {
            this.resolvePending(productId, {
              productId,
              purchaseToken:  transactionId,
              orderId:        data.orderId        ?? '',
              stripesGranted: data.stripesGranted ?? 0,
              chipsGranted:   data.chipsGranted,
              crewId:         data.crewId,
            });
          }
        } else {
          // Apple subscription — verify with the server, then finish the transaction.
          const resp = await fetchWithTimeout(apiUrl("/api/billing/verify-apple-subscription"), {
            method:  "POST",
            headers: { "Content-Type": "application/json", "X-Session-Token": sessionToken },
            body:    JSON.stringify({ productId, transactionId }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            if (belongsToPending) {
              this.rejectPending(
                productId,
                new Error((err as any).error ?? `Apple subscription verification failed: ${resp.status}`),
                true,
              );
            }
            return;
          }
          const data = await resp.json() as SubscriptionResult;
          // On Apple, finish() removes the transaction from the StoreKit queue.
          await transaction.finish();
          if (belongsToPending || !pendingAttempt) {
            this.resolvePending(productId, {
              productId,
              purchaseToken:  transactionId,
              tier:           data.tier,
              expiresAt:      data.expiresAt,
              stripesGranted: data.stripesGranted,
              idempotent:     data.idempotent,
            });
          }
        }
      } catch (err) {
        const retain = err instanceof Error && err.name === "AbortError";
        if (belongsToPending) this.rejectPending(productId, err, retain);
      }
    });

    try {
      await store.initialize([Platform.GOOGLE_PLAY, Platform.APPLE_APPSTORE]);
      this.initialized = true;
    } finally {
      this.initializationFinished = true;
    }
  }

  getProducts(): ProductInfo[] {
    return CdvPurchase.store.products
      .filter(p => p.platform === CdvPurchase.Platform.GOOGLE_PLAY)
      .map(p => {
        const phase = p.getOffer()?.pricingPhases[0];
        return {
          id:          p.id,
          title:       p.title,
          description: p.description,
          price:       phase?.price ?? "–",
          priceMicros: phase?.priceMicros ?? 0,
        };
      });
  }

  getSubscriptionProductReadiness(productId: string): SubscriptionProductReadiness {
    if (!this.initializationFinished) return "loading";
    if (!this.initialized) return "unavailable";
    const product = CdvPurchase.store.get(productId, CdvPurchase.Platform.APPLE_APPSTORE)
                 ?? CdvPurchase.store.get(productId, CdvPurchase.Platform.GOOGLE_PLAY);
    return product?.getOffer() ? "available" : "unavailable";
  }

  async purchase(productId: string, meta?: { crewId?: string }): Promise<PurchaseResult> {
    if (!this.initialized) throw new Error("Billing not initialized");
    // Try Apple App Store first (iOS), then Google Play (Android). At runtime only
    // one platform's products will be loadable, so the other returns undefined.
    const product = CdvPurchase.store.get(productId, CdvPurchase.Platform.APPLE_APPSTORE)
                 ?? CdvPurchase.store.get(productId, CdvPurchase.Platform.GOOGLE_PLAY);
    if (!product) throw new Error(`Product not found: ${productId}`);
    const offer = product.getOffer();
    if (!offer) throw new Error(`No offer found for: ${productId}`);

    return new Promise<PurchaseResult>((resolve, reject) => {
      if (!this.setPending(productId, resolve, reject, meta?.crewId)) return;
      // Fix C: pass the player ID as applicationUsername so Google embeds it as
      // obfuscatedAccountId in the purchase — the server validates this server-side.
      offer.order({ applicationUsername: ensurePlayerIdentity().id }).then(error => {
        if (error) {
          this.rejectPending(productId, new Error(error.message ?? "Order failed"));
        }
      }).catch(err => this.rejectPending(productId, err));
    });
  }

  async launchSubscriptionPurchase(productId: string): Promise<SubscriptionResult> {
    if (!this.initialized) throw new Error("Billing not initialized");
    // Try Apple App Store first (iOS), then Google Play (Android).
    const product = CdvPurchase.store.get(productId, CdvPurchase.Platform.APPLE_APPSTORE)
                 ?? CdvPurchase.store.get(productId, CdvPurchase.Platform.GOOGLE_PLAY);
    if (!product) throw new Error(`Subscription product not found: ${productId}`);
    const offer = product.getOffer();
    if (!offer) throw new Error(`No offer found for: ${productId}`);

    return new Promise<SubscriptionResult>((resolve, reject) => {
      if (!this.setPending(productId, resolve, reject)) return;
      // Fix C: same applicationUsername binding for subscriptions.
      offer.order({ applicationUsername: ensurePlayerIdentity().id }).then(error => {
        if (error) {
          this.rejectPending(productId, new Error(error.message ?? "Subscription order failed"));
        }
      }).catch(err => this.rejectPending(productId, err));
    });
  }

  async getActiveSubscription(): Promise<ActiveSubscription> {
    const identity = ensurePlayerIdentity();
    try {
      const resp = await fetch(apiUrl(`/api/players/${identity.id}/subscription`), {
        headers: { "X-Session-Token": getSessionToken() ?? "" },
      });
      if (!resp.ok) return { active: false, tier: null, status: null, expiresAt: null, autoRenewing: null, productId: null, billingPeriod: null };
      return resp.json();
    } catch {
      return { active: false, tier: null, status: null, expiresAt: null, autoRenewing: null, productId: null, billingPeriod: null };
    }
  }

  openSubscriptionManagement(): void {
    window.open(subscriptionManagementUrl(), "_blank");   // P1 fix 16: Apple on iOS
  }

  async restorePurchases(): Promise<void> {
    const error = await CdvPurchase.store.restorePurchases();
    if (error) console.warn("[billing] restorePurchases:", error.message);
  }
}

// ─── Web stub ─────────────────────────────────────────────────────────────────
// Used in browser/development. Subscriptions call the server directly with
// test_ tokens when BILLING_TEST_MODE=true is set on the server.
class WebBillingStub implements BillingPlugin {
  async initialize(): Promise<void> {
    console.log("[billing] Web stub initialized — no native billing available");
  }

  getProducts(): ProductInfo[] {
    return [];
  }

  getSubscriptionProductReadiness(_productId: string): SubscriptionProductReadiness {
    return "available";
  }

  async purchase(_productId: string, _meta?: { crewId?: string }): Promise<PurchaseResult> {
    throw new Error("In-app purchases require the native Android build. Open the app from the Play Store.");
  }

  async launchSubscriptionPurchase(productId: string): Promise<SubscriptionResult> {
    // In web/dev mode, use a test token so the server's TEST_MODE can handle it
    const testToken = `test_${productId}_${Date.now()}`;
    const resp = await fetchWithTimeout(apiUrl("/api/billing/verify-subscription"), {
      method: "POST",
      headers: {
        "Content-Type":    "application/json",
        "X-Session-Token": getSessionToken() ?? "",
      },
      body: JSON.stringify({ productId, purchaseToken: testToken }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error ?? `Subscription failed: ${resp.status}`);
    }
    return resp.json();
  }

  async getActiveSubscription(): Promise<ActiveSubscription> {
    const identity = ensurePlayerIdentity();
    try {
      const resp = await fetch(apiUrl(`/api/players/${identity.id}/subscription`), {
        headers: { "X-Session-Token": getSessionToken() ?? "" },
      });
      if (!resp.ok) return { active: false, tier: null, status: null, expiresAt: null, autoRenewing: null, productId: null, billingPeriod: null };
      return resp.json();
    } catch {
      return { active: false, tier: null, status: null, expiresAt: null, autoRenewing: null, productId: null, billingPeriod: null };
    }
  }

  openSubscriptionManagement(): void {
    window.open(subscriptionManagementUrl(), "_blank");   // P1 fix 16: Apple on iOS
  }

  async restorePurchases(): Promise<void> {
    console.log("[billing] Restore not available in web mode");
  }
}

// ─── Singleton export ─────────────────────────────────────────────────────────
// Check for the CdvPurchase global injected by cordova-plugin-purchase at runtime.
// We read it through window to avoid TypeScript treating the namespace check as
// always-true (the namespace is declared globally for types, but only exists at
// runtime in native Capacitor/Cordova builds).
function isNativePlatform(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as any).CdvPurchase !== "undefined"
  );
}

// Race B fix: BillingRouter — re-evaluates isNativePlatform() on every dispatch.
// NativeBillingPlugin is cached once created (to preserve internal state like the
// pending purchase map across the approved handler lifecycle). WebBillingStub is
// never permanently locked in: if CdvPurchase becomes available after a stub call
// (e.g. deviceready fires after Shop's first getActiveSubscription access), all
// subsequent calls automatically upgrade to NativeBillingPlugin.
class BillingRouter implements BillingPlugin {
  private _native: NativeBillingPlugin | null = null;
  private _web = new WebBillingStub();

  private delegate(): BillingPlugin {
    if (isNativePlatform()) {
      if (!this._native) this._native = new NativeBillingPlugin();
      return this._native;
    }
    return this._web;
  }

  async initialize(): Promise<void>                          { return this.delegate().initialize(); }
  getProducts(): ProductInfo[]                               { return this.delegate().getProducts(); }
  getSubscriptionProductReadiness(productId: string): SubscriptionProductReadiness {
    const isIOS = typeof window !== "undefined"
      && (window as any)?.Capacitor?.getPlatform?.() === "ios";
    if (isIOS && !isNativePlatform()) return "loading";
    return this.delegate().getSubscriptionProductReadiness(productId);
  }
  async purchase(productId: string, meta?: { crewId?: string }): Promise<PurchaseResult> { return this.delegate().purchase(productId, meta); }
  async launchSubscriptionPurchase(productId: string): Promise<SubscriptionResult> {
    return this.delegate().launchSubscriptionPurchase(productId);
  }
  async getActiveSubscription(): Promise<ActiveSubscription> { return this.delegate().getActiveSubscription(); }
  openSubscriptionManagement(): void                         { this.delegate().openSubscriptionManagement(); }
  async restorePurchases(): Promise<void>                    { return this.delegate().restorePurchases(); }
}

export const billing: BillingPlugin = new BillingRouter();
