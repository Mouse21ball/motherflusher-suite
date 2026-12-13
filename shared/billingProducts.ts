// Store product identifiers shared by client-side registration and server verification.
export const GOOGLE_SUBSCRIPTION_PRODUCT_IDS = {
  goldProMonthly: "sub_gold_pro_monthly",
  goldProYearly: "sub_gold_pro_yearly",
  diamondEliteMonthly: "sub_diamond_elite_monthly",
  diamondEliteYearly: "sub_diamond_elite_yearly",
} as const;

export const GOOGLE_SUBSCRIPTION_PRODUCT_ID_LIST = [
  GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly,
  GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly,
  GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly,
  GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly,
] as const;

export const APPLE_SUBSCRIPTION_PRODUCTS = {
  goldProMonthly: "com.dgmentertainment.poker.goldpro.monthly",
  diamondEliteMonthly: "com.dgmentertainment.poker.diamond.monthly",
  diamondEliteYearly: "com.dgmentertainment.poker.diamond.yearly",
} as const;

export const APPLE_SUBSCRIPTION_PRODUCT_IDS = [
  APPLE_SUBSCRIPTION_PRODUCTS.goldProMonthly,
  APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteMonthly,
  APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteYearly,
] as const;

export const PERSONAL_CHIP_PACKS = [
  { tier: "starter", chips: 1_000, priceCents: 99 },
  { tier: "small", chips: 6_000, priceCents: 499 },
  { tier: "medium", chips: 15_000, priceCents: 999 },
  { tier: "large", chips: 45_000, priceCents: 2_499 },
  { tier: "mega", chips: 200_000, priceCents: 9_999 },
] as const;

export const GOOGLE_PERSONAL_CHIP_PRODUCTS = {
  starter: "personal_chips_starter_99",
  small: "personal_chips_small_499",
  medium: "personal_chips_medium_999",
  large: "personal_chips_large_2499",
  mega: "personal_chips_mega_9999",
} as const;

export const APPLE_PERSONAL_CHIP_PRODUCTS = {
  starter: "com.dgmentertainment.poker.personalchips.starter",
  small: "com.dgmentertainment.poker.personalchips.small",
  medium: "com.dgmentertainment.poker.personalchips.medium",
  large: "com.dgmentertainment.poker.personalchips.large",
  mega: "com.dgmentertainment.poker.personalchips.mega",
} as const;

// One-time $0.99 bust-rescue offer; keep platform IDs centralized for later store mapping.
export const BUST_RESCUE_PRODUCT = {
  chips: 3_000,
  priceCents: 99,
  googleId: "personal_chips_bust_rescue_99",
  appleId: "com.dgmentertainment.poker.personalchips.bustrescue",
  offerDurationMs: 10 * 60 * 1000,
} as const;

// One-time 24-hour introduction offer shown from the first Shop visit.
export const FIRST_PURCHASE_BUNDLE = {
  chips: 6_000,
  stripes: 200,
  priceCents: 199,
  offerDurationMs: 24 * 60 * 60 * 1000,
  googleId: "first_purchase_bundle_199",
  appleId: "com.dgmentertainment.poker.firstpurchase.bundle",
} as const;

export const GOOGLE_PERSONAL_CHIP_PRODUCT_IDS = [
  ...Object.values(GOOGLE_PERSONAL_CHIP_PRODUCTS),
  BUST_RESCUE_PRODUCT.googleId,
  FIRST_PURCHASE_BUNDLE.googleId,
];
export const APPLE_PERSONAL_CHIP_PRODUCT_IDS = [
  ...Object.values(APPLE_PERSONAL_CHIP_PRODUCTS),
  BUST_RESCUE_PRODUCT.appleId,
  FIRST_PURCHASE_BUNDLE.appleId,
];
export const PERSONAL_CHIP_PRODUCT_BY_GOOGLE_ID: Record<string, string> = {
  [GOOGLE_PERSONAL_CHIP_PRODUCTS.starter]: APPLE_PERSONAL_CHIP_PRODUCTS.starter,
  [GOOGLE_PERSONAL_CHIP_PRODUCTS.small]: APPLE_PERSONAL_CHIP_PRODUCTS.small,
  [GOOGLE_PERSONAL_CHIP_PRODUCTS.medium]: APPLE_PERSONAL_CHIP_PRODUCTS.medium,
  [GOOGLE_PERSONAL_CHIP_PRODUCTS.large]: APPLE_PERSONAL_CHIP_PRODUCTS.large,
  [GOOGLE_PERSONAL_CHIP_PRODUCTS.mega]: APPLE_PERSONAL_CHIP_PRODUCTS.mega,
};

// A missing Apple equivalent is intentionally null; do not route an iOS purchase
// through a Google Play product identifier.
export const APPLE_SUBSCRIPTION_PRODUCT_BY_GOOGLE_ID: Record<string, string | null> = {
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly]: APPLE_SUBSCRIPTION_PRODUCTS.goldProMonthly,
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly]: null,
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly]: APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteMonthly,
  [GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly]: APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteYearly,
};
// ─── Single product catalog (P2 fix 21) ───────────────────────────────────────
// The ONE place a pack's contents, USD list price and store IDs are written.
// Server grants (server/billing.ts), client store registration and the Shop's
// fallback prices are all derived from these tables. Store IDs must match Play
// Console / App Store Connect exactly; changing a priceCents here changes only
// the USD fallback display and purchase_transactions.price_usd_cents — the
// amount charged is always set in the store consoles.

