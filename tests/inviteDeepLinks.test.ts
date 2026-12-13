import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  invitePath,
  inviteUrl,
  isPlausibleInviteCode,
  normalizeInviteCode,
  parseInvitePath,
} from "../client/src/lib/inviteLinks";

// Dot P0 WS2: friend/crew deep links.
describe("invite link helpers", () => {
  it("normalizes codes like the server (trim + uppercase)", () => {
    expect(normalizeInviteCode("  ab12cd ")).toBe("AB12CD");
    expect(normalizeInviteCode(null)).toBe("");
    expect(normalizeInviteCode(undefined)).toBe("");
  });

  it("builds crew and friend paths/urls", () => {
    expect(invitePath("crew", "ab12cd")).toBe("/invite/crew/AB12CD");
    expect(invitePath("friend", "xy99")).toBe("/invite/friend/XY99");
    expect(inviteUrl("crew", "AB12CD", "https://chainggangpoker.com/"))
      .toBe("https://chainggangpoker.com/invite/crew/AB12CD");
  });

  it("validates code shapes per kind", () => {
    expect(isPlausibleInviteCode("crew", "AB12CD")).toBe(true);
    expect(isPlausibleInviteCode("crew", "AB12C")).toBe(false);
    expect(isPlausibleInviteCode("crew", "AB12CD7")).toBe(false);
    expect(isPlausibleInviteCode("friend", "XY99")).toBe(true);
    expect(isPlausibleInviteCode("friend", "XY9")).toBe(false);
    expect(isPlausibleInviteCode("friend", "A".repeat(17))).toBe(false);
    expect(isPlausibleInviteCode("crew", "AB-2CD")).toBe(false);
    expect(isPlausibleInviteCode("friend", "")).toBe(false);
  });

  it("parses invite paths and rejects everything else", () => {
    expect(parseInvitePath("/invite/crew/ab12cd")).toEqual({ kind: "crew", code: "AB12CD" });
    expect(parseInvitePath("/invite/friend/XY99/")).toEqual({ kind: "friend", code: "XY99" });
    expect(parseInvitePath("/join/AB12CD")).toBeNull();
    expect(parseInvitePath("/invite/table/AB12CD")).toBeNull();
    expect(parseInvitePath("/invite/crew/")).toBeNull();
    expect(parseInvitePath("/crews")).toBeNull();
  });
});

describe("invite deep-link wiring (source pins)", () => {
  const app = readFileSync("client/src/App.tsx", "utf8");
  const landing = readFileSync("client/src/pages/InviteLanding.tsx", "utf8");
  const routes = readFileSync("server/routes.ts", "utf8");

  it("registers both invite routes", () => {
    expect(app).toContain('path="/invite/crew/:code"');
    expect(app).toContain('path="/invite/friend/:code"');
  });

  it("landing previews, joins via existing endpoints, states free crew terms", () => {
    expect(landing).toContain("/api/crews/preview/");
    expect(landing).toContain("/api/friends/preview/");
    expect(landing).toContain('"/api/crews/join"');
    expect(landing).toContain('"/api/friends/by-code"');
    expect(landing).toContain("JOIN CREW · FREE");
    expect(landing).not.toContain("50◆");
  });

  it("telemetry carries kind only, never the code", () => {
    expect(landing).toContain('fire2("deep_link_opened", { kind })');
    expect(landing).toContain('fire2("deep_link_invalid", { kind })');
    expect(landing).not.toMatch(/fire2\([^)]*code/);
  });

  it("friend preview endpoint returns display name only", () => {
    expect(routes).toContain('app.get("/api/friends/preview/:code"');
    const block = routes.slice(routes.indexOf("/api/friends/preview/:code"), routes.indexOf("/api/friends/by-code"));
    expect(block).toContain("displayName");
    expect(block).not.toContain("email");
  });

  it("share affordances copy links", () => {
    const crews = readFileSync("client/src/pages/Crews.tsx", "utf8");
    const friends = readFileSync("client/src/pages/Friends.tsx", "utf8");
    expect(crews).toContain('inviteUrl("crew"');
    expect(crews).toContain("btn-copy-invite-link");
    expect(friends).toContain("inviteUrl('friend'");
    expect(friends).toContain("COPY LINK");
  });
});
