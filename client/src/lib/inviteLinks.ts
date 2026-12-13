// ─── Invite deep links (Dot P0 WS2) ────────────────────────────────────────
// Crew and friend invites are shareable URLs, not just codes:
//   /invite/crew/:code    → crew landing (preview + JOIN, 50◆ terms stated)
//   /invite/friend/:code  → friend landing (preview + send request)
// Table invites keep their existing /join/:code route. Codes are normalized
// the same way the server does (trim + uppercase) so a pasted lowercase link
// still resolves. The code itself is never sent to analytics.

export type InviteKind = "crew" | "friend";

export function normalizeInviteCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase();
}

/** Crew codes are exactly 6 chars; friend (referral) codes are 4–16. */
export function isPlausibleInviteCode(kind: InviteKind, code: string): boolean {
  if (!/^[A-Z0-9]+$/.test(code)) return false;
  return kind === "crew" ? code.length === 6 : code.length >= 4 && code.length <= 16;
}

export function invitePath(kind: InviteKind, code: string): string {
  return `/invite/${kind}/${encodeURIComponent(normalizeInviteCode(code))}`;
}

export function inviteUrl(kind: InviteKind, code: string, origin: string): string {
  return `${origin.replace(/\/+$/, "")}${invitePath(kind, code)}`;
}

/** Parse an invite pathname back into kind + code; null for anything else. */
export function parseInvitePath(pathname: string): { kind: InviteKind; code: string } | null {
  const match = /^\/invite\/(crew|friend)\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let code: string;
  try {
    code = normalizeInviteCode(decodeURIComponent(match[2]));
  } catch {
    return null;
  }
  if (!code) return null;
  return { kind: match[1] as InviteKind, code };
}
