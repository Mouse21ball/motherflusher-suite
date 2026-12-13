import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

// P0 fix 7: the economy's authority must not depend on deployment env vars.
describe("P0 fix 7 — server authority is not env-gated", () => {
  const src = readFileSync(resolve(__dirname, "../server/rooms.ts"), "utf8");

  it("rooms.ts never reads BADUGI_ALPHA_ENABLED or MODES_ALPHA_ENABLED to decide authority", () => {
    expect(src).not.toMatch(/process\.env\.BADUGI_ALPHA_ENABLED\s*===/);
    expect(src).not.toMatch(/process\.env\.MODES_ALPHA_ENABLED\s*===/);
  });

  it("both gates are hard-wired on", () => {
    expect(src).toMatch(/const SERVER_BADUGI_ON: boolean = true;/);
    expect(src).toMatch(/const SERVER_MODES_ON: boolean = true;/);
  });

  it("the client-engine fallback banner is gone", () => {
    expect(src).not.toContain("client engine active");
  });
});
