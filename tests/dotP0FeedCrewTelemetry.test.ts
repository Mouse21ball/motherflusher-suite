import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLLTable, getLLActiveTables, handleLLJoin } from "../server/ladyluckEngine";
import { FUNNEL_EVENT_TYPES, trackEventSchema } from "../shared/analytics";

// Dot P0 decision-independent batch: Lady Luck in the /api/tables feed,
// crew join honesty (no inviteCode in the public directory), telemetry.

const routes = readFileSync("server/routes.ts", "utf8") + readFileSync("server/api/crews.ts", "utf8");
const storage = readFileSync("server/storage.ts", "utf8");
const crewsPage = readFileSync("client/src/pages/Crews.tsx", "utf8");
const homePage = readFileSync("client/src/pages/Home.tsx", "utf8");

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("Lady Luck feed counts", () => {
  it("reports humans and bots separately with phase and room type", () => {
    const tableId = `ll-feed-${randomUUID()}`;
    createLLTable(tableId, "thoroughbred", "host-1");
    const ws = { readyState: 1, send: vi.fn(), close: vi.fn() } as any;
    handleLLJoin(tableId, "host-1", "Host", 10_000, ws);

    const entry = getLLActiveTables().find(t => t.tableId === tableId);
    expect(entry).toBeDefined();
    expect(entry!.humanCount).toBe(1);
    expect(entry!.botCount).toBe(entry!.playerCount - 1);
    expect(entry!.phase).toBe("LOBBY");
    expect(entry!.roomType).toBe("thoroughbred");
  });

  it("merges Lady Luck into /api/tables as additive ladyluck entries", () => {
    expect(routes).toContain('modeId:       "ladyluck"');
    expect(routes).toContain("getLLActiveTables()");
    expect(routes).toContain("botCount:");
    // Home can render/join the strip card and quick-join stays poker-only
    // (WS1: pickQuickJoinTable only selects seated modes, never ladyluck).
    expect(homePage).toContain("ladyluck:    { name: 'Lady Luck'");
    expect(homePage).toContain("pickQuickJoinTable(publicTables, lastMode)");
  });
});

describe("crew join honesty", () => {
  it("public directory never selects or returns inviteCode", () => {
    const start = storage.indexOf("async getPublicClubs()");
    const block = storage.slice(start, storage.indexOf("return rows;", start));
    expect(block).not.toContain("inviteCode");
    expect(crewsPage).not.toContain("club.inviteCode");
  });

  it("directory join is by crew id with an honest label", () => {
    expect(routes).toContain('app.post("/api/clubs/:id/join"');
    expect(routes).toContain("!crew.isPublic");
    expect(crewsPage).toContain("/api/clubs/${club.id}/join");
    expect(crewsPage).toContain("JOIN CREW");
    expect(crewsPage).not.toContain("REQUEST\\nTO JOIN");
  });
});

describe("Dot P0 telemetry events", () => {
  it.each([
    "quick_play_tapped", "matchmaking_matched", "matchmaking_created",
    "practice_started", "tutorial_started", "tutorial_completed",
    "guest_linked", "deep_link_opened", "deep_link_invalid",
    "showdown_viewed", "cosmetics_viewed", "cosmetics_purchased",
    "crew_joined", "crew_created",
  ])("server accepts %s", eventType => {
    expect(FUNNEL_EVENT_TYPES).toContain(eventType);
    expect(trackEventSchema.safeParse({ eventType, playerId: "p1" }).success).toBe(true);
  });
});
