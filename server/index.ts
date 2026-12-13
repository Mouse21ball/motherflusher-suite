import * as Sentry from "@sentry/node";

// Initialize Sentry server-side error tracking.
// Set SENTRY_DSN in Replit Secrets to enable (completely silent when absent).
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV ?? "development",
  });
  console.log("[sentry] initialized (server)");
}

import express, { type Request, Response, NextFunction } from "express";
import cors from "cors";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { initRooms } from "./rooms";
import { initEngine } from "./gameEngine";
import { initGenericEngine } from "./genericEngine";
import { flushAllPending, flushAllGenericPending } from "./tablePersistence";
import { flushAllLadyLuckPending } from "./ladyluckPersistence";
import { initLadyLuckEngine } from "./ladyluckEngine";
import { startSubscriptionSweeper, stopSubscriptionSweeper } from "./subscriptionSweeper";
import { runGracefulShutdown, inflightTracker, inflightRequestCount } from "./shutdown";
import { startIntegrityJobs, stopIntegrityJobs } from "./integrityJobs";
import { startCapacityGauge, stopCapacityGauge } from "./capacityGauge";
import { PRIVACY_HTML, TERMS_HTML, SUPPORT_HTML } from "./legal/pages";
import { generalApiRateLimit } from "./middleware/rateLimits";
import { seedCosmeticItems, seedMusicTracks } from "./storage";
import { db } from "./db";
import { playerProfiles } from "../shared/schema";
import { eq } from "drizzle-orm";
import { createApiResponseLogger } from "./responseLogger";
import { securityHeaders, isAllowedOrigin, cspReportHandler } from "./securityHeaders";
import { startPushNotificationJob } from "./pushNotifications";
import { requestContext } from "./observability";
import { sessionCookies } from "./sessionCookie";
import { adminOpsRouter } from "./adminOpsRouter";

const app = express();
const httpServer = createServer(app);

// P1 fix 17: graceful shutdown — stop accepting, stop jobs, drain in-flight
// requests, flush table persistence, let the started DB writes settle, exit.
function onShutdown(signal: string): void {
  void runGracefulShutdown(signal, {
    closeServer: () => {
      httpServer.close();
      (httpServer as any).closeIdleConnections?.();
    },
    stopJobs: [stopSubscriptionSweeper, stopIntegrityJobs, stopCapacityGauge],
    inflight: inflightRequestCount,
    flush: () => {
      flushAllPending();
      flushAllGenericPending();
      flushAllLadyLuckPending();
    },
    exit: code => process.exit(code),
    budgetMs: Number(process.env.SHUTDOWN_BUDGET_MS) || 8_000,
  });
}
process.once('SIGTERM', () => onShutdown('SIGTERM'));
process.once('SIGINT',  () => onShutdown('SIGINT'));

// Trust the first hop proxy (Replit's load balancer) so req.ip resolves to the
// real client IP, not the proxy's IP.  Without this every request looks like it
// comes from the same address and rate limiting becomes useless.
app.set('trust proxy', 1);

// P2 fix 27: request ID on every response; structured line for 5xx/slow /api.
app.use(requestContext());

// P2 fix 24: HttpOnly session cookie for the web app (header path unchanged for
// native). Off until SESSION_COOKIES=true.
app.use(sessionCookies({ enabled: process.env.SESSION_COOKIES === 'true' }));

// P1 fix 12: security headers first, so every response (API, SPA, legal pages)
// carries them. CSP is report-only until CSP_ENFORCE=true.
app.use(securityHeaders({
  production: process.env.NODE_ENV === 'production',
  enforceCsp: process.env.CSP_ENFORCE === 'true',
}));

