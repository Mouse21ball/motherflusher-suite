// ─── Capacity gauge (wave 3, input to the fix-26 decision) ───────────────────
// One structured `capacity` line per interval (default 60 s; CAPACITY_GAUGE_MS):
// open sockets, connected players, seated humans and tables per mode, event-loop
// delay (p50/p99/max), CPU and memory. In production it measures the real peak
// the 100× decision is compared against; during a load test (10 s interval) it
// is the server-side half of the measurements.

import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import { logEvent } from "./observability";
import { connectedSocketStats } from "./wsSessionRegistry";
import { getActiveBadugiTables } from "./gameEngine";
import { getActiveGenericTables } from "./genericEngine";
import { getLLActiveTables } from "./ladyluckEngine";

export interface CapacitySources {
  sockets: () => { sockets: number; players: number };
  badugi: () => { humanCount: number; playerCount: number }[];
  generic: () => { modeId: string; humanCount: number; playerCount: number }[];
  ladyLuck: () => { playerCount: number }[];
}

export interface CapacitySample {
  sockets: number;
  players_connected: number;
  humans_seated: number;          // Badugi + other card modes (bots excluded)
  ladyluck_seated: number;        // Lady Luck reports seats incl. bots
  tables: Record<string, number>;
  loop_p50_ms: number;
  loop_p99_ms: number;
  loop_max_ms: number;
  cpu_pct: number;
  rss_mb: number;
  heap_mb: number;
}

const LIVE_SOURCES: CapacitySources = {
  sockets: connectedSocketStats,
  badugi: getActiveBadugiTables,
  generic: getActiveGenericTables,
  ladyLuck: getLLActiveTables,
};

const ms = (ns: number) => Math.round((ns / 1e6) * 10) / 10;

/** Pure apart from its inputs: one sample from the sources, a loop-delay histogram and CPU deltas. */
export function captureCapacity(
  src: CapacitySources,
  loop: Pick<IntervalHistogram, "percentile" | "max">,
  cpuDeltaMicros: number,
  wallDeltaMs: number,
  mem: { rss: number; heapUsed: number },
): CapacitySample {
  const tables: Record<string, number> = {};
  let humans = 0;
  let llSeated = 0;
  for (const t of src.badugi()) { tables.badugi = (tables.badugi ?? 0) + 1; humans += t.humanCount; }
  for (const t of src.generic()) { tables[t.modeId] = (tables[t.modeId] ?? 0) + 1; humans += t.humanCount; }
  for (const t of src.ladyLuck()) { tables.ladyluck = (tables.ladyluck ?? 0) + 1; llSeated += t.playerCount; }
  const s = src.sockets();
  return {
    sockets: s.sockets,
    players_connected: s.players,
    humans_seated: humans,
    ladyluck_seated: llSeated,
    tables,
    loop_p50_ms: ms(loop.percentile(50)),
    loop_p99_ms: ms(loop.percentile(99)),
    loop_max_ms: ms(loop.max),
    cpu_pct: wallDeltaMs > 0 ? Math.round((cpuDeltaMicros / 1000 / wallDeltaMs) * 1000) / 10 : 0,
    rss_mb: Math.round(mem.rss / 1048576),
    heap_mb: Math.round(mem.heapUsed / 1048576),
  };
}

let timer: ReturnType<typeof setInterval> | null = null;
let histogram: IntervalHistogram | null = null;

export function startCapacityGauge(
  intervalMs = Number(process.env.CAPACITY_GAUGE_MS ?? 60_000),
  sources: CapacitySources = LIVE_SOURCES,
): void {
  if (timer || !(intervalMs > 0)) return;
  histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  let lastCpu = process.cpuUsage();
  let lastAt = Date.now();
  timer = setInterval(() => {
    try {
      const cpu = process.cpuUsage(lastCpu);
      const now = Date.now();
      const sample = captureCapacity(sources, histogram!, cpu.user + cpu.system, now - lastAt, process.memoryUsage());
      lastCpu = process.cpuUsage();
      lastAt = now;
      histogram!.reset();
      logEvent("info", "capacity", { ...sample });
    } catch (err) {
      logEvent("warn", "capacity_failed", { err: err as Error });
    }
  }, intervalMs);
  timer.unref?.();
}

export function stopCapacityGauge(): void {
  if (timer) clearInterval(timer);
  timer = null;
  histogram?.disable();
  histogram = null;
}
