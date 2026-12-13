// P2 fix 22, slice 2 — the crew routes live in server/api/crews.ts, registered
// from the same position (the route inventory test pins order and middleware).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { routeInventory } from "../script/route-inventory";

const ROOT = resolve(__dirname, "..");

describe("P2 fix 22 slice 2 — crews module", () => {
  it("routes.ts calls registerCrewRoutes and no longer declares crew routes", () => {
    const routes = readFileSync(resolve(ROOT, "server/routes.ts"), "utf8");
    expect(routes).toContain("registerCrewRoutes(app);");
    expect(routes).not.toMatch(/app\.(get|post|put|patch|delete)\("\/api\/crews/);
  });

  it("all 20 crew and club routes come from the module; only the invite preview and public club list are unauthenticated", () => {
    const mod = readFileSync(resolve(ROOT, "server/api/crews.ts"), "utf8");
    expect(mod.match(/\bapp\.(get|post|put|patch|delete)\(/g)?.length).toBe(20);
    const publicClubs = routeInventory(ROOT).find(r => r.path === "/api/clubs/public");
    expect(publicClubs?.middleware).toEqual([]);
    const crewRoutes = routeInventory(ROOT).filter(r => r.path.startsWith("/api/crews"));
    expect(crewRoutes.length).toBe(17);
    const preview = crewRoutes.find(r => r.path === "/api/crews/preview/:code");
    expect(preview?.middleware).toEqual([]);
    for (const r of crewRoutes.filter(r => r !== preview)) expect(r.middleware[0]).toBe("requireAuth");
  });
});
