// ─── Load test: safety guards and bot policy (pure, unit-tested) ─────────────

import { evaluateBadugi } from "../../shared/modes/badugi";

// ── Never production ─────────────────────────────────────────────────────────
export const PRODUCTION_HOSTS = ["chainggangpoker.com", "www.chainggangpoker.com", "chaing-gang-poker.replit.app"];

/** Throws unless `target` is localhost or a host explicitly listed in LT_ALLOW_HOSTS,
 *  and never a production host, whatever the allow-list says. */
export function assertLoadTestTarget(target: string, allowHostsCsv = ""): URL {
  const url = new URL(target);
  const host = url.hostname.toLowerCase();
  if (PRODUCTION_HOSTS.includes(host)) throw new Error(`refusing to load-test production (${host})`);
  const allowed = new Set(["localhost", "127.0.0.1", "::1", ...allowHostsCsv.split(",").map(h => h.trim().toLowerCase()).filter(Boolean)]);
  if (!allowed.has(host)) throw new Error(`host ${host} is not in LT_ALLOW_HOSTS (staging hosts must be listed explicitly)`);
  return url;
}

/** Production has ~1,100 real profiles; a staging database built for the test has ~none. */
export const MAX_REAL_PROFILES_IN_STAGING = 50;
export function assertStagingDatabase(realProfileCount: number): void {
  if (realProfileCount > MAX_REAL_PROFILES_IN_STAGING) {
    throw new Error(`database has ${realProfileCount} non-load-test profiles — this looks like production; refusing`);
  }
}

// ── Bot decisions (Badugi, server-authoritative protocol) ────────────────────
export interface WirePlayer {
  id: string;
  status?: string;
  hasActed?: boolean;
  bet?: number;
  chips?: number;
  cards?: { rank: string; suit: string; isHidden?: boolean }[];
}
export interface WireState {
  phase: string;
  activePlayerId?: string | null;
  currentBet?: number;
  pot?: number;
  players: WirePlayer[];
}
export interface BotMove { action: string; payload: unknown }

/** What the load client sends for its seat, or null to wait. Stands pat on
 *  draws, calls or checks every bet, declares LOW with a valid Badugi and
 *  folds otherwise: legal, cheap, and it keeps hands moving to showdown. */
export function decideBadugiMove(state: WireState, mySeat: string, drawPayload: unknown = []): BotMove | null {
  const me = state.players.find(p => p.id === mySeat);
  if (!me || (me.status && me.status !== "active")) {
    return state.phase === "WAITING" ? { action: "start", payload: null } : null;
  }
  const myTurn = state.activePlayerId === mySeat;
  switch (true) {
    case state.phase === "WAITING":
      return { action: "start", payload: null };
    case state.phase === "ANTE":
      return me.hasActed ? null : { action: "ante", payload: null };
    case state.phase === "DECLARE": {
      if (me.hasActed || (state.activePlayerId && !myTurn)) return null;
      const valid = evaluateBadugi((me.cards ?? []) as any)?.isValidBadugi;
      return { action: "declare", payload: { declaration: valid ? "LOW" : "FOLD" } };
    }
    case state.phase.startsWith("BET"):
      if (!myTurn) return null;
      return (state.currentBet ?? 0) > (me.bet ?? 0) ? { action: "call", payload: null } : { action: "check", payload: null };
    case state.phase.startsWith("DRAW"):
      return myTurn && !me.hasActed ? { action: "draw", payload: drawPayload } : null;
    default:
      return null;
  }
}

/** A key that changes whenever the decision could differ; used to send each move once. */
export function moveKey(state: WireState, mySeat: string): string {
  const me = state.players.find(p => p.id === mySeat);
  return [state.phase, state.activePlayerId ?? "", state.currentBet ?? 0, state.pot ?? 0, me?.hasActed ? 1 : 0].join("|");
}

// ── Measurements ─────────────────────────────────────────────────────────────
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

export interface StageResult {
  tables: number;
  clients: number;
  actions: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  handsPerSec: number;
  errorRate: number;
  unexpectedDisconnects: number;
}

export interface Slo { p95Ms: number; p99Ms: number; maxErrorRate: number; maxDisconnects: number }
export const DEFAULT_SLO: Slo = { p95Ms: 300, p99Ms: 1000, maxErrorRate: 0.001, maxDisconnects: 0 };

/** Client-side SLO for a stage. Server-side limits (event-loop p99, CPU) come
 *  from the capacity lines and are applied in the report. */
export function stagePasses(r: StageResult, slo: Slo = DEFAULT_SLO): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (r.actions === 0) reasons.push("no actions measured");
  if (r.p95Ms > slo.p95Ms) reasons.push(`p95 ${r.p95Ms}ms > ${slo.p95Ms}ms`);
  if (r.p99Ms > slo.p99Ms) reasons.push(`p99 ${r.p99Ms}ms > ${slo.p99Ms}ms`);
  if (r.errorRate > slo.maxErrorRate) reasons.push(`error rate ${(r.errorRate * 100).toFixed(2)}% > ${(slo.maxErrorRate * 100).toFixed(2)}%`);
  if (r.unexpectedDisconnects > slo.maxDisconnects) reasons.push(`${r.unexpectedDisconnects} unexpected disconnects`);
  return { ok: reasons.length === 0, reasons };
}
