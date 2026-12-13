// ─── Analytics ingest policy (P1 fix 19) ─────────────────────────────────────

import { rateLimit } from "express-rate-limit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_ANALYTICS_PROPERTIES_BYTES = 4096;

/** 120 events per minute per IP. Over the limit → 204 (dropped quietly). */
export const analyticsRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => { res.status(204).end(); },
});

/**
 * A valid session decides who the event belongs to (the body's playerId is
 * ignored). Without one, the event is accepted only for a well-formed player id
 * and is flagged `_unauthenticated` so reports can exclude it. Oversized
 * property bags are dropped.
 */
export function analyticsAttribution(
  bodyPlayerId: string,
  sessionPlayerId: string | undefined,
  properties: Record<string, unknown> | null | undefined,
): { accept: boolean; playerId: string; properties: Record<string, unknown> | null } {
  const props = properties ?? null;
  if (props && JSON.stringify(props).length > MAX_ANALYTICS_PROPERTIES_BYTES) {
    return { accept: false, playerId: bodyPlayerId, properties: null };
  }
  if (sessionPlayerId) return { accept: true, playerId: sessionPlayerId, properties: props };
  if (!UUID_RE.test(bodyPlayerId)) return { accept: false, playerId: bodyPlayerId, properties: null };
  return { accept: true, playerId: bodyPlayerId, properties: { ...(props ?? {}), _unauthenticated: true } };
}
