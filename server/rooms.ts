// ─── WebSocket Room Manager ───────────────────────────────────────────────────
// Handles two concerns:
//   1. Presence-only rooms: server knows who is seated, game runs client-side.
//   2. Authoritative rooms: server owns game state (feature-flagged per mode).
//
// Host authority layer:
//   • The first human to join a room becomes the host.
//   • Host can kick players and adjust settings before the first hand.
//   • If the host disconnects, host status transfers to the longest-seated human.
//   • Settings (maxPlayers, botsEnabled) are read from the routes TableRecord on
//     first join and enforced for that table's lifetime.

import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import type { Server } from 'http';
import type { IncomingMessage } from 'http';
import { storage } from './storage';
import { recordMeaningfulActivity } from './activity';
import { dispatchOwnedAction } from './reactionAuthorization';
import { consumeWsTicket } from './wsTickets';
import {
  takeTicketSession,
  registerPlayerSocket,
  unregisterPlayerSocket,
  closeAuthSocket,
  isAccountDisabled,
} from './wsSessionRegistry';
import {
  addBadugiConnection,
  removeBadugiConnection,
  handleBadugiAction,
  getBadugiTablePhase,
  getConnectedBadugiIdentityIds,
  getPlayerBadugiTablePhases,
  rebuyBadugiSeat,
  updateBadugiTableSettings,
} from './gameEngine';
import {
  addGenericConnection,
  removeGenericConnection,
  handleGenericAction,
  getGenericTablePhase,
  getConnectedGenericIdentityIds,
  getPlayerGenericTablePhases,
  rebuyGenericSeat,
  updateGenericTableSettings,
} from './genericEngine';
import { getTableRecord, updateTableRecord } from './routes';
import { parseLegacyRebuyAmount } from './tableRebuyRequests';
import { DEFAULT_STAKE_TIER_ID, getStakeTierId, type StakeTierId } from '../shared/stakeTiers';
import {
  handleLLJoin,
  handleLLSelect,
  handleLLWager,
  handleLLSideBet,
  handleLLStart,
  handleLLDisconnect,
  handleLLSpectate,
  handleLLSpectatorSideBet,
  handleLLSpectatorLeave,
} from './ladyluckEngine';

// ─── Rollout gate ─────────────────────────────────────────────────────────────

// P0 fix 7 (Dec 2026): server authority is permanent. The chip economy, seat
// guard and settlement all assume the server engine owns every table, so it is
// no longer allowed to depend on deployment configuration. BADUGI_ALPHA_ENABLED
// and MODES_ALPHA_ENABLED are ignored; production already ran with both
// effectively true, so live behaviour is unchanged.
const SERVER_BADUGI_ON: boolean = true;
const SERVER_MODES_ON: boolean = true;