export interface StripesPackDef {
  readonly tier: "starter" | "small" | "medium" | "large" | "mega";
  readonly name: string;
  readonly stripes: number;
  readonly priceCents: number;
  readonly googleId: string;
  readonly appleId: string;
  readonly badge: string | null;
  readonly featured: boolean;
}

export const STRIPES_PACK_CATALOG = [
  { tier: "starter", name: "Starter Pack", stripes: 100,   priceCents: 99,   googleId: "stripes_starter_99", appleId: "com.dgmentertainment.poker.stripes.starter.v2",  badge: null,           featured: false },
  { tier: "small",   name: "Small Pack",   stripes: 550,   priceCents: 499,  googleId: "stripes_small_499",  appleId: "com.dgmentertainment.poker.stripes.standard.v2", badge: null,           featured: false },
  { tier: "medium",  name: "Medium Pack",  stripes: 1200,  priceCents: 999,  googleId: "stripes_medium_999", appleId: "com.dgmentertainment.poker.stripes.popular.v2",  badge: "BEST STARTER", featured: false },
  { tier: "large",   name: "Large Pack",   stripes: 3250,  priceCents: 2499, googleId: "stripes_large_2499", appleId: "com.dgmentertainment.poker.stripes.big.v2",      badge: "BEST VALUE",   featured: true  },
  { tier: "mega",    name: "Mega Pack",    stripes: 15000, priceCents: 9999, googleId: "stripes_mega_9999",  appleId: "com.dgmentertainment.poker.stripes.mega.v2",     badge: "WHALE PACK",   featured: false },
] as const satisfies readonly StripesPackDef[];

// Club chips credit a crew bank. Google Play only (no App Store products yet).
export const CLUB_CHIP_PACK_CATALOG = [
  { googleId: "club-chips-small-999",   chips: 10_000, priceCents: 999  },
  { googleId: "club-chips-medium-2499", chips: 30_000, priceCents: 2499 },
  { googleId: "club-chips-large-4999",  chips: 75_000, priceCents: 4999 },
] as const;

export interface SubscriptionPlanDef {
  readonly tier: "gold_pro" | "diamond_elite";
  readonly billingPeriod: "monthly" | "yearly";
  readonly priceCents: number;
  readonly stripesOnStart: number;      // credited when the subscription first activates
  readonly stripesMonthly: number;      // credited each month (renewal, or yearly drip)
  readonly dailyChipMultiplier: number;
  readonly xpMultiplier: number;
  readonly frameId: string;
  readonly googleId: string;
  readonly appleId: string | null;      // null = not sold on the App Store
}

const GOLD_PRO = { tier: "gold_pro", stripesOnStart: 1000, stripesMonthly: 1000, dailyChipMultiplier: 2, xpMultiplier: 1.5, frameId: "frame_gold_subscription" } as const;
const DIAMOND_ELITE = { tier: "diamond_elite", stripesOnStart: 2500, stripesMonthly: 2500, dailyChipMultiplier: 3, xpMultiplier: 2.0, frameId: "frame_diamond_animated" } as const;

export const SUBSCRIPTION_PLANS: readonly SubscriptionPlanDef[] = [
  { ...GOLD_PRO,      billingPeriod: "monthly", priceCents: 499,  googleId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProMonthly,      appleId: APPLE_SUBSCRIPTION_PRODUCTS.goldProMonthly },
  { ...GOLD_PRO,      billingPeriod: "yearly",  priceCents: 2999, googleId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.goldProYearly,       appleId: null },
  { ...DIAMOND_ELITE, billingPeriod: "monthly", priceCents: 999,  googleId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly, appleId: APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteMonthly },
  { ...DIAMOND_ELITE, billingPeriod: "yearly",  priceCents: 5999, googleId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly,  appleId: APPLE_SUBSCRIPTION_PRODUCTS.diamondEliteYearly },
];

/** The plan sold under a store product ID (Google or Apple). */
export function subscriptionPlanFor(productId: string): SubscriptionPlanDef | undefined {
  return SUBSCRIPTION_PLANS.find(p => p.googleId === productId || p.appleId === productId);
}

/** USD list price for display fallbacks: 499 → "$4.99". */
export function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** "~$2.50/mo · save ~50%" from list prices — the fallback before the store loads. */
export function usdYearlySavingsLine(monthlyCents: number, yearlyCents: number): string {
  const perMonth = formatUsdCents(Math.round(yearlyCents / 12));
  const pct = Math.round(100 * (1 - yearlyCents / (12 * monthlyCents)));
  return pct > 0 ? `~${perMonth}/mo · save ~${pct}%` : `~${perMonth}/mo`;
}
