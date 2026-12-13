// ─── Daily economy report + alerts (P2 fix 27) ───────────────────────────────
// Once a day (inside the nightly integrity run) and on demand for admins:
//   • chips minted / sunk per chip_transactions.source over the last 24 h
//   • Stripes minted / spent per stripe_transactions reason family
//   • compared with the trailing 7-day daily average, per source
// A source minting far above its own baseline — or a brand-new source minting
// at volume — logs an economy_alert line. That is how the next faucet is
// caught in a day instead of a quarter.

import { sql } from "drizzle-orm";
import { logEvent, notifyOps } from "./observability";

const DAY_MS = 24 * 60 * 60 * 1000;
export const BASELINE_DAYS = 7;

export interface SourceFlow {
  currency: "chips" | "stripes";
  source: string;
  minted: number;    // sum of positive changes
  sunk: number;      // sum of negative changes, as a positive number
  txCount: number;
  players: number;
}

export interface EconomyThresholds {
  multiplier: number;      // today's mint vs the source's 7-day daily average
  minChips: number;        // ignore chip sources minting less than this in a day
  minStripes: number;      // same for Stripes
}

export const DEFAULT_ECONOMY_THRESHOLDS: EconomyThresholds = {
  multiplier: Number(process.env.ECONOMY_ALERT_MULTIPLIER ?? 3),
  minChips: Number(process.env.ECONOMY_ALERT_MIN_CHIPS ?? 500_000),
  minStripes: Number(process.env.ECONOMY_ALERT_MIN_STRIPES ?? 5_000),
};

export interface EconomyAlert {
  currency: "chips" | "stripes";
  source: string;
  kind: "spike" | "new_source";
  minted: number;
  baselineDailyAvg: number;
  players: number;
}

export interface EconomyReport {
  windowStart: string;
  windowEnd: string;
  today: SourceFlow[];
  baselineDailyAvg: Record<string, number>;   // key `${currency}:${source}` → avg minted/day
  totals: { chipsMinted: number; chipsSunk: number; stripesMinted: number; stripesSpent: number };
  alerts: EconomyAlert[];
}

const key = (f: Pick<SourceFlow, "currency" | "source">) => `${f.currency}:${f.source}`;

/** Pure: which sources look like a faucet. */
export function detectEconomyAnomalies(
  today: SourceFlow[],
  baselineDailyAvg: Record<string, number>,
  t: EconomyThresholds = DEFAULT_ECONOMY_THRESHOLDS,
): EconomyAlert[] {
  const alerts: EconomyAlert[] = [];
  for (const f of today) {
    const floor = f.currency === "chips" ? t.minChips : t.minStripes;
    if (f.minted < floor) continue;
    const base = baselineDailyAvg[key(f)];
    if (base === undefined || base === 0) {
      alerts.push({ currency: f.currency, source: f.source, kind: "new_source", minted: f.minted, baselineDailyAvg: 0, players: f.players });
    } else if (f.minted > base * t.multiplier) {
      alerts.push({ currency: f.currency, source: f.source, kind: "spike", minted: f.minted, baselineDailyAvg: Math.round(base), players: f.players });
    }
  }
  return alerts.sort((a, b) => b.minted - a.minted);
}

function rowsOf(result: unknown): any[] {
  return Array.isArray(result) ? result : ((result as any)?.rows ?? []);
}

export type FlowQuery = (from: Date, to: Date) => Promise<SourceFlow[]>;

/** Both ledgers, grouped. chip_transactions has a source column (indexed with
 *  created_at since P1 fix 20); stripe_transactions groups by the reason's
 *  first segment, e.g. "subscription:gold_pro:monthly_drip" → "subscription". */
export const queryFlows: FlowQuery = async (from, to) => {
  // Lazy so importing this module (via integrityJobs) never opens a DB pool in tests.
  const { db } = await import("./db");
  const chips = rowsOf(await db.execute(sql`
    SELECT source,
           COALESCE(SUM(amount_change) FILTER (WHERE amount_change > 0), 0)::bigint  AS minted,
           COALESCE(-SUM(amount_change) FILTER (WHERE amount_change < 0), 0)::bigint AS sunk,
           COUNT(*)::int AS tx_count,
           COUNT(DISTINCT player_id)::int AS players
    FROM chip_transactions
    WHERE created_at >= ${from} AND created_at < ${to}
    GROUP BY source`));
  const stripes = rowsOf(await db.execute(sql`
    SELECT split_part(reason, ':', 1) AS source,
           COALESCE(SUM(amount) FILTER (WHERE amount > 0), 0)::bigint  AS minted,
           COALESCE(-SUM(amount) FILTER (WHERE amount < 0), 0)::bigint AS sunk,
           COUNT(*)::int AS tx_count,
           COUNT(DISTINCT player_id)::int AS players
    FROM stripe_transactions
    WHERE created_at >= ${from} AND created_at < ${to}
    GROUP BY 1`));
  const map = (currency: "chips" | "stripes") => (r: any): SourceFlow => ({
    currency,
    source: String(r.source ?? "unknown"),
    minted: Number(r.minted),
    sunk: Number(r.sunk),
    txCount: Number(r.tx_count),
    players: Number(r.players),
  });
  return [...chips.map(map("chips")), ...stripes.map(map("stripes"))];
};

export async function buildEconomyReport(
  now: Date = new Date(),
  query: FlowQuery = queryFlows,
  thresholds: EconomyThresholds = DEFAULT_ECONOMY_THRESHOLDS,
): Promise<EconomyReport> {
  const windowStart = new Date(now.getTime() - DAY_MS);
  const baselineStart = new Date(windowStart.getTime() - BASELINE_DAYS * DAY_MS);
  const [today, baseline] = await Promise.all([query(windowStart, now), query(baselineStart, windowStart)]);

  const baselineDailyAvg: Record<string, number> = {};
  for (const f of baseline) baselineDailyAvg[key(f)] = f.minted / BASELINE_DAYS;

  const totals = { chipsMinted: 0, chipsSunk: 0, stripesMinted: 0, stripesSpent: 0 };
  for (const f of today) {
    if (f.currency === "chips") { totals.chipsMinted += f.minted; totals.chipsSunk += f.sunk; }
    else { totals.stripesMinted += f.minted; totals.stripesSpent += f.sunk; }
  }

  return {
    windowStart: windowStart.toISOString(),
    windowEnd: now.toISOString(),
    today: [...today].sort((a, b) => b.minted - a.minted),
    baselineDailyAvg,
    totals,
    alerts: detectEconomyAnomalies(today, baselineDailyAvg, thresholds),
  };
}

/** Nightly entry point: one economy_daily line, plus one economy_alert per finding. */
export async function runDailyEconomyReport(now: Date = new Date(), query: FlowQuery = queryFlows): Promise<EconomyReport> {
  const report = await buildEconomyReport(now, query);
  logEvent("info", "economy_daily", {
    window_end: report.windowEnd,
    ...report.totals,
    chips_net: report.totals.chipsMinted - report.totals.chipsSunk,
    top_mint: report.today.slice(0, 8).map(f => ({ c: f.currency, s: f.source, m: f.minted, p: f.players })),
  });
  for (const a of report.alerts) notifyOps("economy_alert", { ...a });
  return report;
}
