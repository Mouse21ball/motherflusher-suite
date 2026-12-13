// ─── Subscription sweeper (P0 fix 3) ─────────────────────────────────────────
// Benefits are gated on the stores, not on our clock alone. Every hour, each
// subscription that still grants (or may regain) benefits but whose stored
// expiry has passed is re-read from Google Play / the App Store and reconciled:
//   • renewed while no webhook reached us → period credited once (idempotent)
//   • in billing grace                    → benefits continue
//   • lapsed / refunded                   → tier cleared, frame restored
// This is also the safety net behind every missed or failed webhook.
// Single GCE instance: one in-process timer; `running` prevents overlap.

import { storage } from "./storage";
import {
  reconcileGoogleSubscription,
  reconcileAppleSubscription,
  fetchAppleSubscriptionStatus,
  isAppleSubscriptionProduct,
  runYearlyStripesDrip,
} from "./billing";

const INTERVAL_MS     = 60 * 60 * 1000;          // hourly
const FIRST_RUN_MS    = 2 * 60 * 1000;           // let boot finish first
const LAPSE_GRACE_MS  = 10 * 60 * 1000;          // stores renew a little after expiry
const LOOKBACK_MS     = 60 * 24 * 60 * 60 * 1000; // hourly: stop polling rows lapsed > 60 days
const FULL_LOOKBACK_MS = 10 * 365 * 24 * 60 * 60 * 1000; // first run after boot: everything
const BATCH_LIMIT     = 1000;

let handle: ReturnType<typeof setInterval> | null = null;
let running = false;

export async function runSubscriptionSweep(
  now: number = Date.now(),
  lookbackMs: number = LOOKBACK_MS,
): Promise<{ checked: number; failed: number }> {
  if (running) return { checked: 0, failed: 0 };
  if (process.env.BILLING_TEST_MODE === "true") return { checked: 0, failed: 0 };
  running = true;
  try {
    const due = await storage.getSubscriptionsDueForReconcile(
      new Date(now - LAPSE_GRACE_MS),
      new Date(now - lookbackMs),
      BATCH_LIMIT,
    );
    let failed = 0;
    for (const sub of due) {
      if (sub.purchaseToken.startsWith("test_")) continue;
      try {
        if (isAppleSubscriptionProduct(sub.productId)) {
          const latest = await fetchAppleSubscriptionStatus(sub.purchaseToken);
          if (latest) {
            await reconcileAppleSubscription(latest);
          } else {
            console.warn(`[subSweep] apple subscription not found at Apple sub=${sub.id.slice(0, 8)}`);
          }
        } else {
          await reconcileGoogleSubscription(sub.purchaseToken);
        }
      } catch (err: any) {
        failed++;
        console.warn(`[subSweep] reconcile failed sub=${sub.id.slice(0, 8)}: ${err?.message ?? err}`);
      }
    }
    if (due.length > 0) {
      console.log(`[subSweep] checked=${due.length} failed=${failed}`);
    }
    // P1 fix 10: monthly Stripes for yearly plans. Idempotent per month, so
    // running it hourly is harmless; it runs after reconcile so lapsed plans
    // are already excluded.
    try {
      await runYearlyStripesDrip(new Date(now));
    } catch (err: any) {
      failed++;
      console.warn(`[subSweep] yearly drip failed: ${err?.message ?? err}`);
    }
    return { checked: due.length, failed };
  } catch (err: any) {
    console.error(`[subSweep] sweep failed: ${err?.message ?? err}`);
    return { checked: 0, failed: 1 };
  } finally {
    running = false;
  }
}

export function startSubscriptionSweeper(): void {
  if (handle) return;
  // First run after each boot looks back over every row, so subscriptions that
  // lapsed long before this fix shipped (e.g. cancelled iOS subscribers still
  // holding a tier) are corrected once. Hourly runs then only look back 60 days.
  setTimeout(() => { void runSubscriptionSweep(Date.now(), FULL_LOOKBACK_MS); }, FIRST_RUN_MS);
  handle = setInterval(() => { void runSubscriptionSweep(); }, INTERVAL_MS);
  console.log(`[subSweep] scheduled (interval=${INTERVAL_MS / 60_000}m)`);
}

export function stopSubscriptionSweeper(): void {
  if (handle) clearInterval(handle);
  handle = null;
}
