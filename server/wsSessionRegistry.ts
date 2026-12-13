// ─── Socket ↔ session registry (P1 fix 11) ───────────────────────────────────
// A table socket lives exactly as long as the session and account behind it:
//   • logout closes the sockets opened under that session (other devices stay)
//   • ban / account deletion close every socket the player has
//   • rooms.ts re-validates session + account every minute and closes on failure
// Pure module (no storage/engine imports) so it can be unit-tested.

export interface RegisteredSocket {
  readonly readyState: number;
  sessionToken: string | null;
  authenticatedPlayerId: string;
  send(data: string): void;
  close(): void;
}

const OPEN = 1;   // WebSocket.OPEN
export const TICKET_SESSION_TTL_MS = 2 * 60 * 1000;

const ticketSessions = new Map<string, { sessionToken: string; at: number }>();
const socketsByPlayer = new Map<string, Set<RegisteredSocket>>();

/** Called by GET /api/auth/ws-ticket right after the ticket is issued. */
export function bindWsTicketToSession(ticket: string, sessionToken: string, now = Date.now()): void {
  for (const [t, v] of ticketSessions) if (now - v.at > TICKET_SESSION_TTL_MS) ticketSessions.delete(t);
  ticketSessions.set(ticket, { sessionToken, at: now });
}

/** Single use. Null for tickets issued before this build, or stale ones. */
export function takeTicketSession(ticket: string, now = Date.now()): string | null {
  const bound = ticketSessions.get(ticket);
  ticketSessions.delete(ticket);
  if (!bound || now - bound.at > TICKET_SESSION_TTL_MS) return null;
  return bound.sessionToken;
}

export function registerPlayerSocket(playerId: string, ws: RegisteredSocket): void {
  let set = socketsByPlayer.get(playerId);
  if (!set) { set = new Set(); socketsByPlayer.set(playerId, set); }
  set.add(ws);
}

/** Wave 3 capacity gauge: open authenticated sockets, and distinct players behind them. */
export function connectedSocketStats(): { sockets: number; players: number } {
  let sockets = 0;
  for (const set of socketsByPlayer.values()) for (const ws of set) if (ws.readyState === OPEN) sockets++;
  return { sockets, players: socketsByPlayer.size };
}

export function unregisterPlayerSocket(playerId: string, ws: RegisteredSocket): void {
  const set = socketsByPlayer.get(playerId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) socketsByPlayer.delete(playerId);
}

export function closeAuthSocket(ws: RegisteredSocket, reason: string): void {
  console.log(`[WS AUTH] closing socket player=${ws.authenticatedPlayerId} reason=${reason}`);
  if (ws.readyState === OPEN) {
    // The same message native 1.10 already handles for an expired session.
    try { ws.send(JSON.stringify({ type: 'session_expired' })); } catch {}
  }
  ws.close();
}

/** Close a player's sockets; with sessionToken, only those opened under it. */
export function closePlayerSockets(playerId: string, opts: { reason: string; sessionToken?: string }): number {
  const set = socketsByPlayer.get(playerId);
  if (!set) return 0;
  let closed = 0;
  for (const ws of [...set]) {
    if (opts.sessionToken && ws.sessionToken !== opts.sessionToken) continue;
    closeAuthSocket(ws, opts.reason);
    closed++;
  }
  return closed;
}

export function isAccountDisabled(
  status: { isDeleted: boolean; bannedAt: Date | null; banExpiresAt: Date | null } | null,
  now = new Date(),
): boolean {
  if (!status) return true;              // profile row gone
  if (status.isDeleted) return true;
  return !!status.bannedAt && (!status.banExpiresAt || status.banExpiresAt > now);
}

/** Test hook. */
export function __resetWsSessionRegistry(): void {
  ticketSessions.clear();
  socketsByPlayer.clear();
}
