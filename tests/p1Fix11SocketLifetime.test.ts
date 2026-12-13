// P1 fix 11 — sockets end with their session and their account.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import {
  bindWsTicketToSession, takeTicketSession, registerPlayerSocket, unregisterPlayerSocket,
  closePlayerSockets, isAccountDisabled, __resetWsSessionRegistry, TICKET_SESSION_TTL_MS,
} from "../server/wsSessionRegistry";

function fakeSocket(playerId: string, sessionToken: string | null) {
  const ws = {
    readyState: 1, sessionToken, authenticatedPlayerId: playerId, sent: [] as string[], closed: false,
    send(d: string) { this.sent.push(d); },
    close() { this.closed = true; this.readyState = 3; },
  };
  return ws;
}

describe("P1 fix 11 — socket ↔ session registry", () => {
  beforeEach(() => __resetWsSessionRegistry());

  it("a ticket carries its session exactly once, and goes stale", () => {
    bindWsTicketToSession("t1", "sess-A", 1_000);
    expect(takeTicketSession("t1", 2_000)).toBe("sess-A");
    expect(takeTicketSession("t1", 2_000)).toBeNull();
    bindWsTicketToSession("t2", "sess-B", 1_000);
    expect(takeTicketSession("t2", 1_000 + TICKET_SESSION_TTL_MS + 1)).toBeNull();
  });

  it("logout closes only that session's sockets; the 1.10 session_expired message is sent", () => {
    const a = fakeSocket("p1", "sess-A"), b = fakeSocket("p1", "sess-B");
    registerPlayerSocket("p1", a); registerPlayerSocket("p1", b);
    expect(closePlayerSockets("p1", { reason: "logout", sessionToken: "sess-A" })).toBe(1);
    expect(a.closed).toBe(true);
    expect(a.sent).toEqual([JSON.stringify({ type: "session_expired" })]);
    expect(b.closed).toBe(false);
  });

  it("ban/delete closes every socket of the player and nobody else's", () => {
    const a = fakeSocket("p1", "s1"), b = fakeSocket("p1", null), c = fakeSocket("p2", "s9");
    [a, b].forEach(w => registerPlayerSocket("p1", w)); registerPlayerSocket("p2", c);
    expect(closePlayerSockets("p1", { reason: "banned" })).toBe(2);
    expect(c.closed).toBe(false);
  });

  it("unregistered sockets are forgotten", () => {
    const a = fakeSocket("p1", "s1");
    registerPlayerSocket("p1", a); unregisterPlayerSocket("p1", a);
    expect(closePlayerSockets("p1", { reason: "banned" })).toBe(0);
  });

  it("account status: deleted, permanent ban and unexpired ban disable; expired ban does not", () => {
    const now = new Date("2026-12-14T00:00:00Z");
    expect(isAccountDisabled(null, now)).toBe(true);
    expect(isAccountDisabled({ isDeleted: true, bannedAt: null, banExpiresAt: null }, now)).toBe(true);
    expect(isAccountDisabled({ isDeleted: false, bannedAt: now, banExpiresAt: null }, now)).toBe(true);
    expect(isAccountDisabled({ isDeleted: false, bannedAt: now, banExpiresAt: new Date("2027-01-01") }, now)).toBe(true);
    expect(isAccountDisabled({ isDeleted: false, bannedAt: now, banExpiresAt: new Date("2026-12-01") }, now)).toBe(false);
    expect(isAccountDisabled({ isDeleted: false, bannedAt: null, banExpiresAt: null }, now)).toBe(false);
  });

  it("wiring: ticket binding, minute re-validation, logout/ban/delete closes, requireAdmin status check", () => {
    const rooms = readFileSync(resolve(__dirname, "../server/rooms.ts"), "utf8");
    const routes = readFileSync(resolve(__dirname, "../server/routes.ts"), "utf8") + readFileSync(resolve(__dirname, "../server/api/adminPlayers.ts"), "utf8");
    const auth = readFileSync(resolve(__dirname, "../server/middleware/auth.ts"), "utf8");
    expect(rooms).toContain("takeTicketSession(ticket)");
    expect(rooms).toContain("isAccountDisabled(status)");
    expect(rooms).toContain("storage.getSession(authWs.sessionToken)");
    expect(routes).toContain("bindWsTicketToSession(ticket, sessionToken)");
    for (const reason of ["'logout'", "'banned'", "'deleted'"]) expect(routes).toContain(`reason: ${reason}`);
    const admin = auth.slice(auth.indexOf("export const requireAdmin"));
    expect(admin.indexOf("getPlayerBanStatus")).toBeGreaterThan(-1);
    expect(admin.indexOf("getPlayerBanStatus")).toBeLessThan(admin.indexOf("getPlayerIsAdmin"));
  });
});