// CORS — must be registered before any routes or body parsers so that
// preflight OPTIONS requests are handled before they hit auth middleware.
// P1 fix 12: Replit preview subdomains and localhost are development-only;
// production allows only the store WebViews and our own domains.
app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin, process.env.NODE_ENV)) return callback(null, true);
    callback(new Error(`CORS: origin not allowed — ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Session-Token'],
}));

// P1 fix 12: CSP violation reports (browsers send application/csp-report or
// application/reports+json, which the JSON parser below does not accept).
app.post('/api/csp-report',
  express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
  cspReportHandler);

app.use(inflightTracker());   // P1 fix 17: before the body parsers so every request is counted

app.use(express.json());

app.use(express.urlencoded({ extended: false }));
app.use(express.text({ type: "text/plain" }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use(createApiResponseLogger(log));

(async () => {
  await seedCosmeticItems();
  await seedMusicTracks();
  console.log('[seed] Cosmetic items checked/seeded.');

  // P1 fix 20: ladyluck_race_results is modelled in shared/schema.ts and exists
  // in production; the boot-time create-table is gone (no DDL at boot).

  // P0 fix 5: the boot-time one-time cleanup that flipped rejected purchases
  // back to failed_retryable on every deploy is removed. Verification now
  // classifies failures correctly at write time (googleVerifyFailureStatus).

  // Grant admin status to the account identified by the ADMIN_EMAIL env var.
  // Safe to run on every startup — UPDATE is a no-op if isAdmin is already true.
  // If ADMIN_EMAIL is not set, this block is skipped entirely.
  const adminEmail = process.env.ADMIN_EMAIL;
  if (adminEmail) {
    try {
      const adminResult = await db
        .update(playerProfiles)
        .set({ isAdmin: true })
        .where(eq(playerProfiles.email, adminEmail))
        .returning({ id: playerProfiles.id });
      if (adminResult.length > 0) {
        console.log(`[admin] granted isAdmin=true to ${adminEmail}`);
      }
    } catch (adminErr: any) {
      console.error(`[admin] Failed to grant admin to ${adminEmail}:`, adminErr.message);
    }
  } else {
    console.log('[admin] ADMIN_EMAIL not set — skipping admin grant');
  }

  await initEngine();              // restore persisted Badugi tables before WS server opens
  await initGenericEngine();       // restore persisted Flushed Up and Box Chevy tables
  await initLadyLuckEngine(); // restore persisted Lady Luck tables + refund crash wagers
  initRooms(httpServer);
  // Dot P0 WS2 (D-04): no guest-reset job — guest progress is persistent.
  startSubscriptionSweeper(); // P0 fix 3: hourly re-check of lapsed subscriptions with the stores
  startIntegrityJobs();       // P1 fixes 13, 18, 19: nightly drift check + retention
  startCapacityGauge();       // wave 3: one capacity line per minute (fix 26 decision input)

  // General API safety-net limiter — scoped to /api/ only so Vite's static
  // asset requests are never counted.  Applied AFTER the logging middleware so
  // that requests are logged before being rejected, and BEFORE route definitions
  // so every uncategorized API endpoint inherits this floor.  Simulation
  // endpoints (/api/billing/test/*) are skipped — they're X-Test-Secret gated.
  app.use('/api', generalApiRateLimit);

  app.use('/api/admin/ops', adminOpsRouter);   // P2 fix 27 (admin only)
  await registerRoutes(httpServer, app);
  startPushNotificationJob();

  // Sentry Express error handler — must come before the custom error handler so
  // Sentry can capture the error object before it is converted to JSON.
  if (process.env.SENTRY_DSN) {
    Sentry.setupExpressErrorHandler(app);
  }

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error", {
      method: req.method,
      path: req.path,
      name: err?.name,
      status,
      code: err?.code,
    });

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // ── Google Search Console ownership verification ─────────────────────────
  // Must be registered BEFORE serveStatic / Vite catch-all so the SPA fallback
  // doesn't intercept this URL and serve the React app instead.
  app.get('/google617a2c28516b9bb1.html', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain');
    res.send('google-site-verification: google617a2c28516b9bb1.html');
  });

  // ── Legal + support pages (P0 fix 8) ──────────────────────────────────────
  // Same URLs as before (store listings and native 1.10 link here). Copy lives
  // in server/legal/pages.ts. Registered before serveStatic / Vite catch-all.
  const sendLegalPage = (html: string) => (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  };
  app.get('/privacy', sendLegalPage(PRIVACY_HTML));
  app.get('/terms', sendLegalPage(TERMS_HTML));
  app.get('/support', sendLegalPage(SUPPORT_HTML));

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  console.log(`[startup] RESEND API key configured: ${!!(process.env.RESEND_API_KEY || process.env.Resend_key_secret)}`);
  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`serving on port ${port}`);
    },
  );
})();
