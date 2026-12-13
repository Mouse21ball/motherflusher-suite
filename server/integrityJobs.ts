// ─── Nightly integrity jobs (P1 fixes 13, 18, 19) ────────────────────────────
// Once a day at 09:30 UTC (04:30 Eastern, lowest traffic), single instance:
//   • ledger drift check  → [DRIFT-ALERT] log line when anything is found (fix 18)
//   • analytics retention → delete analytics_events older than 13 months (fix 19)
//   • Pub/Sub dedupe pruning → drop processed messageIds older than 30 days (fix 13)
//   • economy report → mint/sink per source vs 7-day baseline (P2 fix 27)
// Each step is isolated: one failing never skips the others.

import { storage } from "./storage";
import { runDailyEconomyReport } from "./economyReport";
import { notifyOps } from "./observability";

export const DAILY_RUN_UTC = { hour: 9, minute: 30 };
export const ANALYTICS_RETENTION_DAYS = 395;   // 13 months — matches the privacy policy
export const PUBSUB_DEDUPE_RETENTION_DAYS = 30;
export const DRIFT_WINDOW_HOURS = 48;          // overlaps the previous run

const DAY_MS = 24 * 60 * 60 * 1000;

export function msUntilNextDailyRun(now: Date, at = DAILY_RUN_UTC): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), at.hour, at.minute));
  if (next.getTime() <= now.getTime()) next.setTime(next.getTime() + DAY_MS);
  return next.getTime() - now.getTime();
}

export function analyticsCutoffDate(now: Date, retentionDays = ANALYTICS_RETENTION_DAYS): string {
  return new Date(now.getTime() - retentionDays * DAY_MS).toISOString().slice(0, 10);
}

export interface IntegrityRunResult {
  drift: { balanceMismatches: number; arithmeticErrors: number; chainBreaks: number } | null;
  analyticsDeleted: number | null;
  pubsubPruned: number | null;
  economyAlerts: number | null;
}

export async function runDailyIntegrity(now: Date = new Date()): Promise<IntegrityRunResult> {
  const result: IntegrityRunResult = { drift: null, analyticsDeleted: null, pubsubPruned: null, economyAlerts: null };

  try {
    const report = await storage.findLedgerDrift(DRIFT_WINDOW_HOURS);
    result.drift = {
      balanceMismatches: report.balanceMismatches,
      arithmeticErrors: report.arithmeticErrors,
      chainBreaks: report.chainBreaks,
    };
    const total = report.balanceMismatches + report.arithmeticErrors + report.chainBreaks;
    if (total > 0) {
      // P2 fix 27: also reaches a person (Sentry, tag ops=ledger_drift).
      notifyOps("ledger_drift", {
        balance_mismatch: report.balanceMismatches,
        arithmetic: report.arithmeticErrors,
        chain_break: report.chainBreaks,
      });
      console.error(
        `[DRIFT-ALERT] ledger drift: balance_mismatch=${report.balanceMismatches} ` +
        `arithmetic=${report.arithmeticErrors} chain_break=${report.chainBreaks} ` +
        `samples=${JSON.stringify(report.samples.slice(0, 10))}`,
      );
    } else {
      console.log(`[integrity] ledger drift check clean (window ${DRIFT_WINDOW_HOURS}h)`);
    }
  } catch (err: any) {
    console.error(`[integrity] drift check failed: ${err?.message ?? err}`);
  }

  try {
    result.analyticsDeleted = await storage.pruneAnalyticsEvents(analyticsCutoffDate(now));
    if (result.analyticsDeleted > 0) console.log(`[integrity] analytics retention deleted=${result.analyticsDeleted}`);
  } catch (err: any) {
    console.error(`[integrity] analytics retention failed: ${err?.message ?? err}`);
  }

  try {
    result.pubsubPruned = await storage.prunePubSubMessages(new Date(now.getTime() - PUBSUB_DEDUPE_RETENTION_DAYS * DAY_MS));
  } catch (err: any) {
    console.error(`[integrity] pubsub dedupe prune failed: ${err?.message ?? err}`);
  }

  try {
    // P2 fix 27: daily mint/sink per source; economy_alert lines on a spike.
    result.economyAlerts = (await runDailyEconomyReport(now)).alerts.length;
  } catch (err: any) {
    console.error(`[integrity] economy report failed: ${err?.message ?? err}`);
  }

  return result;
}

let firstTimer: ReturnType<typeof setTimeout> | null = null;
let dailyTimer: ReturnType<typeof setInterval> | null = null;

export function startIntegrityJobs(): void {
  if (firstTimer || dailyTimer) return;
  const wait = msUntilNextDailyRun(new Date());
  firstTimer = setTimeout(() => {
    firstTimer = null;
    void runDailyIntegrity();
    dailyTimer = setInterval(() => { void runDailyIntegrity(); }, DAY_MS);
  }, wait);
  console.log(`[integrity] nightly jobs scheduled (next run in ${Math.round(wait / 60_000)}m)`);
}

export function stopIntegrityJobs(): void {
  if (firstTimer) clearTimeout(firstTimer);
  if (dailyTimer) clearInterval(dailyTimer);
  firstTimer = null;
  dailyTimer = null;
}
