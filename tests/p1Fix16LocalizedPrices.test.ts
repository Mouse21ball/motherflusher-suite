// P1 fix 16 — iOS shows StoreKit's localized prices and Apple's subscription page.
// Path assumption: client/src/lib/billing.ts (see package notes if yours differs).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../client/src/lib/apiConfig", () => ({ apiUrl: (p: string) => p }));
vi.mock("../client/src/lib/session", () => ({ getSessionToken: () => null }));
vi.mock("../client/src/lib/persistence", () => ({ ensurePlayerIdentity: () => ({ id: "p1" }) }));

import {
  APPLE_STRIPES_SHOP_PRODUCTS, APPLE_SUBSCRIPTION_PRODUCTS, appleLocalizedPrice, subscriptionManagementUrl,
} from "../client/src/lib/billing";

function installIOS(prices: Record<string, string>) {
  (globalThis as any).window = {
    Capacitor: { getPlatform: () => "ios" },
    CdvPurchase: {
      Platform: { APPLE_APPSTORE: "ios-appstore", GOOGLE_PLAY: "android-playstore" },
      store: { get: (id: string) => (prices[id] ? { pricing: { price: prices[id] }, getOffer: () => undefined } : undefined) },
    },
  };
}

describe("P1 fix 16 — localized prices", () => {
  const saved = (globalThis as any).window;
  beforeEach(() => { delete (globalThis as any).window; });
  afterEach(() => { (globalThis as any).window = saved; });

  it("falls back to the USD literals off iOS or before StoreKit loads", () => {
    expect(APPLE_STRIPES_SHOP_PRODUCTS[0].price).toBe("$0.99");
    expect(APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.yearlyPrice).toBe("$59.99");
    expect(appleLocalizedPrice(APPLE_STRIPES_SHOP_PRODUCTS[0].id)).toBeNull();
  });

  it("shows the storefront price StoreKit reports", () => {
    installIOS({
      [APPLE_STRIPES_SHOP_PRODUCTS[0].id]: "1,09 €",
      [APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.id]: "10,99 €",
      [APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.yearlyId]: "64,99 €",
    });
    expect(APPLE_STRIPES_SHOP_PRODUCTS[0].price).toBe("1,09 €");
    expect(APPLE_STRIPES_SHOP_PRODUCTS[1].price).toBe("$4.99");          // not loaded → fallback
    expect(APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.price).toBe("10,99 €");
    expect(APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.yearlyPrice).toBe("64,99 €");
    expect({ ...APPLE_STRIPES_SHOP_PRODUCTS[0] }.price).toBe("1,09 €");  // spread/serialise still sees it
  });

  it("iOS manages subscriptions at Apple, Android at Google Play", () => {
    installIOS({});
    expect(subscriptionManagementUrl()).toBe("https://apps.apple.com/account/subscriptions");
    (globalThis as any).window = { Capacitor: { getPlatform: () => "android" } };
    expect(subscriptionManagementUrl()).toContain("play.google.com");
  });
});
