import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Dot P1 retention step 1: basic crew membership is free. The old toll
// (100◆ create / 50◆ join) is gone server-side and from every copy
// surface; premium crew identity (club chip bank packs, cosmetics)
// stays paid. Historical ledger rows (crew:create / crew:join debits)
// are untouched — only new debits stopped.
describe("free basic crew membership", () => {
  const routes = readFileSync("server/routes.ts", "utf8") + readFileSync("server/api/crews.ts", "utf8");
  const crewsPage = readFileSync("client/src/pages/Crews.tsx", "utf8");
  const landing = readFileSync("client/src/pages/InviteLanding.tsx", "utf8");
  const shop = readFileSync("client/src/pages/Shop.tsx", "utf8");

  it("server never debits Stripes for crew create/join", () => {
    expect(routes).not.toContain('"crew:create"');
    expect(routes).not.toContain('"crew:join"');
    expect(routes).not.toContain("crew:create:refund");
    expect(routes).not.toContain("crew:join:refund");
    expect(routes).not.toMatch(/Need (50|100)◆ to (create|join) a Crew/);
  });

  it("crew endpoints keep their other guards (one crew, 25 cap, public-only directory)", () => {
    expect(routes).toContain("You are already in a Crew. Leave first.");
    expect(routes).toContain("This Crew is full (25/25).");
    expect(routes).toContain("!crew.isPublic");
  });

  it("copy surfaces state free, never the old toll", () => {
    expect(crewsPage).not.toContain("50◆");
    expect(crewsPage).not.toContain("100◆");
    expect(crewsPage).toContain("JOIN CREW\\nFREE");
    expect(crewsPage).toContain("CREATE CLUB — FREE");
    expect(landing).toContain("JOIN CREW · FREE");
    expect(landing).toContain("joining is free");
    expect(shop).toContain("Crews are free");
  });

  it("roster shows activity basics from the existing payload", () => {
    expect(crewsPage).toContain('data-testid="crew-roster-summary"');
    expect(crewsPage).toContain("/25 MEMBERS");
    expect(crewsPage).toContain("Newest:");
  });
});
