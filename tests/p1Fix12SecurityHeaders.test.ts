// P1 fix 12 — security headers, CSP (report-only first), production CORS.
import { describe, it, expect, vi } from "vitest";
import { securityHeaders, isAllowedOrigin, buildCsp } from "../server/securityHeaders";

function run(production: boolean, enforceCsp: boolean, secure = true) {
  const headers: Record<string, string> = {};
  const req: any = { secure, get: (h: string) => (h === "host" ? "chainggangpoker.com" : undefined) };
  const res: any = { setHeader: (k: string, v: string) => { headers[k] = v; } };
  const next = vi.fn();
  securityHeaders({ production, enforceCsp })(req, res, next);
  expect(next).toHaveBeenCalledOnce();
  return headers;
}

describe("P1 fix 12 — security headers", () => {
  it("production: HSTS, frame denial, nosniff, COOP, report-only CSP", () => {
    const h = run(true, false);
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(h["Content-Security-Policy-Report-Only"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).toBeUndefined();
  });

  it("CSP_ENFORCE switches the same policy to enforcing", () => {
    const h = run(true, true);
    expect(h["Content-Security-Policy"]).toBe(buildCsp("chainggangpoker.com"));
    expect(h["Content-Security-Policy-Report-Only"]).toBeUndefined();
  });

  it("CSP allows the game's own WebSocket host and reports violations", () => {
    const csp = buildCsp("chainggangpoker.com");
    expect(csp).toContain("connect-src 'self' wss://chainggangpoker.com");
    expect(csp).toContain("report-uri /api/csp-report");
    expect(csp).toContain("object-src 'none'");
  });

  it("development keeps the Replit preview iframe working", () => {
    const h = run(false, false);
    expect(h["X-Frame-Options"]).toBeUndefined();
    expect(h["Content-Security-Policy-Report-Only"]).toBeUndefined();
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
  });

  it("no HSTS on plain HTTP", () => {
    expect(run(true, false, false)["Strict-Transport-Security"]).toBeUndefined();
  });
});

describe("P1 fix 12 — CORS", () => {
  it("native 1.10 WebViews and our domains are allowed in production", () => {
    for (const o of ["capacitor://localhost", "https://localhost", "https://chainggangpoker.com",
                     "https://www.chainggangpoker.com", "https://chaing-gang-poker.replit.app"]) {
      expect(isAllowedOrigin(o, "production")).toBe(true);
    }
    expect(isAllowedOrigin(undefined, "production")).toBe(true);   // server-to-server webhooks
  });

  it("Replit preview subdomains and localhost are refused in production, allowed in development", () => {
    for (const o of ["https://evil.replit.dev", "https://x.repl.co", "http://localhost:5173"]) {
      expect(isAllowedOrigin(o, "production")).toBe(false);
      expect(isAllowedOrigin(o, "development")).toBe(true);
    }
    expect(isAllowedOrigin("https://attacker.example", "development")).toBe(false);
  });
});