console.log('[badugi] Server-authoritative mode ENABLED (permanent)');
console.log('[modes] Generic server-authoritative mode ENABLED for all game modes.');
if (process.env.BADUGI_ALPHA_ENABLED !== undefined || process.env.MODES_ALPHA_ENABLED !== undefined) {
  console.log('[badugi] BADUGI_ALPHA_ENABLED / MODES_ALPHA_ENABLED are set but ignored — safe to remove from env.');
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface SeatClaim {
  seatId: string;
  playerId: string;
  name: string;
  joinedAt: number;
}

interface Room {
  tableId: string;
  modeId: string;
  isAuthoritative: boolean;
  createdAt: number;
  seats: Map<string, SeatClaim>;
  connections: Map<string, WebSocket>;
  // Host authority
  hostId: string | null;
  maxPlayers: number;
  botsEnabled: boolean;
  isInviteOnly: boolean;
  crewId?: string;
  stakeTier: StakeTierId;
}

// ─── Client message types ─────────────────────────────────────────────────────

type ClientMessage =
  | { type: 'join';          tableId: string; modeId: string; playerId: string; name: string; seatId: string; authoritative?: boolean; isPrivate?: boolean; quickPlay?: boolean; identityId?: string; subscriptionTier?: string; buyinChips?: number; spectateOnly?: boolean }
  | { type: 'leave';         tableId: string; playerId: string; leaveId?: string }
  | { type: 'ping' }
  | { type: 'table:rebuy'; tableId: string; modeId: string; playerId: string; requestId: string; kind: 'free' | 'reserve' | 'borrow'; amount?: number }
  | { type: 'badugi:action'; tableId: string; playerId: string; action: string; payload: unknown }
  | { type: 'mode:action';   tableId: string; modeId: string; playerId: string; action: string; payload: unknown }
  | { type: 'host:kick';     tableId: string; playerId: string; targetPlayerId: string }
  | { type: 'host:settings'; tableId: string; playerId: string; maxPlayers?: number; botsEnabled?: boolean; isInviteOnly?: boolean };

// ─── Server broadcast payloads ────────────────────────────────────────────────

interface RoomUpdate {
  type: 'room_update';
  tableId: string;
  humanCount: number;
  seats: Omit<SeatClaim, 'joinedAt'>[];
  hostId: string | null;
}

interface HostUpdate {
  type: 'host_update';
  hostId: string | null;
  hostName: string | null;
  tableSettings: { maxPlayers: number; botsEnabled: boolean; isInviteOnly: boolean; stakeTier: StakeTierId };
  crewId: string | null;
}

// ─── State ────────────────────────────────────────────────────────────────────

const rooms = new Map<string, Room>();

// ─── Seat ownership registry ──────────────────────────────────────────────────
// The WS AUTHZ checks must not compare a message's `playerId` (which the engine
// assigns as a short seat label like "p1") against the join-time session UUID
// stored in the `playerId` closure variable.  Instead, we record which
// authenticated player owns each seat at join time and verify against that.
//
// Key format: "${tableId}:${seatPid}"  (e.g. "TABLE1:p1")
// Value:      authWs.authenticatedPlayerId  (the verified profile/session UUID)
const seatOwners = new Map<string, string>();

/**
 * True only while the identity actually occupies a seat in an engine's seat
 * map at the given table. The persisted activeTableId record alone is NOT
 * proof of a held seat: the record is normally cleared atomically by
 * syncPlayerLeaveDelta's transaction (and unconditionally by the
 * RECONNECT_EXPIRED timer), but a failed fire-and-forget clear or a process
 * death between seat removal and settlement can leave it pointing at a
 * seat that no longer exists — and while that table's room survives, the
 * record alone would lock the player out of every other table. The
 * cross-table guard below consults this before rejecting a join. A
 * disconnected seat still inside its reconnect window keeps its
 * seatToIdentityId entry, so it correctly counts as held.
 */
export function isRecordedSeatHeld(identityId: string, tableId: string): boolean {
  return (
    getPlayerBadugiTablePhases(identityId).some(t => t.tableId === tableId) ||
    getPlayerGenericTablePhases(identityId).some(t => t.tableId === tableId)
  );
}

export type CrossTableGuardVerdict =
  | { action: 'allow'; clearedStale: string | null }
  | { action: 'reject' };

/**
 * The cross-table seat guard (Phase 2 rounds 3–4). The join handler calls
 * this; tests call the same function against real engine seat maps.
 *   • no record, or the record names this table → allow;
 *   • the recorded seat is actually held (seat-map truth: a connected seat, a
 *     disconnected seat in its reconnect window, or a restored seat whose
 *     owner was rebuilt at boot) → reject;
 *   • otherwise the record is stale → conditional clear (can never erase a
 *     newer record) and allow.
 */
export async function resolveCrossTableGuard(identityId: string, tableId: string): Promise<CrossTableGuardVerdict> {
  const activeTable = await storage.getPlayerActiveTable(identityId);
  if (!activeTable || activeTable === tableId) return { action: 'allow', clearedStale: null };
  if (isRecordedSeatHeld(identityId, activeTable)) return { action: 'reject' };
  storage.clearPlayerActiveTable(identityId, activeTable).catch(() => {});
  return { action: 'allow', clearedStale: activeTable };
}

function setSeatOwner(tableId: string, seatPid: string, authedId: string): void {
  seatOwners.set(`${tableId}:${seatPid}`, authedId);
}
function getSeatOwner(tableId: string, seatPid: string): string | undefined {
  return seatOwners.get(`${tableId}:${seatPid}`);
}
function clearSeatOwner(tableId: string, seatPid: string): void {
  seatOwners.delete(`${tableId}:${seatPid}`);
}

type RebuyKind = 'free' | 'reserve' | 'borrow' | 'legacy';

async function executeTableRebuy(
  modeId: string,
  tableId: string,
  playerId: string,
  identityId: string,
  requestId: string,
  kind: RebuyKind,
  amount: number | undefined,
  legacy: boolean,
  send: (message: Record<string, unknown>) => void,
): Promise<void> {
  try {
    const result = modeId === 'badugi'
      ? await rebuyBadugiSeat(tableId, playerId, identityId, requestId, kind, amount)
      : await rebuyGenericSeat(modeId, tableId, playerId, identityId, requestId, kind, amount);
    if (!legacy) send({ type: 'rebuy:complete', tableId, requestId, ...result });
    void recordMeaningfulActivity(identityId);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The rebuy could not be completed.';
    if (legacy) send({ type: 'error', message });
    else send({ type: 'rebuy:failed', tableId, requestId, error: message });
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getOrCreateRoom(tableId: string, modeId: string, playerId?: string): Room {
  if (!rooms.has(tableId)) {
    const isAuthoritative = SERVER_BADUGI_ON && modeId === 'badugi';

    // Read host settings from the routes TableRecord if available
    const record = getTableRecord(tableId);
    const maxPlayers  = record?.maxPlayers  ?? 5;
    const botsEnabled = record?.crewId ? false : (record?.botsEnabled ?? true);
    const isInviteOnly = record?.isInviteOnly ?? false;
    const stakeTier = getStakeTierId(record?.stakeTier ?? DEFAULT_STAKE_TIER_ID);
    const hostId = playerId ?? record?.hostId ?? null;

    rooms.set(tableId, {
      tableId,
      modeId,
      isAuthoritative,
      createdAt: Date.now(),
      seats: new Map(),
      connections: new Map(),
      hostId,
      maxPlayers,
      botsEnabled,
      isInviteOnly,
      crewId: record?.crewId,
      stakeTier,
    });
  }
  return rooms.get(tableId)!;
}

function buildHostUpdate(room: Room): HostUpdate {
  const hostName = room.hostId
    ? (Array.from(room.seats.values()).find(s => s.playerId === room.hostId)?.name ?? null)
    : null;
  return {
    type: 'host_update',
    hostId: room.hostId,
    hostName,
    tableSettings: {
      maxPlayers:  room.maxPlayers,
      botsEnabled: room.botsEnabled,
      isInviteOnly: room.isInviteOnly,
      stakeTier: room.stakeTier,
    },
    crewId: room.crewId ?? null,
  };
}

function broadcastRoomState(room: Room): void {
  const payload: RoomUpdate = {
    type: 'room_update',
    tableId: room.tableId,
    humanCount: room.connections.size,
    seats: Array.from(room.seats.values()).map(({ seatId, playerId, name }) => ({ seatId, playerId, name })),
    hostId: room.hostId,
  };
  const msg = JSON.stringify(payload);
  for (const ws of room.connections.values()) {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  }
}

function broadcastHostUpdate(room: Room): void {
  const msg = JSON.stringify(buildHostUpdate(room));
  for (const ws of room.connections.values()) {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  }
}

function sendHostUpdateTo(ws: WebSocket, room: Room): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(buildHostUpdate(room)));
  }
}

