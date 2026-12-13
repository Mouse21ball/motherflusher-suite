// ─── Security headers + CSP (P1 fix 12) ──────────────────────────────────────
// No new dependency (helmet) — the bundle allowlist in script/build.ts stays as is.
//
// Enforced now (safe for the SPA, the legal pages and the API):
//   HSTS (production, HTTPS only), nosniff, frame denial, referrer policy,
//   permissions policy, COOP.
// Content-Security-Policy ships REPORT-ONLY first: violations are logged via
// POST /api/csp-report without blocking anything. Once a week of reports is
// clean, flip CSP_ENFORCE=true to send the same policy as enforcing.
//
// Native 1.10 is unaffected: Capacitor serves the app from bundled assets, so
// these headers only reach browsers that load https://chainggangpoker.com.

import type { Request, Response, NextFunction, RequestHandler } from "express";

export function buildCsp(host: string | undefined): string {
  const wsHost = host ? ` wss://${host}` : "";
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    `connect-src 'self'${wsHost} https://*.ingest.sentry.io https://*.ingest.us.sentry.io`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "report-uri /api/csp-report",
  ].join("; ");
}

export function securityHeaders(opts: { production: boolean; enforceCsp: boolean }): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    if (opts.production) {
      // The Replit editor preview embeds the dev server in an iframe, so frame
      // denial and COOP apply to production only.
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=15552000");
      const header = opts.enforceCsp ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
      res.setHeader(header, buildCsp(req.get("host")));
    }
    next();
  };
}

// ─── CORS origin policy (P1 fix 12) ──────────────────────────────────────────

export const PRODUCTION_ORIGINS: ReadonlySet<string> = new Set([
  "https://localhost",                       // Capacitor Android WebView
  "capacitor://localhost",                   // Capacitor iOS WebView
  "https://chaing-gang-poker.replit.app",    // production web (Replit domain)
  "https://chainggangpoker.com",
  "https://www.chainggangpoker.com",
]);

const DEVELOPMENT_ORIGINS: ReadonlySet<string> = new Set([
  "http://localhost:5173",
  "http://localhost:5000",
  "http://127.0.0.1:5000",
]);

/** Replit editor/preview subdomains may call the API with credentials only in
 *  development; in production they are just other websites. */
export function isAllowedOrigin(origin: string | undefined, nodeEnv: string | undefined): boolean {
  if (!origin) return true;                  // server-to-server, curl, Pub/Sub, Apple
  if (PRODUCTION_ORIGINS.has(origin)) return true;
  if (nodeEnv === "development") {
    if (DEVELOPMENT_ORIGINS.has(origin)) return true;
    if (origin.endsWith(".replit.dev") || origin.endsWith(".repl.co")) return true;
  }
  return false;
}

// ─── CSP report sink ─────────────────────────────────────────────────────────

let windowStart = 0;
let windowCount = 0;
const MAX_LOGGED_PER_HOUR = 100;

export function cspReportHandler(req: Request, res: Response): void {
  const now = Date.now();
  if (now - windowStart > 60 * 60 * 1000) { windowStart = now; windowCount = 0; }
  if (windowCount < MAX_LOGGED_PER_HOUR) {
    windowCount++;
    const body: any = req.body;
    const r = body?.["csp-report"] ?? (Array.isArray(body) ? body[0]?.body : body?.body) ?? body;
    console.warn(
      `[CSP] violation directive=${r?.["violated-directive"] ?? r?.effectiveDirective ?? "?"} ` +
      `blocked=${String(r?.["blocked-uri"] ?? r?.blockedURL ?? "?").slice(0, 200)} ` +
      `page=${String(r?.["document-uri"] ?? r?.documentURL ?? "?").slice(0, 200)}`,
    );
  }
  res.status(204).end();
}
