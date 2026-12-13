// ─── Admin ops endpoints (P2 fix 27) ─────────────────────────────────────────
// Mounted at /api/admin/ops in index.ts. A standalone router rather than more
// lines in routes.ts: the first domain module of the fix-22 split.

import { Router } from "express";
import { requireAdmin } from "./middleware/auth";
import { buildEconomyReport } from "./economyReport";
import { logEvent } from "./observability";

export const adminOpsRouter = Router();

// GET /api/admin/ops/economy → last 24 h of mint/sink per source vs the 7-day baseline.
adminOpsRouter.get("/economy", requireAdmin, async (_req, res) => {
  try {
    res.json(await buildEconomyReport(new Date()));
  } catch (err) {
    logEvent("error", "economy_report_failed", { err: err as Error });
    res.status(500).json({ error: "Economy report failed" });
  }
});