function migrateHost(room: Room): void {
  // Find the longest-seated connected human (smallest joinedAt, still connected)
  let oldest: SeatClaim | null = null;
  for (const claim of room.seats.values()) {
    if (claim.playerId === room.hostId) continue;
    if (!room.connections.has(claim.playerId)) continue;
    if (!oldest || claim.joinedAt < oldest.joinedAt) oldest = claim;
  }
  room.hostId = oldest?.playerId ?? null;
  broadcastHostUpdate(room);
}

async function releasePlayer(playerId: string, tableId: string, intentional = false): Promise<void> {
  const room = rooms.get(tableId);
  if (!room) return;

  const wasHost = room.hostId === playerId;

  if (intentional) {
    if (room.isAuthoritative) {
      await removeBadugiConnection(tableId, playerId, true);
    } else if (SERVER_MODES_ON && room.modeId !== 'badugi') {
      await removeGenericConnection(tableId, playerId, true);
    }
  }

  room.connections.delete(playerId);

  if (!intentional) {
    if (room.isAuthoritative) {
      void removeBadugiConnection(tableId, playerId);
    } else if (SERVER_MODES_ON && room.modeId !== 'badugi') {
      void removeGenericConnection(tableId, playerId);
    }
  }

  for (const [seatId, claim] of room.seats.entries()) {
    if (claim.playerId === playerId) room.seats.delete(seatId);
  }

  if (room.connections.size === 0) {
    setTimeout(() => {
      if (rooms.get(tableId)?.connections.size === 0) rooms.delete(tableId);
    }, 5 * 60 * 1000);
  } else {
    // If host left, migrate to oldest remaining human
    if (wasHost) migrateHost(room);
    broadcastRoomState(room);
  }
}

// ─── Prune stale rooms ────────────────────────────────────────────────────────

const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

function pruneRooms(): void {
  const cutoff = Date.now() - ROOM_TTL_MS;
  for (const [id, room] of rooms.entries()) {
    if (room.connections.size === 0 && room.createdAt < cutoff) rooms.delete(id);
  }
}

// ─── Authenticated WebSocket type ────────────────────────────────────────────

interface AuthenticatedWs extends WebSocket {
  authenticatedPlayerId: string;
  sessionExpiresAt: Date;
  /** P1 fix 11: the HTTP session that issued this socket's ticket (null for
   *  tickets issued before this build). Re-validated every minute. */
  sessionToken: string | null;
}

// P1 fix 11: socket ↔ session registry lives in ./wsSessionRegistry (pure, testable).

// ─── Init ─────────────────────────────────────────────────────────────────────

