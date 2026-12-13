// ─── Load test runner (wave 3; decides fix 26) ───────────────────────────────
// LOCAL OR STAGING ONLY. Refuses production hosts outright.
//
//   LT_TARGET=http://localhost:5000 npx tsx script/loadtest/run.ts
//
// Each load client is one seeded account (script/loadtest/seed.ts): it fetches a
// ws-ticket, opens /ws, joins a server-authoritative Badugi table and plays every
// turn with the policy in ./policy.ts after a human-like think time. Stages ramp
// the table count; each stage warms up, then holds, and is judged against the
// SLO. The run stops at the first failing stage: the stage before it is the
// ceiling. Pair the output with the server's `capacity` log lines
// (CAPACITY_GAUGE_MS=10000 on the server under test).
//
// Env (defaults):
//   LT_TARGET            http://localhost:5000
//   LT_ALLOW_HOSTS       ""            staging hostnames, comma-separated (localhost always allowed)
//   LT_ACCOUNTS_FILE     /tmp/cgp-loadtest-accounts.json
//   LT_STAGES            5,10,25,50,100,200,400   tables per stage
//   LT_CLIENTS_PER_TABLE 1             1 = one load client + server bots (quick play); 2–5 = humans only
//   LT_WARMUP_S          20
//   LT_HOLD_S            180
//   LT_THINK_MS          1200          mean think time (±50%)
//   LT_DRAW_PAYLOAD      []            JSON payload for a stand-pat draw
//   LT_REPORT            /tmp/cgp-loadtest-report.json

import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import {
  assertLoadTestTarget, decideBadugiMove, moveKey, percentile, stagePasses,
  type StageResult, type WireState,
} from "./policy";

const env = process.env;
const target = assertLoadTestTarget(env.LT_TARGET ?? "http://localhost:5000", env.LT_ALLOW_HOSTS ?? "");
const wsBase = `${target.protocol === "https:" ? "wss" : "ws"}://${target.host}`;
const stages = (env.LT_STAGES ?? "5,10,25,50,100,200,400").split(",").map(Number).filter(n => n > 0);
const perTable = Math.min(5, Math.max(1, Number(env.LT_CLIENTS_PER_TABLE ?? 1)));
const warmupS = Number(env.LT_WARMUP_S ?? 20);
const holdS = Number(env.LT_HOLD_S ?? 180);
const thinkMs = Number(env.LT_THINK_MS ?? 1200);
const drawPayload = JSON.parse(env.LT_DRAW_PAYLOAD ?? "[]");
const accounts: { profileId: string; sessionToken: string; name: string }[] =
  JSON.parse(readFileSync(env.LT_ACCOUNTS_FILE ?? "/tmp/cgp-loadtest-accounts.json", "utf8"));

const needed = stages[stages.length - 1] * perTable;
if (accounts.length < needed) throw new Error(`need ${needed} seeded accounts, have ${accounts.length}`);

// ── Shared counters (reset per stage) ─────────────────────────────────────────
const stat = { latencies: [] as number[], actions: 0, errors: 0, hands: 0, disconnects: 0, errorSamples: new Map<string, number>() };
function resetStats() {
  stat.latencies = []; stat.actions = 0; stat.errors = 0; stat.hands = 0; stat.disconnects = 0; stat.errorSamples.clear();
}

let stopping = false;

