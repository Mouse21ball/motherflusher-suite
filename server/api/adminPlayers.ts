// ─── Admin player-management routes (P2 fix 22, first slice) ─────────────────
// Moved verbatim from server/routes.ts; registered from the same position in
// registerRoutes() so Express sees the routes in the same order. Every route is
// behind requireAdmin (which also refuses banned or deleted admins, P1 fix 11).
// tests/p2Fix22RouteSplit.test.ts pins the route list against the pre-split one.

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAdmin } from "../middleware/auth";
import { closePlayerSockets } from "../wsSessionRegistry";

export function registerAdminPlayerRoutes(app: Express): void {
  // ─────────────────────────────────────────────────────────────────────────────
  // ADMIN ROUTES — all under /api/admin/, all behind requireAdmin middleware
  // ─────────────────────────────────────────────────────────────────────────────

  const adminReasonSchema = z.object({ reason: z.string().min(10, "Reason must be at least 10 characters") });
  const adminAmountSchema  = adminReasonSchema.extend({ amount: z.number().int().min(1) });

  // GET /api/admin/members?limit=50&offset=0  — paginated member list, newest first
  app.get("/api/admin/members", requireAdmin, async (req, res) => {
    try {
      const limit  = Math.min(parseInt((req.query.limit  as string) ?? "50", 10) || 50, 200);
      const offset = parseInt((req.query.offset as string) ?? "0",  10) || 0;
      const members = await storage.listMembers(limit, offset);
      res.json({ members, limit, offset });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/admin/players/search?q=  — search players by name / email / UUID
  app.get("/api/admin/players/search", requireAdmin, async (req, res) => {
    try {
      const q = (req.query.q as string ?? "").trim();
      if (!q) { res.status(400).json({ error: "q is required" }); return; }
      const results = await storage.searchPlayers(q);
      res.json({ players: results });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/admin/players/:id  — full player details
  app.get("/api/admin/players/:id", requireAdmin, async (req, res) => {
    try {
      const details = await storage.getPlayerFullDetails(req.params.id as string);
      if (!details) { res.status(404).json({ error: "Player not found" }); return; }
      res.json(details);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/admin/players/:id/chip-history
  app.get("/api/admin/players/:id/chip-history", requireAdmin, async (req, res) => {
    try {
      const limit  = Math.min(parseInt(req.query.limit  as string ?? "50", 10) || 50, 200);
      const offset = parseInt(req.query.offset as string ?? "0",  10) || 0;
      const rows = await storage.getPlayerChipHistory(req.params.id as string, limit, offset);
      res.json({ rows, limit, offset });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/admin/players/:id/stripes-history
  app.get("/api/admin/players/:id/stripes-history", requireAdmin, async (req, res) => {
    try {
      const limit  = Math.min(parseInt(req.query.limit  as string ?? "50", 10) || 50, 200);
      const offset = parseInt(req.query.offset as string ?? "0",  10) || 0;
      const rows = await storage.getPlayerStripesHistory(req.params.id as string, limit, offset);
      res.json({ rows, limit, offset });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/admin/players/:id/admin-actions
  app.get("/api/admin/players/:id/admin-actions", requireAdmin, async (req, res) => {
    try {
      const limit  = Math.min(parseInt(req.query.limit  as string ?? "50", 10) || 50, 200);
      const offset = parseInt(req.query.offset as string ?? "0",  10) || 0;
      const rows = await storage.getPlayerAdminActionHistory(req.params.id as string, limit, offset);
      res.json({ rows, limit, offset });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/grant-chips
  app.post("/api/admin/players/:id/grant-chips", requireAdmin, async (req, res) => {
    try {
      const { amount, reason } = adminAmountSchema.parse(req.body);
      await storage.adminGrantChips(req.sessionPlayerId!, req.params.id as string, amount, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/debit-chips
  app.post("/api/admin/players/:id/debit-chips", requireAdmin, async (req, res) => {
    try {
      const { amount, reason } = adminAmountSchema.parse(req.body);
      await storage.adminDebitChips(req.sessionPlayerId!, req.params.id as string, amount, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/grant-stripes
  app.post("/api/admin/players/:id/grant-stripes", requireAdmin, async (req, res) => {
    try {
      const { amount, reason } = adminAmountSchema.parse(req.body);
      await storage.adminGrantStripes(req.sessionPlayerId!, req.params.id as string, amount, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/debit-stripes
  app.post("/api/admin/players/:id/debit-stripes", requireAdmin, async (req, res) => {
    try {
      const { amount, reason } = adminAmountSchema.parse(req.body);
      await storage.adminDebitStripes(req.sessionPlayerId!, req.params.id as string, amount, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/grant-cosmetic
  app.post("/api/admin/players/:id/grant-cosmetic", requireAdmin, async (req, res) => {
    try {
      const { cosmeticId, reason } = adminReasonSchema
        .extend({ cosmeticId: z.string().min(1) })
        .parse(req.body);
      await storage.adminGrantCosmetic(req.sessionPlayerId!, req.params.id as string, cosmeticId, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/revoke-cosmetic
  app.post("/api/admin/players/:id/revoke-cosmetic", requireAdmin, async (req, res) => {
    try {
      const { cosmeticId, reason } = adminReasonSchema
        .extend({ cosmeticId: z.string().min(1) })
        .parse(req.body);
      await storage.adminRevokeCosmetic(req.sessionPlayerId!, req.params.id as string, cosmeticId, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/grant-subscription
  app.post("/api/admin/players/:id/grant-subscription", requireAdmin, async (req, res) => {
    try {
      const { tier, durationDays, reason } = adminReasonSchema
        .extend({
          tier:         z.enum(["gold_pro", "diamond_elite"]),
          durationDays: z.number().int().min(1).max(3650),
        })
        .parse(req.body);
      await storage.adminGrantSubscription(req.sessionPlayerId!, req.params.id as string, tier, durationDays, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/revoke-subscription
  app.post("/api/admin/players/:id/revoke-subscription", requireAdmin, async (req, res) => {
    try {
      const { reason } = adminReasonSchema.parse(req.body);
      await storage.adminRevokeSubscription(req.sessionPlayerId!, req.params.id as string, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/ban
  app.post("/api/admin/players/:id/ban", requireAdmin, async (req, res) => {
    try {
      const { durationDays, reason } = adminReasonSchema
        .extend({ durationDays: z.number().int().min(1).nullable() })
        .parse(req.body);
      await storage.adminBanPlayer(req.sessionPlayerId!, req.params.id as string, durationDays, reason);
      closePlayerSockets(req.params.id as string, { reason: 'banned' });   // P1 fix 11
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/unban
  app.post("/api/admin/players/:id/unban", requireAdmin, async (req, res) => {
    try {
      const { reason } = adminReasonSchema.parse(req.body);
      await storage.adminUnbanPlayer(req.sessionPlayerId!, req.params.id as string, reason);
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/admin/players/:id/reset-password
  app.post("/api/admin/players/:id/reset-password", requireAdmin, async (req, res) => {
    try {
      const { reason } = adminReasonSchema.parse(req.body);
      const { resetToken } = await storage.adminTriggerPasswordReset(req.sessionPlayerId!, req.params.id as string, reason);
      // Return the token to the authorized admin for manual delivery; never log it.
      res.json({ ok: true, resetToken });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // DELETE /api/admin/players/:id  — soft delete
  app.delete("/api/admin/players/:id", requireAdmin, async (req, res) => {
    try {
      const { reason } = adminReasonSchema.parse(req.body);
      await storage.adminDeleteAccount(req.sessionPlayerId!, req.params.id as string, reason);
      closePlayerSockets(req.params.id as string, { reason: 'deleted' });   // P1 fix 11
      res.json({ ok: true });
    } catch (err: any) {
      if (err.name === 'ZodError') { res.status(400).json({ error: err.errors[0]?.message ?? "Invalid request" }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/admin/integrity/drift — on-demand ledger drift report (P1 fix 18).
  app.get("/api/admin/integrity/drift", requireAdmin, async (req, res) => {
    try {
      const hours = Math.min(Math.max(Number(req.query.hours) || 48, 1), 24 * 365);
      res.json(await storage.findLedgerDrift(hours, 50));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
}