export function initRooms(httpServer: Server): WebSocketServer {
  const completedLeaveRequests = new Map<string, number>();
  const completedLeaveRequestTtlMs = 10 * 60 * 1000;
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    // ── Handshake authentication ──────────────────────────────────────────────
    // Every WS connection must supply a valid session token as ?token= in the URL.
    // The token is verified against the database before the HTTP 101 upgrade is
    // sent. Connections without a valid token are rejected at the TCP level —
    // no game messages are ever processed.
    verifyClient: (
      info: { req: IncomingMessage; origin: string; secure: boolean },
      done: (result: boolean, code?: number, message?: string) => void,
    ) => {
      const urlStr = info.req.url ?? '/';
      const qs     = urlStr.includes('?') ? urlStr.split('?')[1] : '';
      const ticket = new URLSearchParams(qs).get('ticket');
      const ip     = info.req.socket?.remoteAddress ?? 'unknown';
      const at     = new Date().toISOString();

      if (!ticket) {
        console.warn(`[WS AUTH] ${at} ip=${ip} reason=missing_ticket — rejected`);
        done(false, 401, 'Unauthorized');
        return;
      }

      // Consume the short-lived ticket synchronously — no DB round-trip needed.
      // The ticket was issued moments ago by GET /api/auth/ws-ticket (an
      // authenticated endpoint) and is single-use with a 60-second TTL.
      const t0       = Date.now();
      const playerId = consumeWsTicket(ticket);
      const boundSessionToken = takeTicketSession(ticket);
      console.log(`[LL-TIMING-SERVER] verifyClient — ticket lookup took ${Date.now() - t0}ms, found=${!!playerId}`);

      if (!playerId) {
        console.warn(`[WS AUTH] ${at} ip=${ip} reason=invalid_or_expired_ticket — rejected`);
        done(false, 401, 'Unauthorized');
        return;
      }

      // Attach authenticated identity to request for use in the connection handler.
      // sessionExpiresAt is set 30 days out — the ticket confirmed the session was
      // valid at issue time; this gives the periodic in-connection expiry check a
      // realistic window instead of expiring the WS immediately.
      (info.req as any).authenticatedPlayerId = playerId;
      (info.req as any).sessionExpiresAt      = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      (info.req as any).sessionToken          = boundSessionToken;
      console.log(`[LL-TIMING-SERVER] verifyClient — done(true), ticket consumed at ${Date.now()}`);
      done(true);
    },
  });

  setInterval(pruneRooms, 60 * 60 * 1000);

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const connectedAt = Date.now();
    console.log(`[LL-TIMING-SERVER] wss.on('connection') fired at ${connectedAt}`);
    const authWs = ws as AuthenticatedWs;
    authWs.authenticatedPlayerId = (req as any).authenticatedPlayerId as string;
    authWs.sessionExpiresAt      = (req as any).sessionExpiresAt      as Date;
    authWs.sessionToken          = ((req as any).sessionToken as string | null) ?? null;
    const remoteIp = req.socket?.remoteAddress ?? 'unknown';
    registerPlayerSocket(authWs.authenticatedPlayerId, authWs);

    let roomId:           string | null      = null;
    let playerId:         string | null      = null;
    let engineSeatPid:    string | null      = null; // seat label assigned by the engine (e.g. "p1")
    let spectatorTableId: string | undefined = undefined;
    let spectatorUserId:  string | undefined = undefined;

    const pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, 25000);
    console.log(`[LL-TIMING-SERVER] wss.on('connection') — ping timer setup complete, took ${Date.now() - connectedAt}ms`);

    // ── Session expiration check ─────────────────────────────────────────────
    // Fires every 60 s. If the session has expired mid-game, the server sends
    // a session_expired event and closes the connection gracefully.
    // P1 fix 11: also re-validates the issuing session and the account status,
    // so an expired/logged-out session or a banned/deleted account cannot keep
    // a table connection open.
    const sessionCheckTimer = setInterval(() => {
      if (new Date() > authWs.sessionExpiresAt) {
        closeAuthSocket(authWs, 'ws_cap_expired');
        return;
      }
      void (async () => {
        try {
          const status = await storage.getPlayerBanStatus(authWs.authenticatedPlayerId);
          if (isAccountDisabled(status)) { closeAuthSocket(authWs, 'account_disabled'); return; }
          if (authWs.sessionToken && !(await storage.getSession(authWs.sessionToken))) {
            closeAuthSocket(authWs, 'session_ended');
          }
        } catch (err: any) {
          // A DB hiccup must not disconnect live players; the next tick retries.
          console.warn(`[WS AUTH] revalidation skipped: ${err?.message ?? err}`);
        }
      })();
    }, 60_000);

    ws.on('message', async (data: Buffer) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(data.toString()) as ClientMessage;
      } catch {
        return;
      }

      // ── join ────────────────────────────────────────────────────────────────
      if (msg.type === 'join') {
        const { tableId, modeId, playerId: pid, name, seatId, isPrivate, quickPlay, identityId } = msg;
        if (!tableId || !pid) return;

        // ── Identity verification ──────────────────────────────────────────────
        // useServerGame / useServerMode send playerId=sessionUUID and identityId=profileId.
        // useTableRoom sends playerId=profileId with no identityId field.
        // In both patterns the resolved profile identity must match the authenticated session.
        const claimedIdentity = identityId ?? pid;
        if (claimedIdentity !== authWs.authenticatedPlayerId) {
          console.warn(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_identity=${claimedIdentity} msg=join ip=${remoteIp} — REJECTED (identity mismatch)`,
          );
          ws.close();
          return;
        }
        const authenticatedIdentityId = authWs.authenticatedPlayerId;

        // ── Club membership gate ───────────────────────────────────────────────
        const tableRec = getTableRecord(tableId);
        if (tableRec?.crewId) {
          const isMember = await storage.isCrewMember(tableRec.crewId, authWs.authenticatedPlayerId);
          if (!isMember) {
            ws.send(JSON.stringify({ type: 'error', message: 'This is a private club table. Members only.' }));
            ws.close();
            return;
          }
        }

        if (roomId && playerId) await releasePlayer(playerId, roomId);

        roomId   = tableId;
        playerId = pid;

        const isNewRoom = !rooms.has(tableId);
        const room = getOrCreateRoom(tableId, modeId || 'unknown', isNewRoom ? pid : undefined);
        room.connections.set(pid, ws);

        // Set host: first human to join owns the room
        if (isNewRoom || !room.hostId) {
          room.hostId = pid;
        }

        if (seatId) {
          room.seats.set(seatId, { seatId, playerId: pid, name: name || 'Player', joinedAt: Date.now() });
        }

        const engineOptions = {
          maxPlayers: room.maxPlayers,
          botsEnabled: room.botsEnabled,
          crewId: room.crewId,
          stakeTier: room.stakeTier,
          spectateOnly: msg.spectateOnly === true,
        };

        // ── Cross-table seat guard ───────────────────────────────────────────
        // Reject joins if the player is already seated at a different table.
        // NOTE: Lady Luck uses handleLLJoin (a separate path, not routed here)
        // and is intentionally excluded — its spectator-wager seat dynamics
        // require a different approach handled within ladyluckEngine.ts.
        let watchIntent = msg.spectateOnly === true;
        try {
          if (!watchIntent) {
            const wallet = await storage.getOrCreatePlayer(authenticatedIdentityId, name || undefined);
            if (wallet.chipBalance === 0) {
              // An existing seat may reconnect to finish its already committed
              // hand. A new zero-wallet entry must not displace even a bot seat.
              watchIntent = await storage.getPlayerActiveTable(authenticatedIdentityId) !== tableId;
            }
          }
        } catch {
          room.connections.delete(pid);
          room.seats.delete(seatId);
          if (room.hostId === pid) room.hostId = Array.from(room.seats.values())[0]?.playerId ?? '';
          try { ws.send(JSON.stringify({ type: 'error', message: 'Unable to load your wallet.' })); } catch {}
          return;
        }
        engineOptions.spectateOnly = watchIntent;
        if (!watchIntent && (room.isAuthoritative || (SERVER_MODES_ON && modeId !== 'badugi'))) {
          // Cross-table seat guard — the whole decision lives in
          // resolveCrossTableGuard (tested directly against real seat maps).
          const guard = await resolveCrossTableGuard(authenticatedIdentityId, tableId);
          if (guard.action === 'reject') {
            // Undo this join's room presence (set above) exactly as the wallet
            // failure path does: a bounced player must not linger in the room
            // or hold its host slot.
            room.connections.delete(pid);
            room.seats.delete(seatId);
            if (room.hostId === pid) room.hostId = Array.from(room.seats.values())[0]?.playerId ?? '';
            try {
              ws.send(JSON.stringify({
                type: 'error',
                message: 'Already seated at another table. Please leave that table first.',
              }));
            } catch {}
            return;
          }
        }

        let assignedSeat: string | null = null;
        setSeatOwner(tableId, pid, authWs.authenticatedPlayerId);
        if (room.isAuthoritative) {
          assignedSeat = await addBadugiConnection(tableId, pid, ws, name || undefined, !!isPrivate, !!quickPlay, authenticatedIdentityId, engineOptions, msg.buyinChips);
        } else if (SERVER_MODES_ON && modeId !== 'badugi') {
          assignedSeat = await addGenericConnection(tableId, modeId, pid, ws, name || undefined, !!isPrivate, !!quickPlay, authenticatedIdentityId, engineOptions, msg.buyinChips);
        }
        if (assignedSeat === null) {
          clearSeatOwner(tableId, pid);
          room.connections.delete(pid);
          room.seats.delete(pid);
          return;
        }

        if (assignedSeat === '__spectator__') {
          // Observers never occupy a room seat or acquire host authority.
          room.seats.delete(seatId);
          if (room.hostId === pid) room.hostId = Array.from(room.seats.values())[0]?.playerId ?? '';
        }
        // Register seat ownership so subsequent AUTHZ checks can resolve seat
        // labels (e.g. "p1") back to the verified authenticatedPlayerId.
        // We register both the join-time pid (used by leave/host messages) and
        // the engine-assigned seat label (used by badugi:action / mode:action).
        if (assignedSeat && assignedSeat !== '__spectator__') {
          engineSeatPid = assignedSeat;
          setSeatOwner(tableId, assignedSeat, authWs.authenticatedPlayerId);
          if (authWs.authenticatedPlayerId) {
            const seatedIds = room.isAuthoritative || modeId === 'badugi'
              ? getConnectedBadugiIdentityIds(tableId)
              : getConnectedGenericIdentityIds(tableId, modeId);
            void storage.recordRecentCoSeatedPlayers(seatedIds).catch(err => {
              console.error('[friends] Failed to record recent co-seated players:', err);
            });
          }
        }

        // Send host/settings context to the joining player after engine init
        sendHostUpdateTo(ws, room);
        broadcastRoomState(room);
        if (authWs.authenticatedPlayerId) void recordMeaningfulActivity(authWs.authenticatedPlayerId);
        return;
      }

      // ── leave ────────────────────────────────────────────────────────────────
      if (msg.type === 'leave') {
        const { tableId, playerId: pid, leaveId } = msg;
        const leaveRequestKey = leaveId
          ? `${authWs.authenticatedPlayerId}:${tableId}:${leaveId}`
          : null;
        if (leaveRequestKey) {
          const completedAt = completedLeaveRequests.get(leaveRequestKey);
          if (completedAt && Date.now() - completedAt < completedLeaveRequestTtlMs) {
            try { ws.send(JSON.stringify({ type: 'leave:complete', leaveId })); } catch {}
            return;
          }
          if (completedAt) completedLeaveRequests.delete(leaveRequestKey);
        }
        // Authorization: claimed pid must be owned by this authenticated connection
        if (getSeatOwner(tableId, pid) !== authWs.authenticatedPlayerId) {
          if (leaveId) {
            try {
              ws.send(JSON.stringify({
                type: 'leave:failed',
                leaveId,
                message: 'Leave request is no longer authorized. Please reconnect and refresh your balance.',
              }));
            } catch {}
          }
          console.warn(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_pid=${pid} seat_owner=${getSeatOwner(tableId, pid) ?? 'none'} ` +
            `msg=leave ip=${remoteIp} — REJECTED`,
          );
          return;
        }
        if (!tableId || !pid) return;
        try {
          await releasePlayer(pid, tableId, true);
          clearSeatOwner(tableId, pid);
          if (engineSeatPid) clearSeatOwner(tableId, engineSeatPid);
          roomId   = null;
          playerId = null;
          if (leaveRequestKey) {
            const now = Date.now();
            for (const [key, completedAt] of completedLeaveRequests) {
              if (now - completedAt >= completedLeaveRequestTtlMs) completedLeaveRequests.delete(key);
            }
            completedLeaveRequests.set(leaveRequestKey, now);
          }
          try { ws.send(JSON.stringify({ type: 'leave:complete', leaveId })); } catch { /* socket may have closed */ }
        } catch (err) {
          console.error('[rooms] Intentional leave settlement failed:', err);
          try {
            ws.send(JSON.stringify({
              type: 'leave:failed',
              leaveId,
              message: 'Could not save your table balance. Please try leaving again.',
            }));
          } catch { /* socket may have closed */ }
        }
        return;
      }

      // ── ping ─────────────────────────────────────────────────────────────────
      if (msg.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'pong' }));
        return;
      }

      // ── host:kick ────────────────────────────────────────────────────────────
      if (msg.type === 'host:kick') {
        const { tableId, playerId: senderPid, targetPlayerId } = msg;
        // Authorization: sender must be owned by this authenticated connection
        if (getSeatOwner(tableId, senderPid) !== authWs.authenticatedPlayerId) {
          console.warn(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_pid=${senderPid} seat_owner=${getSeatOwner(tableId, senderPid) ?? 'none'} ` +
            `msg=host:kick ip=${remoteIp} — REJECTED`,
          );
          return;
        }
        const room = rooms.get(tableId);
        if (!room) return;
        // Only the host can kick
        if (room.hostId !== senderPid) return;
        // Can't kick yourself
        if (targetPlayerId === senderPid) return;

        const targetWs = room.connections.get(targetPlayerId);
        if (targetWs && targetWs.readyState === WebSocket.OPEN) {
          try { targetWs.send(JSON.stringify({ type: 'host_kicked', reason: 'kicked by host' })); } catch {}
          targetWs.close();
        }
        // releasePlayer is called via the ws.on('close') handler of the target
        return;
      }

      // ── host:settings ─────────────────────────────────────────────────────────
      if (msg.type === 'host:settings') {
        const { tableId, playerId: senderPid, maxPlayers, botsEnabled, isInviteOnly } = msg;
        // Authorization: sender must be owned by this authenticated connection
        if (getSeatOwner(tableId, senderPid) !== authWs.authenticatedPlayerId) {
          console.warn(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_pid=${senderPid} seat_owner=${getSeatOwner(tableId, senderPid) ?? 'none'} ` +
            `msg=host:settings ip=${remoteIp} — REJECTED`,
          );
          return;
        }
        const room = rooms.get(tableId);
        if (!room) return;
        // Only the host can change settings
        if (room.hostId !== senderPid) return;

        // Settings lock: cannot change after first hand starts
        const phase = room.isAuthoritative
          ? getBadugiTablePhase(tableId)
          : getGenericTablePhase(room.modeId, tableId);
        if (phase && phase !== 'WAITING') {
          // Game already started — silently reject
          return;
        }

        // Apply updates
        if (maxPlayers  !== undefined) room.maxPlayers  = maxPlayers;
        if (botsEnabled !== undefined) room.botsEnabled = botsEnabled;
        if (isInviteOnly !== undefined) room.isInviteOnly = isInviteOnly;

        // Persist to routes registry
        updateTableRecord(tableId, {
          ...(maxPlayers  !== undefined ? { maxPlayers }  : {}),
          ...(botsEnabled !== undefined ? { botsEnabled } : {}),
          ...(isInviteOnly !== undefined ? { isInviteOnly } : {}),
        });

        // Push to engine
        if (room.isAuthoritative) {
          updateBadugiTableSettings(tableId, { maxPlayers, botsEnabled });
        } else {
          updateGenericTableSettings(tableId, room.modeId, { maxPlayers, botsEnabled });
        }

        // Broadcast updated settings to all players
        broadcastHostUpdate(room);
        return;
      }

      if (msg.type === 'table:rebuy') {
        const { tableId, modeId, playerId: pid, requestId, kind, amount } = msg;
        const authenticatedPlayerId = authWs.authenticatedPlayerId;
        const fail = (error: string) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'rebuy:failed', tableId, requestId, error }));
        };
        if (!authenticatedPlayerId) {
          fail('Sign in to rebuy at this table.');
          return;
        }
        if (!tableId || !modeId || !pid || !requestId || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId) ||
            (kind !== 'free' && kind !== 'reserve' && kind !== 'borrow') ||
            (kind === 'borrow' && amount !== undefined && amount !== 1000) ||
            (amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0))) {
          fail('Invalid rebuy request.');
          return;
        }
        if (getSeatOwner(tableId, pid) !== authenticatedPlayerId) {
          fail('This player seat does not belong to your account.');
          return;
        }
        if (modeId === 'badugi' ? !SERVER_BADUGI_ON : !SERVER_MODES_ON) {
          fail('Server-authoritative play is not enabled for this table.');
          return;
        }
        await executeTableRebuy(
          modeId,
          tableId,
          pid,
          authenticatedPlayerId,
          requestId,
          kind,
          amount,
          false,
          response => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(response)); },
        );
        return;
      }

      // ── badugi:action (authoritative mode only) ────────────────────────────
      if (msg.type === 'badugi:action') {
        const { tableId, playerId: pid, action, payload } = msg;
        if (!tableId || !pid || !action) {
          console.warn('[CGP][server] badugi:action DROPPED — missing field', { tableId, pid, action });
          return;
        }
        if (action === 'rebuy') {
          const reply = (message: Record<string, unknown>) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
          };
          if (getSeatOwner(tableId, pid) !== authWs.authenticatedPlayerId) {
            reply({ type: 'error', message: 'This player seat does not belong to your account.' });
            return;
          }
          let amount: number | undefined;
          try {
            amount = parseLegacyRebuyAmount(payload);
          } catch (error) {
            reply({ type: 'error', message: error instanceof Error ? error.message : 'Invalid legacy rebuy amount.' });
            return;
          }
          const room = rooms.get(tableId);
          if (!room || !room.isAuthoritative || room.modeId !== 'badugi') {
            reply({ type: 'error', message: 'This Badugi table is not available for server-authoritative rebuy.' });
            return;
          }
          await executeTableRebuy(
            room.modeId,
            tableId,
            pid,
            authWs.authenticatedPlayerId,
            randomUUID(),
            'legacy',
            amount,
            true,
            reply,
          );
          return;
        }
        // Authorization: claimed pid must be owned by this authenticated connection
        if (getSeatOwner(tableId, pid) !== authWs.authenticatedPlayerId) {
          console.warn(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_pid=${pid} seat_owner=${getSeatOwner(tableId, pid) ?? 'none'} ` +
            `action=${action} msg=badugi:action ip=${remoteIp} — REJECTED`,
          );
          return;
        }
        console.log('[CGP][server] ← badugi:action', { tableId, playerId: pid, action, gateOn: SERVER_BADUGI_ON });
        if (!SERVER_BADUGI_ON) { console.warn('[CGP][server] badugi:action DROPPED — gate off'); return; }
        const dispatch = await dispatchOwnedAction(
          authWs.authenticatedPlayerId,
          tableId,
          pid,
          getSeatOwner,
          action,
          payload,
          (id) => storage.getPlayerProfile(id),
          () => handleBadugiAction(tableId, pid, action, payload),
        );
        const error = dispatch.error ?? dispatch.result;
        if (!error && authWs.authenticatedPlayerId) void recordMeaningfulActivity(authWs.authenticatedPlayerId);
        if (error && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: error }));
        }
        return;
      }

      // ── mode:action (generic authoritative modes) ───────────────────────────
      if (msg.type === 'mode:action') {
        const { tableId, playerId: pid, action, payload } = msg;
        if (!tableId || !pid || !action) {
          console.warn('[CGP][server] mode:action DROPPED — missing field', { tableId, pid, action });
          return;
        }
        if (action === 'rebuy') {
          const reply = (message: Record<string, unknown>) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
          };
          if (getSeatOwner(tableId, pid) !== authWs.authenticatedPlayerId) {
            reply({ type: 'error', message: 'This player seat does not belong to your account.' });
            return;
          }
          let amount: number | undefined;
          try {
            amount = parseLegacyRebuyAmount(payload);
          } catch (error) {
            reply({ type: 'error', message: error instanceof Error ? error.message : 'Invalid legacy rebuy amount.' });
            return;
          }
          const room = rooms.get(tableId);
          if (!room || room.isAuthoritative || room.modeId === 'badugi' || !SERVER_MODES_ON) {
            reply({ type: 'error', message: 'This game table is not available for server-authoritative rebuy.' });
            return;
          }
          await executeTableRebuy(
            room.modeId,
            tableId,
            pid,
            authWs.authenticatedPlayerId,
            randomUUID(),
            'legacy',
            amount,
            true,
            reply,
          );
          return;
        }
        // Authorization: claimed pid must be owned by this authenticated connection
        if (getSeatOwner(tableId, pid) !== authWs.authenticatedPlayerId) {
          console.warn(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_pid=${pid} seat_owner=${getSeatOwner(tableId, pid) ?? 'none'} ` +
            `action=${action} msg=mode:action ip=${remoteIp} — REJECTED`,
          );
          return;
        }
        console.log('[CGP][server] ← mode:action', { tableId, modeId: msg.modeId, playerId: pid, action, gateOn: SERVER_MODES_ON });
        if (!SERVER_MODES_ON) { console.warn('[CGP][server] mode:action DROPPED — gate off'); return; }
        const dispatch = await dispatchOwnedAction(
          authWs.authenticatedPlayerId,
          tableId,
          pid,
          getSeatOwner,
          action,
          payload,
          (id) => storage.getPlayerProfile(id),
          () => handleGenericAction(tableId, pid, action, payload),
        );
        const error = dispatch.error ?? dispatch.result;
        if (!error && authWs.authenticatedPlayerId) void recordMeaningfulActivity(authWs.authenticatedPlayerId);
        if (error && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: error }));
        }
        return;
      }

      // ── Lady Luck messages (ll: prefix) ─────────────────────────────────────
      // msg is narrowed to `never` after the ClientMessage union is exhausted above,
      // so we widen to a generic record for the dynamic message types below.
      const llMsg = msg as { type: string; tableId?: string; playerId?: string; name?: string; suit?: string; amount?: number };

      if (llMsg.type === 'll:join') {
        const tid = llMsg.tableId; const pid = llMsg.playerId; const name = llMsg.name;
        if (!tid || !pid) return;
        // Identity verification: claimed playerId must match the authenticated session.
        // Without this check a malicious client could join as any other player by UUID,
        // loading that player's chip balance and controlling their seat.
        if (pid !== authWs.authenticatedPlayerId) {
          console.log(
            `[WS AUTHZ] ${new Date().toISOString()} authenticated=${authWs.authenticatedPlayerId} ` +
            `claimed_pid=${pid} msg=ll:join ip=${remoteIp} — REJECTED (identity mismatch)`,
          );
          try { ws.send(JSON.stringify({ type: 'll:error', message: 'Identity mismatch — cannot join as another player.' })); } catch {}
          return;
        }
        roomId   = tid;
        playerId = pid;
        setSeatOwner(tid, pid, authWs.authenticatedPlayerId);
        const profile = await storage.getPlayerProfile(pid).catch(() => null);
        const chips   = profile?.chipBalance ?? 1000;
        handleLLJoin(tid, pid, name || 'Player', chips, ws);
        void recordMeaningfulActivity(authWs.authenticatedPlayerId);
        return;
      }

      if (llMsg.type === 'll:start') {
        const tid = llMsg.tableId; const pid = llMsg.playerId;
        if (!tid || !pid) return;
        if (getSeatOwner(tid, pid) !== authWs.authenticatedPlayerId) return;
        handleLLStart(tid, pid);
        return;
      }

      if (llMsg.type === 'll:select') {
        const tid = llMsg.tableId; const pid = llMsg.playerId; const suit = llMsg.suit;
        if (!tid || !pid || !suit) return;
        if (getSeatOwner(tid, pid) !== authWs.authenticatedPlayerId) return;
        const result = handleLLSelect(tid, pid, suit as import('../shared/modes/ladyluck').LadyLuckSuit);
        if (result.ok) void recordMeaningfulActivity(authWs.authenticatedPlayerId);
        if (!result.ok && ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({ type: 'll:error', message: result.error })); } catch {}
        }
        return;
      }

      if (llMsg.type === 'll:wager') {
        const tid = llMsg.tableId; const pid = llMsg.playerId; const amount = llMsg.amount;
        if (!tid || !pid || amount == null) return;
        if (getSeatOwner(tid, pid) !== authWs.authenticatedPlayerId) return;
        handleLLWager(tid, pid, amount).then(result => {
          if (result.ok) void recordMeaningfulActivity(authWs.authenticatedPlayerId);
          if (!result.ok && ws.readyState === WebSocket.OPEN) {
            try { ws.send(JSON.stringify({ type: 'll:error', message: result.error })); } catch {}
          }
        }).catch(() => {});
        return;
      }

      if (llMsg.type === 'll:sidebet') {
        const tid = llMsg.tableId; const pid = llMsg.playerId; const suit = llMsg.suit; const amount = llMsg.amount;
        if (!tid || !pid || !suit || amount == null) return;
        if (getSeatOwner(tid, pid) !== authWs.authenticatedPlayerId) return;
        handleLLSideBet(tid, pid, suit as import('../shared/modes/ladyluck').LadyLuckSuit, amount).then(result => {
          if (result.ok) void recordMeaningfulActivity(authWs.authenticatedPlayerId);
          if (!result.ok && ws.readyState === WebSocket.OPEN) {
            try { ws.send(JSON.stringify({ type: 'll:error', message: result.error })); } catch {}
          }
        }).catch(() => {});
        return;
      }

      const spectatorMsg = llMsg as { type: string; tableId?: string; userId?: string; username?: string; suit?: string; amount?: number };

      if (spectatorMsg.type === 'll:spectate') {
        const tid      = spectatorMsg.tableId;
        const uid      = spectatorMsg.userId;
        const username = spectatorMsg.username || 'Spectator';
        if (!tid || !uid) return;
        if (uid !== authWs.authenticatedPlayerId) return;
        spectatorTableId = tid;
        spectatorUserId  = uid;
        const profile    = await storage.getPlayerProfile(uid).catch(() => null);
        const avatar     = (profile as any)?.avatarId ?? '';
        handleLLSpectate(tid, uid, username, avatar, ws);
        void recordMeaningfulActivity(authWs.authenticatedPlayerId);
        return;
      }

      if (spectatorMsg.type === 'll:spectator_sidebet') {
        const tid    = spectatorMsg.tableId;
        const uid    = spectatorMsg.userId;
        const suit   = spectatorMsg.suit;
        const amount = spectatorMsg.amount;
        if (!tid || !uid || !suit || amount == null) return;
        if (uid !== authWs.authenticatedPlayerId) return;
        if (spectatorTableId !== tid || spectatorUserId !== uid) return;
        handleLLSpectatorSideBet(tid, uid, suit as import('../shared/modes/ladyluck').LadyLuckSuit, amount, ws)
          .then(() => { void recordMeaningfulActivity(authWs.authenticatedPlayerId); })
          .catch(() => {});
        return;
      }

      if (spectatorMsg.type === 'll:spectator_leave') {
        const tid = spectatorMsg.tableId;
        const uid = spectatorMsg.userId;
        if (!tid || !uid) return;
        if (uid !== authWs.authenticatedPlayerId || spectatorTableId !== tid || spectatorUserId !== uid) return;
        handleLLSpectatorLeave(tid, uid);
        spectatorTableId = undefined;
        spectatorUserId  = undefined;
        return;
      }
    });

    ws.on('close', () => {
      clearInterval(pingTimer);
      clearInterval(sessionCheckTimer);
      unregisterPlayerSocket(authWs.authenticatedPlayerId, authWs);
      if (spectatorTableId && spectatorUserId) {
        handleLLSpectatorLeave(spectatorTableId, spectatorUserId);
      } else if (roomId && playerId) {
        handleLLDisconnect(roomId, playerId);
        void releasePlayer(playerId, roomId);
        clearSeatOwner(roomId, playerId);
        if (engineSeatPid) clearSeatOwner(roomId, engineSeatPid);
      }
    });

    ws.on('error', () => ws.terminate());
  });

  return wss;
}