class LoadClient {
  ws: WebSocket | null = null;
  seat: string | null = null;
  state: WireState | null = null;
  lastKey = "";
  sentAt: number | null = null;
  showdownSince: number | null = null;
  timer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly index: number, readonly tableId: string, readonly countsHands: boolean) {}

  private get account() { return accounts[this.index]; }
  // Distinct client IPs, so per-IP API limits behave as they would for real
  // players. Only meaningful when nothing sits between this script and the
  // server (Express trusts one proxy hop).
  private get fakeIp() { return `10.${(this.index >> 16) & 255}.${(this.index >> 8) & 255}.${this.index & 255}`; }

  async connect(): Promise<void> {
    const res = await fetch(new URL("/api/auth/ws-ticket", target), {
      headers: { "X-Session-Token": this.account.sessionToken, "X-Forwarded-For": this.fakeIp },
    });
    if (!res.ok) throw new Error(`ws-ticket ${res.status}`);
    const { ticket } = (await res.json()) as { ticket: string };
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${wsBase}/ws?ticket=${encodeURIComponent(ticket)}`, { headers: { "X-Forwarded-For": this.fakeIp } });
      this.ws = ws;
      ws.once("open", () => {
        ws.send(JSON.stringify({
          type: "join", tableId: this.tableId, modeId: "badugi", playerId: randomUUID(), identityId: this.account.profileId,
          name: this.account.name, seatId: "", authoritative: true, quickPlay: perTable === 1,
        }));
        resolve();
      });
      ws.once("error", reject);
      ws.on("message", data => this.onMessage(String(data)));
      ws.on("close", () => { if (!stopping) stat.disconnects++; });
    });
  }

  private onMessage(raw: string) {
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === "badugi:init") { this.seat = msg.playerId === "__spectator__" ? null : msg.playerId; this.onState(msg.state); return; }
    if (msg.type === "badugi:snapshot") { this.onState(msg.state); return; }
    if (msg.type === "error") {
      stat.errors++;
      const k = String(msg.message ?? "?").slice(0, 80);
      stat.errorSamples.set(k, (stat.errorSamples.get(k) ?? 0) + 1);
    }
  }

  private onState(state: WireState) {
    const prevPhase = this.state?.phase;
    this.state = state;
    if (this.sentAt !== null) { stat.latencies.push(Date.now() - this.sentAt); this.sentAt = null; }
    if (state.phase === "SHOWDOWN" && prevPhase !== "SHOWDOWN") {
      if (this.countsHands) stat.hands++;
      this.showdownSince = Date.now();
    }
    if (state.phase !== "SHOWDOWN") this.showdownSince = null;
    this.plan();
  }

  private plan() {
    if (!this.seat || !this.state || this.timer) return;
    let move = decideBadugiMove(this.state, this.seat, drawPayload);
    if (!move && this.state.phase === "SHOWDOWN" && this.showdownSince && Date.now() - this.showdownSince > 10_000) {
      move = { action: "restart", payload: null };
    }
    const key = moveKey(this.state, this.seat);
    if (!move || key === this.lastKey) return;
    this.lastKey = key;
    const delay = thinkMs * (0.5 + Math.random());
    const m = move;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (stopping || this.ws?.readyState !== WebSocket.OPEN) return;
      this.ws.send(JSON.stringify({ type: "badugi:action", tableId: this.tableId, playerId: this.seat, action: m.action, payload: m.payload }));
      stat.actions++;
      this.sentAt = Date.now();
    }, delay);
  }

  close() { if (this.timer) clearTimeout(this.timer); this.ws?.close(); }
}

const clients: LoadClient[] = [];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const runId = randomUUID().slice(0, 8);

async function growTo(tables: number) {
  const want = tables * perTable;
  while (clients.length < want) {
    const batch: Promise<void>[] = [];
    for (let i = 0; i < 20 && clients.length < want; i++) {
      const idx = clients.length;
      const table = Math.floor(idx / perTable);
      const c = new LoadClient(idx, `lt-${runId}-${table}`, idx % perTable === 0);
      clients.push(c);
      batch.push(c.connect().catch(err => { stat.errors++; console.warn(`[lt] client ${idx} connect failed: ${err.message}`); }));
    }
    await Promise.all(batch);
    await sleep(1000);   // ≤ 20 new connections per second
  }
}

async function main() {
  console.log(`[lt] target ${target.origin} · stages ${stages.join(",")} tables · ${perTable} client(s)/table · hold ${holdS}s`);
  const results: (StageResult & { ok: boolean; reasons: string[]; errorSamples: Record<string, number> })[] = [];
  let ceiling: StageResult | null = null;

  for (const tables of stages) {
    await growTo(tables);
    await sleep(warmupS * 1000);
    resetStats();
    await sleep(holdS * 1000);
    const sorted = [...stat.latencies].sort((a, b) => a - b);
    const r: StageResult = {
      tables,
      clients: clients.length,
      actions: stat.actions,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      handsPerSec: Math.round((stat.hands / holdS) * 100) / 100,
      errorRate: stat.actions ? stat.errors / stat.actions : 0,
      unexpectedDisconnects: stat.disconnects,
    };
    const verdict = stagePasses(r);
    results.push({ ...r, ...verdict, errorSamples: Object.fromEntries(stat.errorSamples) });
    console.log(`[lt] ${tables} tables / ${r.clients} clients: p50 ${r.p50Ms} p95 ${r.p95Ms} p99 ${r.p99Ms} ms · ${r.handsPerSec} hands/s · ` +
      `errors ${(r.errorRate * 100).toFixed(2)}% · disconnects ${r.unexpectedDisconnects} → ${verdict.ok ? "PASS" : "FAIL: " + verdict.reasons.join("; ")}`);
    if (!verdict.ok) break;
    ceiling = r;
  }

  stopping = true;
  clients.forEach(c => c.close());
  const report = { runId, target: target.origin, perTable, holdS, thinkMs, results, ceiling };
  writeFileSync(env.LT_REPORT ?? "/tmp/cgp-loadtest-report.json", JSON.stringify(report, null, 2));
  console.log(ceiling
    ? `[lt] client-side ceiling: ${ceiling.tables} tables, ${ceiling.clients} clients, ${ceiling.handsPerSec} hands/s — check the server capacity lines for the same window`
    : "[lt] the first stage already failed — fix that before reading anything else");
  setTimeout(() => process.exit(0), 500);
}

main().catch(err => { console.error(`[lt] ${err.message}`); process.exit(1); });
