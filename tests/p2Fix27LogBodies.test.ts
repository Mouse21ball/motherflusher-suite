// P2 fix 27 follow-up — production logs no longer carry response bodies (emails, etc.).
import { describe, it, expect } from "vitest";
import { createApiResponseLogger, shouldLogResponseBodies } from "../server/responseLogger";

describe("P2 fix 27 follow-up — no response bodies in production logs", () => {
  it("default: bodies in dev and test, not in production; env can override", () => {
    expect(shouldLogResponseBodies({ NODE_ENV: "production" } as any)).toBe(false);
    expect(shouldLogResponseBodies({ NODE_ENV: "development" } as any)).toBe(true);
    expect(shouldLogResponseBodies({ NODE_ENV: "production", LOG_RESPONSE_BODIES: "true" } as any)).toBe(true);
  });

  it("with bodies off, the line keeps method, path, status and time only", () => {
    const lines: string[] = [];
    const mw = createApiResponseLogger(l => lines.push(l), { logBodies: false });
    let finish = () => {};
    const res: any = { statusCode: 200, json(b: any) { return b; }, on: (_: string, f: () => void) => { finish = f; } };
    mw({ path: "/api/auth/me", method: "GET" } as any, res, () => {});
    res.json({ email: "player@example.com" });
    finish();
    expect(lines[0]).toMatch(/^GET \/api\/auth\/me 200 in \d+ms$/);
    expect(lines[0]).not.toContain("example.com");
  });
});
