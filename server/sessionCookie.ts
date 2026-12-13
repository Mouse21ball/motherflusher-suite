// ─── Web session cookies (P2 fix 24) ──────────────────────────────────────────
// Goal: on the web, the session token never sits where page scripts can read it
// (localStorage, response bodies), so an XSS bug cannot steal an account.
//
// How, without touching the ~10 places that read X-Session-Token:
//   1. Same-origin browser requests (Sec-Fetch-Site: same-origin) are "cookie
//      mode". When a response body carries `sessionToken`, the real token goes
//      into an HttpOnly cookie and the body gets COOKIE_SESSION_MARKER instead.
//      The web client stores and sends the marker exactly as it stored and sent
//      the token, so client code is unchanged.
//   2. On every request, a missing/empty/marker X-Session-Token header is
//      replaced by the cookie's token, so every existing reader just works.
//
// Native apps load bundled pages (capacitor://localhost, https://localhost), so
// their calls are cross-site: they never enter cookie mode and keep receiving
// and sending the real token in the header, as native 1.10 does today.
//
// Off until SESSION_COOKIES=true. With it off, only the marker is ignored.

import type { Request, Response, NextFunction, RequestHandler } from "express";
import { COOKIE_SESSION_MARKER, SESSION_COOKIE_NAME } from "@shared/sessionMarker";

export const SESSION_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;   // matches the 30-day session TTL
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    const raw = part.slice(i + 1).trim();
    try { return decodeURIComponent(raw) || null; } catch { return null; }
  }
  return null;
}

export function sessionCookieHeader(token: string, secure: boolean, maxAgeS = SESSION_COOKIE_MAX_AGE_S): string {
  return [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAgeS}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function clearSessionCookieHeader(secure: boolean): string {
  return sessionCookieHeader("", secure, 0);
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** A same-origin request from the web app (not a native shell, not another site). */
export function isCookieModeRequest(req: Request): boolean {
  return header(req, "sec-fetch-site") === "same-origin";
}

/** The cookie may stand in for the header only on same-origin requests, or on
 *  safe methods: a cross-site POST never authenticates by cookie (CSRF). */
function cookieMayAuthenticate(req: Request): boolean {
  if (SAFE_METHODS.has(req.method)) return true;
  const site = header(req, "sec-fetch-site");
  return site === undefined || site === "same-origin";
}

export function sessionCookies(opts: { enabled: boolean }): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const raw = header(req, "x-session-token");
    const usableHeader = raw !== undefined && raw.trim() !== "" && raw !== COOKIE_SESSION_MARKER;
    if (!usableHeader && raw !== undefined) delete req.headers["x-session-token"];
    if (!opts.enabled) return next();

    const cookieToken = readCookie(header(req, "cookie"), SESSION_COOKIE_NAME);
    if (!usableHeader && cookieToken && cookieMayAuthenticate(req)) {
      req.headers["x-session-token"] = cookieToken;
    }

    if (isCookieModeRequest(req)) {
      const secure = req.secure;
      if (req.method === "POST" && req.path === "/api/auth/logout") {
        res.append("Set-Cookie", clearSessionCookieHeader(secure));
      }
      const originalJson = res.json.bind(res);
      res.json = ((body: any) => {
        if (body && typeof body === "object" && !Array.isArray(body)
            && typeof body.sessionToken === "string" && body.sessionToken !== COOKIE_SESSION_MARKER) {
          res.append("Set-Cookie", sessionCookieHeader(body.sessionToken, secure));
          body = { ...body, sessionToken: COOKIE_SESSION_MARKER };
        }
        return originalJson(body);
      }) as Response["json"];
    }
    next();
  };
}
