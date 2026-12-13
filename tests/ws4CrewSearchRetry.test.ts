import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const crews = readFileSync("client/src/pages/Crews.tsx", "utf8");
const leaderboard = readFileSync("client/src/pages/Leaderboard.tsx", "utf8");
const routes = readFileSync("server/routes.ts", "utf8") + readFileSync("server/api/crews.ts", "utf8");
const storage = readFileSync("server/storage.ts", "utf8");

describe("WS4 crew directory search + error state", () => {
  it("search input queries the server (list is capped at 20, client filter would lie)", () => {
    expect(crews).toContain('data-testid="input-crew-search"');
    expect(crews).toContain("?q=${encodeURIComponent(q)}");
    expect(routes).toContain("storage.getPublicClubs(q || undefined)");
    expect(storage).toContain("ilike(crews.name");
  });
  it("fetch failure renders error + retry, never the empty state", () => {
    expect(crews).toContain("Couldn’t load crews.");
    expect(crews).toContain('data-testid="btn-crew-retry"');
    expect(crews).not.toContain(".catch(() => setClubs([]))");
  });
  it("no-match state is distinct from no-clubs state", () => {
    expect(crews).toContain("No crews match");
    expect(crews).toContain("No public clubs yet.");
  });
});

describe("WS4 leaderboard retry", () => {
  it("error state offers retry that refetches profile and leaderboard", () => {
    expect(leaderboard).toContain('data-testid="btn-leaderboard-retry"');
    expect(leaderboard).toContain("refetchProfile()");
    expect(leaderboard).toContain("[serverProfile?.profileId, reloadNonce]");
  });
});
