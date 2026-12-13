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
import { startGuestResetJob } from "./guestReset";
import { startSubscriptionSweeper } from "./subscriptionSweeper";
import { PRIVACY_HTML, TERMS_HTML, SUPPORT_HTML } from "./legal/pages";
import { generalApiRateLimit } from "./middleware/rateLimits";
import { seedCosmeticItems, seedMusicTracks } from "./storage";
import { db } from "./db";
import { playerProfiles } from "../shared/schema";
import { eq, sql } from "drizzle-orm";
import { createApiResponseLogger } from "./responseLogger";
import { startPushNotificationJob } from "./pushNotifications";

// Flush all debounced persistence writes before the process exits
// so mid-hand state is not lost on graceful restart (SIGTERM from nodemon/pm2).
function onShutdown(signal: string): void {
  console.log(`[server] ${signal} received — flushing persistence...`);
  flushAllPending();
  flushAllGenericPending();
  flushAllLadyLuckPending();
  process.exit(0);
}
process.once('SIGTERM', () => onShutdown('SIGTERM'));
process.once('SIGINT',  () => onShutdown('SIGINT'));

const app = express();
const httpServer = createServer(app);

// Trust the first hop proxy (Replit's load balancer) so req.ip resolves to the
// real client IP, not the proxy's IP.  Without this every request looks like it
// comes from the same address and rate limiting becomes useless.
app.set('trust proxy', 1);

// CORS — must be registered before any routes or body parsers so that
// preflight OPTIONS requests are handled before they hit auth middleware.
const ALLOWED_ORIGINS = new Set([
  'https://localhost',              // Capacitor Android WebView
  'capacitor://localhost',          // Capacitor iOS WebView
  'https://chaing-gang-poker.replit.app', // production web (Replit domain)
  'https://chainggangpoker.com',    // production web (custom domain, non-www)
  'https://www.chainggangpoker.com',// production web (www variant — some browsers add this)
  'http://localhost:5173',          // Vite dev server
  'http://localhost:5000',          // local server testing
]);
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (server-to-server, curl, Pub/Sub webhooks)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.has(origin)) return callback(null, true);
    // Replit's internal preview screenshot browser uses this loopback origin.
    // Keep it development-only; production origins remain explicitly allowlisted.
    if (process.env.NODE_ENV === 'development' && origin === 'http://127.0.0.1:5000') {
      return callback(null, true);
    }
    // Allow all Replit preview/dev subdomains (dynamic URLs in the editor)
    if (origin.endsWith('.replit.dev') || origin.endsWith('.repl.co')) return callback(null, true);
    callback(new Error(`CORS: origin not allowed — ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Session-Token'],
}));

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

  // Ensure ladyluck_race_results table exists (direct SQL to avoid interactive db:push)
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS ladyluck_race_results (
        id            SERIAL PRIMARY KEY,
        table_id      TEXT        NOT NULL,
        room_type     TEXT        NOT NULL,
        winning_suit  TEXT        NOT NULL,
        flipped_cards JSONB       NOT NULL,
        seat_results  JSONB       NOT NULL,
        played_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS ll_race_results_played_idx ON ladyluck_race_results (played_at)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS ll_race_results_room_idx   ON ladyluck_race_results (room_type)`);
    console.log('[startup] ladyluck_race_results table ensured.');
  } catch (tableErr: any) {
    console.error('[startup] Failed to ensure ladyluck_race_results table:', tableErr.message);
  }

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
  startGuestResetJob();      // hourly guest-account 24h reset
  startSubscriptionSweeper(); // P0 fix 3: hourly re-check of lapsed subscriptions with the stores

  // General API safety-net limiter — scoped to /api/ only so Vite's static
  // asset requests are never counted.  Applied AFTER the logging middleware so
  // that requests are logged before being rejected, and BEFORE route definitions
  // so every uncategorized API endpoint inherits this floor.  Simulation
  // endpoints (/api/billing/test/*) are skipped — they're X-Test-Secret gated.
  app.use('/api', generalApiRateLimit);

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
