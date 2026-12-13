// P2 fix 21 — one product catalog. The derived tables must equal, entry for
// entry, the hand-written tables they replaced (golden values copied from the
// live build 727aa496). Any drift here changes what a purchase grants.
import { describe, it, expect, vi } from "vitest";

vi.mock("../client/src/lib/apiConfig", () => ({ apiUrl: (p: string) => p }));
vi.mock("../client/src/lib/session", () => ({ getSessionToken: () => null }));
vi.mock("../client/src/lib/persistence", () => ({ ensurePlayerIdentity: () => ({ id: "p1" }) }));

import {
  STRIPES_PACKS, CLUB_CHIP_PACKS, PERSONAL_CHIP_PACK_CATALOG, SUBSCRIPTION_PRODUCTS,
} from "../server/billing";
import {
  STRIPES_PRODUCT_IDS, APPLE_STRIPES_PRODUCT_IDS, CLUB_CHIP_PRODUCT_IDS,
  APPLE_STRIPES_SHOP_PRODUCTS, APPLE_SUBSCRIPTION_PRODUCTS,
} from "../client/src/lib/billing";
import {
  STRIPES_PACK_CATALOG, SUBSCRIPTION_PLANS, formatUsdCents, usdYearlySavingsLine, subscriptionPlanFor,
} from "../shared/billingProducts";

const GOLDEN_STRIPES = {
  stripes_starter_99: { stripes: 100, priceCents: 99 },
  stripes_small_499: { stripes: 550, priceCents: 499 },
  stripes_medium_999: { stripes: 1200, priceCents: 999 },
  stripes_large_2499: { stripes: 3250, priceCents: 2499 },
  stripes_mega_9999: { stripes: 15000, priceCents: 9999 },
  "com.dgmentertainment.poker.stripes.starter.v2": { stripes: 100, priceCents: 99 },
  "com.dgmentertainment.poker.stripes.standard.v2": { stripes: 550, priceCents: 499 },
  "com.dgmentertainment.poker.stripes.popular.v2": { stripes: 1200, priceCents: 999 },
  "com.dgmentertainment.poker.stripes.big.v2": { stripes: 3250, priceCents: 2499 },
  "com.dgmentertainment.poker.stripes.mega.v2": { stripes: 15000, priceCents: 9999 },
};

const GOLDEN_CLUB = {
  "club-chips-small-999": { chips: 10000, priceCents: 999 },
  "club-chips-medium-2499": { chips: 30000, priceCents: 2499 },
  "club-chips-large-4999": { chips: 75000, priceCents: 4999 },
};

const GOLD = { dailyChipMultiplier: 2, xpMultiplier: 1.5, frameId: "frame_gold_subscription", stripesOnStart: 1000, stripesMonthly: 1000 };
const DIAMOND = { dailyChipMultiplier: 3, xpMultiplier: 2.0, frameId: "frame_diamond_animated", stripesOnStart: 2500, stripesMonthly: 2500 };
const GOLDEN_SUBS = {
  sub_gold_pro_monthly: { tier: "gold_pro", billingPeriod: "monthly", priceCents: 499, ...GOLD },
  sub_gold_pro_yearly: { tier: "gold_pro", billingPeriod: "yearly", priceCents: 2999, ...GOLD },
  sub_diamond_elite_monthly: { tier: "diamond_elite", billingPeriod: "monthly", priceCents: 999, ...DIAMOND },
  sub_diamond_elite_yearly: { tier: "diamond_elite", billingPeriod: "yearly", priceCents: 5999, ...DIAMOND },
  "com.dgmentertainment.poker.goldpro.monthly": { tier: "gold_pro", billingPeriod: "monthly", priceCents: 499, ...GOLD },
  "com.dgmentertainment.poker.diamond.monthly": { tier: "diamond_elite", billingPeriod: "monthly", priceCents: 999, ...DIAMOND },
  "com.dgmentertainment.poker.diamond.yearly": { tier: "diamond_elite", billingPeriod: "yearly", priceCents: 5999, ...DIAMOND },
};

