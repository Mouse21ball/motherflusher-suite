// ─── Google Cloud Pub/Sub JWT verification middleware ────────────────────────
// Google Pub/Sub push subscriptions attach a signed OIDC token in every request:
//   Authorization: Bearer <token>
//
// Audience + issuer alone are NOT proof of origin: any Google service account,
// in any Google Cloud project, can mint a Google-signed ID token for an
// arbitrary audience. The token is only proof that it came from OUR push
// subscription when its `email` claim is the service account that subscription
// is configured to authenticate as, and `email_verified` is true.
// (Pub/Sub → Subscriptions → <sub> → Push → Enable authentication → Service account.)
//
// Required env vars (Replit Secrets) — every one fails CLOSED (503) when missing:
//   PUBSUB_AUDIENCE_PLAY / _REFUND / _SUBSCRIPTION — exact push endpoint URL per route
//   PUBSUB_PUSH_SERVICE_ACCOUNT — the push subscription's service-account email.
//       Comma-separated if different subscriptions use different accounts.
//
// Reference: https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions

import type { Request, Response, NextFunction, RequestHandler } from "express";
import { OAuth2Client } from "google-auth-library";

const client = new OAuth2Client();

export const PUBSUB_SERVICE_ACCOUNT_ENV = "PUBSUB_PUSH_SERVICE_ACCOUNT";

export type PubSubClaimVerdict = { ok: true } | { ok: false; reason: string };

interface PubSubTokenClaims {
  iss?: string;
  email?: string;
  email_verified?: boolean | string;
}

/** Parses PUBSUB_PUSH_SERVICE_ACCOUNT into a lower-cased allow-list. */
export function parseAllowedServiceAccounts(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(s => s.length > 0);
}

/** Pure claim check, exported for tests. Signature + audience are checked by
 *  google-auth-library before this runs. */
export function checkPubSubClaims(
  payload: PubSubTokenClaims | undefined,
  allowedEmails: readonly string[],
): PubSubClaimVerdict {
  if (!payload) return { ok: false, reason: "missing_payload" };
  if (payload.iss !== "https://accounts.google.com") {
    return { ok: false, reason: `unexpected_issuer:${payload.iss}` };
  }
  if (payload.email_verified !== true && payload.email_verified !== "true") {
    return { ok: false, reason: "email_not_verified" };
  }
  const email = (payload.email ?? "").toLowerCase();
  if (!email || !allowedEmails.includes(email)) {
    return { ok: false, reason: "service_account_not_allowed" };
  }
  return { ok: true };
}

export function makePubSubAuthMiddleware(audienceEnvVar: string): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const audience = process.env[audienceEnvVar];
    if (!audience) {
      console.error(
        `[pubsubAuth] ${audienceEnvVar} env var not set — rejecting webhook (fail closed).`,
      );
      res.status(503).end();
      return;
    }

    const allowedEmails = parseAllowedServiceAccounts(process.env[PUBSUB_SERVICE_ACCOUNT_ENV]);
    if (allowedEmails.length === 0) {
      console.error(
        `[pubsubAuth] ${PUBSUB_SERVICE_ACCOUNT_ENV} env var not set — rejecting webhook (fail closed).`,
      );
      res.status(503).end();
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      console.warn(
        `[pubsubAuth] ${new Date().toISOString()} path=${req.path} — missing or malformed Authorization header (401)`,
      );
      res.status(401).end();
      return;
    }

    const token = authHeader.slice(7);
    try {
      const ticket = await client.verifyIdToken({ idToken: token, audience });
      const verdict = checkPubSubClaims(ticket.getPayload() as PubSubTokenClaims | undefined, allowedEmails);
      if (!verdict.ok) {
        console.warn(
          `[pubsubAuth] ${new Date().toISOString()} path=${req.path} — claim check failed: ${verdict.reason} (401)`,
        );
        res.status(401).end();
        return;
      }
      next();
    } catch (err: any) {
      console.warn(
        `[pubsubAuth] ${new Date().toISOString()} path=${req.path} — JWT verification failed: ${err.message} (401)`,
      );
      res.status(401).end();
    }
  };
}
