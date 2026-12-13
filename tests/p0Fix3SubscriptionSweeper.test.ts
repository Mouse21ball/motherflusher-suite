import { describe, it, expect, vi, beforeEach } from "vitest";

const { due, reconcileGoogle, reconcileApple, fetchApple } = vi.hoisted(() => ({
  due: [] as any[],
  reconcileGoogle: vi.fn(async (t: string) => { if (t === "boom") throw new Error("Google 503"); return { action: "x", stripesGranted: 0 }; }),
  reconcileApple:  vi.fn(async () => ({ action: "x", stripesGranted: 0 })),
  fetchApple:      vi.fn(async (t: string) => (t === "missing" ? null : { originalTransactionId: t })),
}));
vi.mock("../server/storage", () => ({ storage: { getSubscriptionsDueForReconcile: vi.fn(async () => due) } }));
vi.mock("../server/billing", () => ({
  reconcileGoogleSubscription: reconcileGoogle,
  reconcileAppleSubscription:  reconcileApple,
  fetchAppleSubscriptionStatus: fetchApple,
  isAppleSubscriptionProduct: (p: string) => p.startsWith("com.dgmentertainment."),
  runYearlyStripesDrip: vi.fn(async () => ({ checked: 0, granted: 0 })),   // P1 fix 10
}));
import { runSubscriptionSweep } from "../server/subscriptionSweeper";

describe("P0 fix 3 — hourly sweeper re-checks lapsed subscriptions with the stores", () => {
  beforeEach(() => { due.length = 0; vi.clearAllMocks(); delete process.env.BILLING_TEST_MODE; });

  it("routes Google and Apple rows, survives one failure, skips test tokens", async () => {
    due.push(
      { id: "s1-google", productId: "sub_gold_pro_monthly", purchaseToken: "g1" },
      { id: "s2-apple", productId: "com.dgmentertainment.poker.diamond.monthly", purchaseToken: "1000" },
      { id: "s3-boom", productId: "sub_gold_pro_monthly", purchaseToken: "boom" },
      { id: "s4-test", productId: "sub_gold_pro_monthly", purchaseToken: "test_x" },
      { id: "s5-gone", productId: "com.dgmentertainment.poker.diamond.monthly", purchaseToken: "missing" },
    );
    const out = await runSubscriptionSweep();
    expect(out).toEqual({ checked: 5, failed: 1 });
    expect(reconcileGoogle.mock.calls.map(c => c[0])).toEqual(["g1", "boom"]);
    expect(fetchApple.mock.calls.map(c => c[0])).toEqual(["1000", "missing"]);
    expect(reconcileApple).toHaveBeenCalledTimes(1);
  });

  it("does nothing in billing test mode", async () => {
    process.env.BILLING_TEST_MODE = "true";
    due.push({ id: "s1", productId: "sub_gold_pro_monthly", purchaseToken: "g1" });
    expect(await runSubscriptionSweep()).toEqual({ checked: 0, failed: 0 });
    expect(reconcileGoogle).not.toHaveBeenCalled();
  });
});
