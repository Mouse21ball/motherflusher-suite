// P2 fix 24 — web sessions in an HttpOnly cookie; native 1.10's header path untouched.
import { describe, it, expect } from "vitest";
import { sessionCookies, readCookie, sessionCookieHeader } from "../server/sessionCookie";
import { COOKIE_SESSION_MARKER } from "../shared/sessionMarker";

type Opts = { method?: string; path?: string; headers?: Record<string, string>; secure?: boolean };

function run(enabled: boolean, o: Opts, body?: any) {
  const req: any = { method: o.method ?? "GET", path: o.path ?? "/api/auth/me", headers: { ...(o.headers ?? {}) }, secure: o.secure ?? true };
  const setCookies: string[] = [];
  const res: any = {
    sent: undefined as any,
    append(k: string, v: string) { if (k === "Set-Cookie") setCookies.push(v); return this; },
    json(b: any) { this.sent = b; return this; },
  };
  let nexted = false;
  sessionCookies({ enabled })(req, res, () => { nexted = true; });
  if (body !== undefined) res.json(body);
  return { req, res, setCookies, nexted };
}

const SAME = { "sec-fetch-site": "same-origin" };
const NATIVE = { "sec-fetch-site": "cross-site", origin: "capacitor://localhost" };

describe("P2 fix 24 — flag off (today's behaviour)", () => {
  it("bodies and cookies untouched; real header untouched", () => {
    const r = run(false, { headers: { ...SAME, "x-session-token": "real" } }, { sessionToken: "tok" });
    expect(r.res.sent).toEqual({ sessionToken: "tok" });
    expect(r.setCookies).toEqual([]);
    expect(r.req.headers["x-session-token"]).toBe("real");
    expect(r.nexted).toBe(true);
  });

  it("a marker or empty header never reaches auth as a token", () => {
    expect(run(false, { headers: { "x-session-token": COOKIE_SESSION_MARKER } }).req.headers["x-session-token"]).toBeUndefined();
    expect(run(false, { headers: { "x-session-token": "" } }).req.headers["x-session-token"]).toBeUndefined();
  });
});

describe("P2 fix 24 — flag on", () => {
  it("web login: the token goes into an HttpOnly cookie, the body gets the marker", () => {
    const r = run(true, { method: "POST", path: "/api/auth/login", headers: SAME }, { profileId: "p", sessionToken: "tok-123" });
    expect(r.res.sent).toEqual({ profileId: "p", sessionToken: COOKIE_SESSION_MARKER });
    expect(r.setCookies).toHaveLength(1);
    expect(r.setCookies[0]).toMatch(/^cgp_session=tok-123; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);
  });

  it("native 1.10 (cross-site from the app shell) still gets the real token and no cookie", () => {
    const r = run(true, { method: "POST", path: "/api/auth/login", headers: NATIVE }, { sessionToken: "tok-123" });
    expect(r.res.sent).toEqual({ sessionToken: "tok-123" });
    expect(r.setCookies).toEqual([]);
  });

  it("native header always wins over any cookie", () => {
    const r = run(true, { headers: { ...NATIVE, "x-session-token": "native-tok", cookie: "cgp_session=web-tok" } });
    expect(r.req.headers["x-session-token"]).toBe("native-tok");
  });

  it("the web client's marker, or the Shop's empty header, is swapped for the cookie", () => {
    const marker = run(true, { method: "POST", path: "/api/billing/verify-purchase", headers: { ...SAME, "x-session-token": COOKIE_SESSION_MARKER, cookie: "a=1; cgp_session=web-tok" } });
    expect(marker.req.headers["x-session-token"]).toBe("web-tok");
    const empty = run(true, { headers: { ...SAME, "x-session-token": "", cookie: "cgp_session=web-tok" } });
    expect(empty.req.headers["x-session-token"]).toBe("web-tok");
  });

  it("a legacy web tab still sending its stored real token keeps working, and is migrated on its next token response", () => {
    const r = run(true, { headers: { ...SAME, "x-session-token": "legacy-tok" } }, { sessionToken: "new-tok" });
    expect(r.req.headers["x-session-token"]).toBe("legacy-tok");
    expect(r.res.sent.sessionToken).toBe(COOKIE_SESSION_MARKER);
    expect(r.setCookies[0]).toContain("cgp_session=new-tok");
  });

  it("CSRF: a cross-site POST is never authenticated by the cookie", () => {
    const r = run(true, { method: "POST", path: "/api/admin/players/x/grant-chips", headers: { "sec-fetch-site": "cross-site", cookie: "cgp_session=web-tok" } });
    expect(r.req.headers["x-session-token"]).toBeUndefined();
  });

  it("logout from the web clears the cookie", () => {
    const r = run(true, { method: "POST", path: "/api/auth/logout", headers: { ...SAME, "x-session-token": COOKIE_SESSION_MARKER, cookie: "cgp_session=web-tok" } });
    expect(r.setCookies.some(c => c.startsWith("cgp_session=;") && c.includes("Max-Age=0"))).toBe(true);
    expect(r.req.headers["x-session-token"]).toBe("web-tok");   // the handler still deletes the real session
  });

  it("no Secure flag on plain-http dev servers", () => {
    expect(sessionCookieHeader("t", false)).not.toContain("Secure");
  });
});

describe("P2 fix 24 — cookie parsing", () => {
  it("finds the session cookie among others and decodes it", () => {
    expect(readCookie("x=1; cgp_session=a%2Bb; y=2", "cgp_session")).toBe("a+b");
    expect(readCookie("cgp_sessionX=1", "cgp_session")).toBeNull();
    expect(readCookie(undefined, "cgp_session")).toBeNull();
  });
});
