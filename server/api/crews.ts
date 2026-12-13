// ─── Crew routes (P2 fix 22, slice 2) ────────────────────────────────────────
// Moved verbatim from server/routes.ts; registered from the same position in
// registerRoutes() so Express sees the routes in the same order.
// tests/p2Fix22RouteSplit.test.ts pins the route list against the pre-split one.

import type { Express } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { requireAuth, requireSelf } from "../middleware/auth";
import { generateUniqueInviteCode, checkChatRateLimit, validateCrewName } from "../crews";
import { filterChatMessage } from "../chatFilter";

// Helper: check if caller is a member of the crew, return member role.
// Exported: routes.ts club-table close still authorizes via crew role.
export async function requireCrewMember(
  crewId: string, playerId: string,
): Promise<{ role: string } | null> {
  const crew = await storage.getCrewById(crewId);
  if (!crew || crew.disbandedAt) return null;
  const m = crew.members.find(x => x.playerId === playerId);
  return m ? { role: m.role } : null;
}

export function registerCrewRoutes(app: Express): void {
  // ── Crews ──────────────────────────────────────────────────────────────────

  // GET /api/crews/preview/:code  — unauthenticated, returns name+memberCount
  app.get("/api/crews/preview/:code", async (req, res) => {
    try {
      const code = ((req.params.code ?? "") as string).toUpperCase().slice(0, 6);
      const crew = await storage.getCrewByInviteCode(code);
      if (!crew) { res.status(404).json({ error: "Invalid invite code." }); return; }
      res.json({ id: crew.id, name: crew.name, memberCount: crew.memberCount });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/create
  app.post("/api/crews/create", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const { name, description } = z.object({
        name:        z.string().min(3).max(30),
        description: z.string().max(200).optional(),
      }).parse(req.body);

      const nameErr = validateCrewName(name);
      if (nameErr) { res.status(422).json({ error: nameErr }); return; }

      // Check player not already in a crew
      const existing = await storage.getPlayerCurrentCrew(playerId);
      if (existing) { res.status(409).json({ error: "You are already in a Crew. Leave first." }); return; }

      // Basic crew membership is free (Dot P1: crews are the retention
      // engine; the old 100◆ create / 50◆ join toll strangled entry).
      // Check name uniqueness (case-insensitive)
      // The DB unique index on LOWER(name) enforces this — we catch the error.
      const inviteCode = await generateUniqueInviteCode();

      let crew;
      try {
        crew = await storage.createCrewTx({ playerId, name: name.trim(), description, inviteCode });
      } catch (txErr: any) {
        if (txErr.message?.includes("unique") || txErr.code === "23505") {
          res.status(409).json({ error: "A Crew with that name already exists." }); return;
        }
        throw txErr;
      }

      await storage.logCrewEvent({ crewId: crew.id, playerId, eventType: "created" });
      // Collectibles: crew trophies (best-effort).
      await storage.evaluateCollectibles(playerId).catch(() => {});
      console.log(`[crews] ${playerId} created Crew "${crew.name}" (${crew.id})`);

      res.json({ crew_id: crew.id, invite_code: crew.inviteCode, name: crew.name, member_count: 1 });
    } catch (err: any) {
      if (err.name === "ZodError") { res.status(422).json({ error: "Invalid request." }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/join
  app.post("/api/crews/join", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const { invite_code } = z.object({ invite_code: z.string().length(6) }).parse(req.body);

      const existing = await storage.getPlayerCurrentCrew(playerId);
      if (existing) { res.status(409).json({ error: "You are already in a Crew. Leave first." }); return; }

      const crew = await storage.getCrewByInviteCode(invite_code.toUpperCase());
      if (!crew) { res.status(404).json({ error: "Invalid invite code." }); return; }
      if (crew.disbandedAt) { res.status(404).json({ error: "This Crew has been disbanded." }); return; }
      if (crew.memberCount >= 25) { res.status(409).json({ error: "This Crew is full (25/25)." }); return; }

      await storage.joinCrewTx({ playerId, crewId: crew.id });

      await storage.logCrewEvent({ crewId: crew.id, playerId, eventType: "joined" });
      // Collectibles: crew trophies (best-effort).
      await storage.evaluateCollectibles(playerId).catch(() => {});
      console.log(`[crews] ${playerId} joined Crew "${crew.name}" (${crew.id})`);

      res.json({ crew_id: crew.id, name: crew.name, member_count: crew.memberCount + 1, role: "member" });
    } catch (err: any) {
      if (err.name === "ZodError") { res.status(422).json({ error: "Invalid request." }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/crews/:crew_id
  app.get("/api/crews/:crew_id", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.crew_id as string;
      const crew     = await storage.getCrewById(crewId, playerId);
      if (!crew) { res.status(404).json({ error: "Crew not found." }); return; }
      const isMember = crew.members.some(m => m.playerId === playerId);
      if (!isMember) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }
      res.json({ crew });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/players/:id/crew
  app.get("/api/players/:id/crew", requireAuth, requireSelf, async (req, res) => {
    try {
      const playerId = req.params.id as string;
      const crew     = await storage.getPlayerCurrentCrew(playerId);
      res.json({ crew: crew ?? null });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:crew_id/leave
  app.post("/api/crews/:crew_id/leave", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.crew_id as string;

      const mem = await requireCrewMember(crewId, playerId);
      if (!mem) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }

      const { newCaptainId, disbanded } = await storage.leaveCrewTx({ playerId, crewId });

      if (disbanded) {
        await storage.logCrewEvent({ crewId, playerId, eventType: "disbanded" });
        console.log(`[crews] ${playerId} left + disbanded Crew ${crewId}`);
      } else {
        await storage.logCrewEvent({ crewId, playerId, eventType: "left" });
        if (newCaptainId) {
          await storage.logCrewEvent({ crewId, playerId, eventType: "captain_transferred", eventData: { new_captain_id: newCaptainId } });
        }
        console.log(`[crews] ${playerId} left Crew ${crewId}${newCaptainId ? `, new captain=${newCaptainId}` : ""}`);
      }

      res.json({ success: true, new_captain_id: newCaptainId ?? null, disbanded });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:crew_id/kick
  app.post("/api/crews/:crew_id/kick", requireAuth, async (req, res) => {
    try {
      const captainId  = req.sessionPlayerId!;
      const crewId     = req.params.crew_id as string;
      const { player_id: targetId } = z.object({ player_id: z.string() }).parse(req.body);

      const mem = await requireCrewMember(crewId, captainId);
      if (!mem) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }
      if (!["captain","owner"].includes(mem.role)) { res.status(403).json({ error: "Only the Captain can kick members." }); return; }
      if (targetId === captainId) { res.status(422).json({ error: "Cannot kick yourself. Use leave instead." }); return; }

      const targetMem = await requireCrewMember(crewId, targetId);
      if (!targetMem) { res.status(404).json({ error: "Player is not in this Crew." }); return; }

      await storage.kickMemberTx({ crewId, targetPlayerId: targetId });
      await storage.logCrewEvent({ crewId, playerId: captainId, eventType: "kicked", eventData: { kicked_player_id: targetId } });
      console.log(`[crews] captain=${captainId} kicked ${targetId} from Crew ${crewId}`);

      res.json({ success: true });
    } catch (err: any) {
      if (err.name === "ZodError") { res.status(422).json({ error: "Invalid request." }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:crew_id/rename
  app.post("/api/crews/:crew_id/rename", requireAuth, async (req, res) => {
    try {
      const captainId = req.sessionPlayerId!;
      const crewId    = req.params.crew_id as string;
      const { name, description } = z.object({
        name:        z.string().min(3).max(30).optional(),
        description: z.string().max(200).nullable().optional(),
      }).parse(req.body);

      const mem = await requireCrewMember(crewId, captainId);
      if (!mem) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }
      if (!["captain","owner"].includes(mem.role)) { res.status(403).json({ error: "Only the Captain can rename the Crew." }); return; }

      if (name) {
        const nameErr = validateCrewName(name);
        if (nameErr) { res.status(422).json({ error: nameErr }); return; }
      }

      try {
        await storage.renameCrewTx({ crewId, name: name?.trim(), description });
      } catch (txErr: any) {
        if (txErr.message?.includes("unique") || txErr.code === "23505") {
          res.status(409).json({ error: "A Crew with that name already exists." }); return;
        }
        throw txErr;
      }

      await storage.logCrewEvent({ crewId, playerId: captainId, eventType: "renamed", eventData: { name, description } });
      console.log(`[crews] captain=${captainId} renamed Crew ${crewId} → "${name}"`);

      res.json({ success: true, name, description });
    } catch (err: any) {
      if (err.name === "ZodError") { res.status(422).json({ error: "Invalid request." }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:crew_id/regenerate-invite
  app.post("/api/crews/:crew_id/regenerate-invite", requireAuth, async (req, res) => {
    try {
      const captainId = req.sessionPlayerId!;
      const crewId    = req.params.crew_id as string;

      const mem = await requireCrewMember(crewId, captainId);
      if (!mem) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }
      if (!["captain","owner"].includes(mem.role)) { res.status(403).json({ error: "Only the Captain can regenerate the invite code." }); return; }

      const inviteCode = await generateUniqueInviteCode();
      await storage.regenerateCrewInviteTx({ crewId, inviteCode });
      await storage.logCrewEvent({ crewId, playerId: captainId, eventType: "invite_regenerated", eventData: { new_code: inviteCode } });
      console.log(`[crews] captain=${captainId} regenerated invite for Crew ${crewId}: ${inviteCode}`);

      res.json({ invite_code: inviteCode });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/crews/:crew_id/chat?before=ISO&limit=50
  app.get("/api/crews/:crew_id/chat", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.crew_id as string;

      const mem = await requireCrewMember(crewId, playerId);
      if (!mem) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }

      const beforeRaw = req.query.before as string | undefined;
      const limit     = Math.min(parseInt((req.query.limit as string) ?? "50", 10) || 50, 100);
      const before    = beforeRaw ? new Date(beforeRaw) : undefined;

      const messages = await storage.getChatMessages(crewId, before, limit);

      // Filter out messages from players the requester has blocked.
      const blockedList = await storage.getBlockedPlayers(playerId);
      const blockedSet  = new Set(blockedList.map(b => b.id));
      const filtered    = blockedSet.size === 0
        ? messages
        : messages.filter(m => !blockedSet.has(m.playerId));

      res.json({ messages: filtered });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:crew_id/chat
  app.post("/api/crews/:crew_id/chat", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.crew_id as string;

      const mem = await requireCrewMember(crewId, playerId);
      if (!mem) { res.status(403).json({ error: "You are not a member of this Crew." }); return; }

      const { message } = z.object({ message: z.string().min(1).max(500) }).parse(req.body);

      if (!checkChatRateLimit(playerId)) {
        res.status(429).json({ error: "Too many messages — slow down." }); return;
      }

      const { filtered: filteredMessage, hadProfanity } = filterChatMessage(message);
      if (hadProfanity) console.log(`[CHAT_FILTER] player=${playerId} crew=${crewId} hadProfanity=true`);

      const { id, createdAt } = await storage.sendChatMessage(crewId, playerId, filteredMessage);
      res.json({ id, created_at: createdAt });
    } catch (err: any) {
      if (err.name === "ZodError") { res.status(422).json({ error: "Invalid request." }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // ── Club system (PokerBros-style) ────────────────────────────────────────

  // GET /api/clubs/public — unauthenticated. Never includes inviteCode:
  // the directory join below is by crew id, so the code stays member-only.
  app.get("/api/clubs/public", async (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 40) : "";
      const clubs = await storage.getPublicClubs(q || undefined);
      res.json({ clubs });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/clubs/:id/join — join a PUBLIC crew from the directory.
  // Same terms as code join (free, one crew at a time, 25-member cap);
  // private crews still require their invite code via /api/crews/join.
  app.post("/api/clubs/:id/join", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.id as string;

      const existing = await storage.getPlayerCurrentCrew(playerId);
      if (existing) { res.status(409).json({ error: "You are already in a Crew. Leave first." }); return; }

      const crew = await storage.getCrewById(crewId, playerId);
      if (!crew || crew.disbandedAt || !crew.isPublic) { res.status(404).json({ error: "This Crew is not open to join." }); return; }
      if (crew.memberCount >= 25) { res.status(409).json({ error: "This Crew is full (25/25)." }); return; }

      await storage.joinCrewTx({ playerId, crewId: crew.id });

      await storage.logCrewEvent({ crewId: crew.id, playerId, eventType: "joined" });
      // Collectibles: crew trophies (best-effort).
      await storage.evaluateCollectibles(playerId).catch(() => {});
      console.log(`[crews] ${playerId} joined public Crew "${crew.name}" (${crew.id})`);

      res.json({ crew_id: crew.id, name: crew.name, member_count: crew.memberCount + 1, role: "member" });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:id/fund-bank — owner/agent only
  app.post("/api/crews/:id/fund-bank", requireAuth, async (req, res) => {
    try {
      const ownerId = req.sessionPlayerId!;
      const crewId  = req.params.id as string;
      const { amount } = z.object({ amount: z.number().int().positive() }).parse(req.body);
      const result = await storage.fundClubBank(crewId, ownerId, amount);
      res.json(result);
    } catch (err: any) {
      if (err?.code === 'unauthorized')        { res.status(403).json({ error: err.message }); return; }
      if (err?.code === 'insufficient_chips')  { res.status(402).json({ error: err.message }); return; }
      if (err?.code === 'crew_not_found')      { res.status(404).json({ error: err.message }); return; }
      if (err?.name === 'ZodError')            { res.status(422).json({ error: 'Invalid request.' }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:id/distribute — owner/agent only
  app.post("/api/crews/:id/distribute", requireAuth, async (req, res) => {
    try {
      const agentId = req.sessionPlayerId!;
      const crewId  = req.params.id as string;
      const { targetPlayerId, amount } = z.object({
        targetPlayerId: z.string().min(1),
        amount:         z.number().int().positive(),
      }).parse(req.body);
      const result = await storage.distributeChips(crewId, agentId, targetPlayerId, amount);
      res.json(result);
    } catch (err: any) {
      if (err?.code === 'unauthorized')       { res.status(403).json({ error: err.message }); return; }
      if (err?.code === 'not_member')         { res.status(404).json({ error: err.message }); return; }
      if (err?.code === 'insufficient_bank')  { res.status(402).json({ error: err.message }); return; }
      if (err?.name === 'ZodError')           { res.status(422).json({ error: 'Invalid request.' }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:id/request-chips — member only
  app.post("/api/crews/:id/request-chips", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.id as string;
      const { amount } = z.object({ amount: z.number().int().positive() }).parse(req.body);
      const result = await storage.requestChips(crewId, playerId, amount);
      res.json(result);
    } catch (err: any) {
      if (err?.code === 'not_member') { res.status(403).json({ error: err.message }); return; }
      if (err?.name === 'ZodError')   { res.status(422).json({ error: 'Invalid request.' }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:id/requests/:requestId/resolve — owner/agent only
  app.post("/api/crews/:id/requests/:requestId/resolve", requireAuth, async (req, res) => {
    try {
      const agentId   = req.sessionPlayerId!;
      const requestId = parseInt(req.params.requestId as string, 10);
      const { approve } = z.object({ approve: z.boolean() }).parse(req.body);
      if (isNaN(requestId)) { res.status(400).json({ error: 'Invalid requestId.' }); return; }
      const result = await storage.resolveChipRequest(requestId, agentId, approve);
      res.json(result);
    } catch (err: any) {
      if (err?.code === 'unauthorized')       { res.status(403).json({ error: err.message }); return; }
      if (err?.code === 'not_found')          { res.status(404).json({ error: err.message }); return; }
      if (err?.code === 'already_resolved')   { res.status(409).json({ error: err.message }); return; }
      if (err?.code === 'insufficient_bank')  { res.status(402).json({ error: err.message }); return; }
      if (err?.name === 'ZodError')           { res.status(422).json({ error: 'Invalid request.' }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:id/appoint-agent — owner only
  app.post("/api/crews/:id/appoint-agent", requireAuth, async (req, res) => {
    try {
      const ownerId = req.sessionPlayerId!;
      const crewId  = req.params.id as string;
      const { targetPlayerId } = z.object({ targetPlayerId: z.string().min(1) }).parse(req.body);
      await storage.appointAgent(crewId, ownerId, targetPlayerId);
      res.json({ success: true });
    } catch (err: any) {
      if (err?.code === 'unauthorized') { res.status(403).json({ error: err.message }); return; }
      if (err?.code === 'not_member')   { res.status(404).json({ error: err.message }); return; }
      if (err?.name === 'ZodError')     { res.status(422).json({ error: 'Invalid request.' }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/crews/:id/remove-agent — owner only
  app.post("/api/crews/:id/remove-agent", requireAuth, async (req, res) => {
    try {
      const ownerId = req.sessionPlayerId!;
      const crewId  = req.params.id as string;
      const { targetPlayerId } = z.object({ targetPlayerId: z.string().min(1) }).parse(req.body);
      await storage.removeAgent(crewId, ownerId, targetPlayerId);
      res.json({ success: true });
    } catch (err: any) {
      if (err?.code === 'unauthorized') { res.status(403).json({ error: err.message }); return; }
      if (err?.code === 'not_agent')    { res.status(404).json({ error: err.message }); return; }
      if (err?.name === 'ZodError')     { res.status(422).json({ error: 'Invalid request.' }); return; }
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/crews/:id/chip-requests — owner/agent sees pending from all; member sees own
  app.get("/api/crews/:id/chip-requests", requireAuth, async (req, res) => {
    try {
      const playerId = req.sessionPlayerId!;
      const crewId   = req.params.id as string;
      const mem = await requireCrewMember(crewId, playerId);
      if (!mem) { res.status(403).json({ error: "Not a member of this club." }); return; }

      const isPrivileged = ['owner', 'captain', 'agent'].includes(mem.role);
      const requests = await storage.getClubChipRequests(crewId, {
        pendingOnly: isPrivileged,
        playerId:    isPrivileged ? undefined : playerId,
      });
      res.json({ requests });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
}
