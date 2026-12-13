// P1 fix 16 part B — the Shop shows store-reported prices on iOS and Android.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("../client/src/lib/apiConfig", () => ({ apiUrl: (p: string) => p }));
vi.mock("../client/src/lib/session", () => ({ getSessionToken: () => null }));
vi.mock("../client/src/lib/persistence", () => ({ ensurePlayerIdentity: () => ({ id: "p1" }) }));

import {
  storeQuote, storePrice, storeMonthlyEquivalent, storeYearlySavingsPercent, storeName, appleLocalizedPrice,
} from "../client/src/lib/billing";

type Phase = { price: string; priceMicros: number; currency: string; recurrenceMode?: string };

function install(platform: "ios" | "android", catalog: Record<string, Phase[]>) {
  const want = platform === "ios" ? "ios-appstore" : "android-playstore";
  (globalThis as any).window = {
    Capacitor: { getPlatform: () => platform },
    CdvPurchase: {
      Platform: { APPLE_APPSTORE: "ios-appstore", GOOGLE_PLAY: "android-playstore" },
      store: {
        get: (id: string, p: string) =>
          p === want && catalog[id] ? { getOffer: () => ({ pricingPhases: catalog[id] }) } : undefined,
      },
    },
  };
}

const eur = (micros: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" }).format(micros / 1_000_000);

describe("P1 fix 16B — store prices", () => {
  const saved = (globalThis as any).window;
  beforeEach(() => { delete (globalThis as any).window; });
  afterEach(() => { (globalThis as any).window = saved; });

  it("web and not-yet-loaded products fall back to the literal", () => {
    expect(storeQuote("stripes_starter_99")).toBeNull();
    expect(storePrice("stripes_starter_99", "$0.99")).toBe("$0.99");
    expect(storePrice(null, "$1.99")).toBe("$1.99");
    expect(storeName()).toBe("your app store");
    install("android", {});
    expect(storePrice("stripes_starter_99", "$0.99")).toBe("$0.99");
  });

  it("Android shows the Google Play price, iOS the App Store price, never the other store's", () => {
    install("android", { stripes_starter_99: [{ price: "0,99 €", priceMicros: 990_000, currency: "EUR", recurrenceMode: "NON_RECURRING" }] });
    expect(storePrice("stripes_starter_99", "$0.99")).toBe("0,99 €");
    expect(storeName()).toBe("Google Play");
    expect(appleLocalizedPrice("stripes_starter_99")).toBeNull();
    install("ios", { "com.x.bundle": [{ price: "2,29 €", priceMicros: 2_290_000, currency: "EUR" }] });
    expect(storePrice("com.x.bundle", "$1.99")).toBe("2,29 €");
    expect(storePrice("stripes_starter_99", "$0.99")).toBe("$0.99");
    expect(storeName()).toBe("the App Store");
  });

  it("a subscription's headline price is the recurring phase, not an intro offer", () => {
    install("android", {
      sub_y: [
        { price: "0,00 €", priceMicros: 0, currency: "EUR", recurrenceMode: "FINITE_RECURRING" },
        { price: "64,99 €", priceMicros: 64_990_000, currency: "EUR", recurrenceMode: "INFINITE_RECURRING" },
      ],
    });
    expect(storePrice("sub_y", "$59.99")).toBe("64,99 €");
  });

  it("per-month equivalent and savings come from store micros in the store currency", () => {
    install("android", {
      sub_m: [{ price: "10,99 €", priceMicros: 10_990_000, currency: "EUR", recurrenceMode: "INFINITE_RECURRING" }],
      sub_y: [{ price: "64,99 €", priceMicros: 64_990_000, currency: "EUR", recurrenceMode: "INFINITE_RECURRING" }],
    });
    expect(storeMonthlyEquivalent("sub_y")).toBe(eur(Math.round(64_990_000 / 12)));
    expect(storeYearlySavingsPercent("sub_m", "sub_y")).toBe(51);   // 1 - 64.99 / 131.88
    expect(storeYearlySavingsPercent("sub_m", null)).toBeNull();
    expect(storeMonthlyEquivalent("missing")).toBeNull();
  });

  it("no savings figure across mismatched currencies", () => {
    install("android", {
      sub_m: [{ price: "$9.99", priceMicros: 9_990_000, currency: "USD" }],
      sub_y: [{ price: "64,99 €", priceMicros: 64_990_000, currency: "EUR" }],
    });
    expect(storeYearlySavingsPercent("sub_m", "sub_y")).toBeNull();
  });
});

describe("P1 fix 16B — Shop renders store prices", () => {
  const shop = readFileSync(resolve(__dirname, "../client/src/pages/Shop.tsx"), "utf8");

  it("every rendered price goes through the store", () => {
    expect(shop).toContain("storePrice(pack.id, pack.price)");
    expect(shop).toContain("{firstPurchasePrice}");
    expect(shop).toContain("CLAIM ONE-TIME BUNDLE — ${firstPurchasePrice}");
    expect(shop).toContain("storePrice(googleProductId,");
    expect(shop).toContain("~{elitePerMonth}/mo");
  });

  it("USD literals exist only as declared fallbacks", () => {
    const offenders = shop.split("\n").filter(line =>
      /\$\d/.test(line)
      && !/^\s*\{ id: 'stripes_/.test(line)
      && !/^\s*(monthlyPrice|yearlySavings):/.test(line)
      && !/^const [A-Z_]+_FALLBACK(_PRICE)? = '\$/.test(line),
    );
    expect(offenders).toEqual([]);
  });

  it("no wrong per-month figure, no hard-coded store name, device-locale dates", () => {
    expect(shop).not.toContain("16.67");
    expect(shop).not.toMatch(/processed via Google Play|in Play Store/);
    expect(shop).not.toContain("toLocaleDateString('en-US'");
    expect(shop).toContain("Purchases processed by {purchasesProcessedBy}");
  });
});
