// ─── Structured logging + request IDs (P2 fix 27) ────────────────────────────
// One JSON object per line, so the deployment logs can be searched by field
// ("evt":"economy_alert", "status":500). New code logs through logEvent();
// the existing console.log lines keep working and move over as their files
// are split (fix 22). notifyOps() also raises a Sentry event, which is what
// reaches a person: set a Sentry alert rule on the "ops" tag.

import * as Sentry from "@sentry/node";
import { randomUUID } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";

export type LogLevel = "info" | "warn" | "error";

export function formatLogLine(level: LogLevel, evt: string, fields: Record<string, unknown> = {}, now = new Date()): string {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    safe[k] = v instanceof Error ? { message: v.message, name: v.name } : v;
  }
  // `severity` is the key Cloud Logging maps to its own level field.
  return JSON.stringify({ t: now.toISOString(), severity: level.toUpperCase(), evt, ...safe });
}

export function logEvent(level: LogLevel, evt: string, fields: Record<string, unknown> = {}): void {
  let line: string;
  try {
    line = formatLogLine(level, evt, fields);
  } catch {
    line = formatLogLine(level, evt, { unserializable: true });
  }
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

/** An error-level log line that must reach a person: also a Sentry event
 *  (when Sentry is initialized), tagged ops=<evt>. Never throws. */
export function notifyOps(evt: string, fields: Record<string, unknown> = {}): void {
  logEvent("error", evt, fields);
  try {
    if (!Sentry.getClient()) return;
    Sentry.withScope(scope => {
      scope.setTag("ops", evt);
      scope.setExtras(fields);
      Sentry.captureMessage(`${evt}: ${JSON.stringify(fields).slice(0, 300)}`, "error");
    });
  } catch {
    /* alerting must never break the job that raised it */
  }
}

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Collapse IDs so /api/crews/<uuid>/members and /api/crews/<other>/members
 *  are one series: bounded cardinality, and no player IDs in the path field. */
export function normalizeApiPath(path: string): string {
  return path
    .split("?")[0]
    .replace(UUID_RE, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:n")
    .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:token");
}

export const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS ?? 1500);

/** Gives every request an ID (echoed as X-Request-Id, reused from a sane
 *  incoming header) and logs one structured line for 5xx or slow /api calls.
 *  Successful fast requests are left to the existing response logger. */
export function requestContext(opts: { slowMs?: number } = {}): RequestHandler {
  const slowMs = opts.slowMs ?? SLOW_REQUEST_MS;
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers["x-request-id"];
    const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
    const id = candidate && REQUEST_ID_RE.test(candidate) ? candidate : randomUUID();
    (req as any).requestId = id;
    res.setHeader("X-Request-Id", id);

    if (!req.path.startsWith("/api")) return next();
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (res.statusCode < 500 && ms < slowMs) return;
      logEvent(res.statusCode >= 500 ? "error" : "warn", res.statusCode >= 500 ? "http_error" : "http_slow", {
        rid: id,
        method: req.method,
        path: normalizeApiPath(req.originalUrl ?? req.path),
        status: res.statusCode,
        ms: Math.round(ms),
      });
    });
    next();
  };
}
