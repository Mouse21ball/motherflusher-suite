// P2 fix 22 — splitting routes.ts must not add, drop, reorder or re-guard a route.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { routeInventory, SNAPSHOT_PATH } from "../script/route-inventory";

const ROOT = resolve(__dirname, "..");

describe("P2 fix 22 — route split is behaviour-neutral", () => {
  const inventory = routeInventory(ROOT);

  it("every route, in registration order, with the same middleware as before the split", () => {
    const snapshot = JSON.parse(readFileSync(resolve(ROOT, SNAPSHOT_PATH), "utf8"));
    expect(inventory).toEqual(snapshot);
  });

  it("the admin player routes live in their own module, each behind requireAdmin", () => {
    const mod = readFileSync(resolve(ROOT, "server/api/adminPlayers.ts"), "utf8");
    const routes = readFileSync(resolve(ROOT, "server/routes.ts"), "utf8");
    expect(routes).toContain("registerAdminPlayerRoutes(app);");
    expect(routes).not.toContain('app.post("/api/admin/players/:id/grant-chips"');
    const adminRoutes = inventory.filter(r => r.path.startsWith("/api/admin/players") || r.path === "/api/admin/members");
    expect(adminRoutes.length).toBe(18);
    for (const r of adminRoutes) expect(r.middleware[0]).toBe("requireAdmin");
    expect(mod.match(/\bapp\.(get|post|put|patch|delete)\(/g)?.length).toBe(19);   // + integrity/drift
  });
});
