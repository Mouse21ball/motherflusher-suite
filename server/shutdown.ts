// ─── Graceful shutdown (P1 fix 17) ───────────────────────────────────────────
// Before: SIGTERM → start flushes → process.exit(0) on the same tick, killing
// in-flight HTTP requests (purchase verification, account deletion) and the
// fire-and-forget Postgres writes the flushes start.
// Now, within a fixed budget (SHUTDOWN_BUDGET_MS, default 8 s):
//   1. stop accepting connections (HTTP + WebSocket upgrades) and refuse new
//      API requests with 503 + Retry-After,
//   2. stop background jobs (sweeper, guest reset, integrity jobs),
//   3. wait for in-flight HTTP requests to finish,
//   4. flush table persistence,
//   5. give the started DB writes a settle window, then exit 0.
// A hard deadline exits 1 if anything hangs. Open table sockets are not closed
// early: dropping them on exit is exactly today's behaviour, and the restore
// path (Phase 2 Fix 7) rebuilds seats on boot.

import type { Request, Response, NextFunction, RequestHandler } from "express";

export interface ShutdownDeps {
  closeServer: () => void;
  stopJobs: Array<() => void>;
  inflight: () => number;
  flush: () => void | Promise<void>;
  exit: (code: number) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  budgetMs?: number;
  settleMs?: number;
  log?: (msg: string) => void;
}

let shuttingDown = false;
let inflightRequests = 0;

export function isShuttingDown(): boolean { return shuttingDown; }
export function inflightRequestCount(): number { return inflightRequests; }

/** Counts in-flight requests and refuses new API work once shutdown starts. */
export function inflightTracker(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (shuttingDown && req.path.startsWith("/api/")) {
      res.setHeader("Retry-After", "5");
      res.setHeader("Connection", "close");
      res.status(503).json({ error: "Server restarting — retry shortly" });
      return;
    }
    inflightRequests++;
    let done = false;
    const finish = () => { if (!done) { done = true; inflightRequests--; } };
    res.once("finish", finish);
    res.once("close", finish);
    next();
  };
}

export async function runGracefulShutdown(signal: string, deps: ShutdownDeps): Promise<void> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => console.log(m));
  const budget = deps.budgetMs ?? 8_000;
  const settle = deps.settleMs ?? 1_000;
  const deadline = now() + budget;

  if (shuttingDown) return;
  shuttingDown = true;
  log(`[shutdown] ${signal} — draining (budget ${budget}ms)`);

  const hard = setTimeout(() => { log("[shutdown] budget exceeded — forcing exit"); deps.exit(1); }, budget + 500);
  (hard as any).unref?.();

  try { deps.closeServer(); } catch (err: any) { log(`[shutdown] closeServer failed: ${err?.message ?? err}`); }
  for (const stop of deps.stopJobs) {
    try { stop(); } catch (err: any) { log(`[shutdown] stop job failed: ${err?.message ?? err}`); }
  }

  while (deps.inflight() > 0 && now() < deadline - settle) await sleep(50);
  if (deps.inflight() > 0) log(`[shutdown] ${deps.inflight()} request(s) still in flight at drain deadline`);

  try { await deps.flush(); } catch (err: any) { log(`[shutdown] flush failed: ${err?.message ?? err}`); }
  await sleep(Math.max(0, Math.min(settle, deadline - now())));

  clearTimeout(hard);
  log("[shutdown] drained — exiting");
  deps.exit(0);
}

/** Test hook. */
export function __resetShutdownState(): void { shuttingDown = false; inflightRequests = 0; }