const GOLDEN_PERSONAL = {
  personal_chips_starter_99: { chips: 1000, priceCents: 99 },
  personal_chips_small_499: { chips: 6000, priceCents: 499 },
  personal_chips_medium_999: { chips: 15000, priceCents: 999 },
  personal_chips_large_2499: { chips: 45000, priceCents: 2499 },
  personal_chips_mega_9999: { chips: 200000, priceCents: 9999 },
  "com.dgmentertainment.poker.personalchips.starter": { chips: 1000, priceCents: 99 },
  "com.dgmentertainment.poker.personalchips.small": { chips: 6000, priceCents: 499 },
  "com.dgmentertainment.poker.personalchips.medium": { chips: 15000, priceCents: 999 },
  "com.dgmentertainment.poker.personalchips.large": { chips: 45000, priceCents: 2499 },
  "com.dgmentertainment.poker.personalchips.mega": { chips: 200000, priceCents: 9999 },
  personal_chips_bust_rescue_99: { chips: 3000, priceCents: 99 },
  "com.dgmentertainment.poker.personalchips.bustrescue": { chips: 3000, priceCents: 99 },
  first_purchase_bundle_199: { chips: 6000, priceCents: 199 },
  "com.dgmentertainment.poker.firstpurchase.bundle": { chips: 6000, priceCents: 199 },
};

describe("P2 fix 21 — server grant tables are unchanged", () => {
  it("Stripes packs", () => expect(STRIPES_PACKS).toEqual(GOLDEN_STRIPES));
  it("club chip packs", () => expect(CLUB_CHIP_PACKS).toEqual(GOLDEN_CLUB));
  it("personal chip packs, bust rescue, first-purchase bundle", () => expect(PERSONAL_CHIP_PACK_CATALOG).toEqual(GOLDEN_PERSONAL));
  it("subscriptions (no Apple gold-pro yearly)", () => expect(SUBSCRIPTION_PRODUCTS).toEqual(GOLDEN_SUBS));
});

describe("P2 fix 21 — client derives from the same catalog", () => {
  it("store registration IDs, in display order", () => {
    expect([...STRIPES_PRODUCT_IDS]).toEqual(Object.keys(GOLDEN_STRIPES).slice(0, 5));
    expect([...APPLE_STRIPES_PRODUCT_IDS]).toEqual(Object.keys(GOLDEN_STRIPES).slice(5));
    expect([...CLUB_CHIP_PRODUCT_IDS]).toEqual(Object.keys(GOLDEN_CLUB));
  });

  it("iOS shop fallbacks match the old literals", () => {
    expect(APPLE_STRIPES_SHOP_PRODUCTS.map(p => [p.name, p.price, p.stripes, p.badge, p.featured])).toEqual([
      ["Starter Pack", "$0.99", 100, null, false],
      ["Small Pack", "$4.99", 550, null, false],
      ["Medium Pack", "$9.99", 1200, "BEST STARTER", false],
      ["Large Pack", "$24.99", 3250, "BEST VALUE", true],
      ["Mega Pack", "$99.99", 15000, "WHALE PACK", false],
    ]);
    expect(APPLE_SUBSCRIPTION_PRODUCTS.goldPro.price).toBe("$4.99");
    expect(APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.price).toBe("$9.99");
    expect(APPLE_SUBSCRIPTION_PRODUCTS.diamondElite.yearlyPrice).toBe("$59.99");
  });

  it("USD fallback formatting and savings copy", () => {
    expect(formatUsdCents(99)).toBe("$0.99");
    expect(formatUsdCents(9999)).toBe("$99.99");
    expect(usdYearlySavingsLine(499, 2999)).toBe("~$2.50/mo · save ~50%");
    expect(usdYearlySavingsLine(999, 5999)).toBe("~$5.00/mo · save ~50%");
  });

  it("catalog integrity: unique IDs, every plan resolvable by either store ID", () => {
    const ids = STRIPES_PACK_CATALOG.flatMap(p => [p.googleId, p.appleId]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const plan of SUBSCRIPTION_PLANS) {
      expect(subscriptionPlanFor(plan.googleId)).toBe(plan);
      if (plan.appleId) expect(subscriptionPlanFor(plan.appleId)).toBe(plan);
    }
  });
});
