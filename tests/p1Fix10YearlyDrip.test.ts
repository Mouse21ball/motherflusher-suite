// P1 fix 10 — yearly plans receive stripesMonthly every month.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { subs, credits, grants } = vi.hoisted(() => ({
  subs: [] as any[], credits: new Set<string>(), grants: [] as any[],
}));
vi.mock("../server/storage", () => ({
  storage: {
    getYearlySubscriptionsForDrip: vi.fn(async () => subs),
    applySubscriptionDripCredit: vi.fn(async (i: any) => {
      if (credits.has(i.creditKey)) return false;
      credits.add(i.creditKey); grants.push(i); return true;
    }),
  },
}));
import { dueYearlyDripMonths, runYearlyStripesDrip, YEARLY_DRIP_INTERVAL_MS, SUBSCRIPTION_PRODUCTS } from "../server/billing";
import { GOOGLE_SUBSCRIPTION_PRODUCT_IDS } from "../shared/billingProducts";

const M = YEARLY_DRIP_INTERVAL_MS;
const start = new Date("2026-01-01T00:00:00Z");
const at = (months: number) => new Date(start.getTime() + months * M + 60_000);

describe("P1 fix 10 — yearly Stripes drip", () => {
  beforeEach(() => { subs.length = 0; credits.clear(); grants.length = 0; });

  it("month 0 (activation) and renewal months are never dripped", () => {
    expect(dueYearlyDripMonths(start, at(0))).toEqual([]);
    expect(dueYearlyDripMonths(start, at(12))).toEqual([]);   // renewal month: covered by the renewal credit
    expect(dueYearlyDripMonths(start, at(13))).toEqual([13]);
  });

  it("catches up every elapsed month of the current cycle, never earlier cycles", () => {
    expect(dueYearlyDripMonths(start, at(5))).toEqual([1, 2, 3, 4, 5]);
    expect(dueYearlyDripMonths(start, at(11))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(dueYearlyDripMonths(start, at(14))).toEqual([13, 14]);
  });

  it("grants each month once across repeated runs; monthly plans are untouched", async () => {
    const yearly = GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteYearly;
    subs.push(
      { id: "s-year", playerId: "p1", productId: yearly, startedAt: start },
      { id: "s-month", playerId: "p2", productId: GOOGLE_SUBSCRIPTION_PRODUCT_IDS.diamondEliteMonthly, startedAt: start },
    );
    const a = await runYearlyStripesDrip(at(3));
    const b = await runYearlyStripesDrip(at(3));
    const c = await runYearlyStripesDrip(at(4));
    expect(a.granted).toBe(3);
    expect(b.granted).toBe(0);
    expect(c.granted).toBe(1);
    expect(grants.every(g => g.playerId === "p1")).toBe(true);
    expect(grants.every(g => g.stripes === SUBSCRIPTION_PRODUCTS[yearly].stripesMonthly)).toBe(true);
    expect(grants.map(g => g.creditKey)).toEqual(["drip:s-year:1", "drip:s-year:2", "drip:s-year:3", "drip:s-year:4"]);
  });

  it("a full year yields 12 grants: 1 activation + 11 drips", () => {
    expect(1 + dueYearlyDripMonths(start, at(11)).length).toBe(12);
  });
});
