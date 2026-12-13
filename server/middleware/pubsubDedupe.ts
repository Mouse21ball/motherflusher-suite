// ─── Pub/Sub messageId dedupe (P1 fix 13) ────────────────────────────────────
// Runs after the Pub/Sub JWT check. Every handler behind it is already
// idempotent (P0 fixes 2/3, refundConsumablePurchase), so this is defence in
// depth and log hygiene: a redelivered message is acknowledged without being
// processed again. A message is recorded only after its handler answered 2xx,
// so a failed attempt (500 → Pub/Sub retry) is always processed again.

import type { Request, Response, NextFunction, RequestHandler } from "express";

export interface PubSubDedupeStore {
  isPubSubMessageProcessed(messageId: string): Promise<boolean>;
  markPubSubMessageProcessed(messageId: string, subscription: string): Promise<void>;
}

export function pubsubMessageId(body: unknown): string | null {
  const m = (body as any)?.message;
  const id = m?.messageId ?? m?.message_id;
  return typeof id === "string" && id.length > 0 && id.length <= 200 ? id : null;
}

export function pubsubDedupe(store: PubSubDedupeStore, subscription: string): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const messageId = pubsubMessageId(req.body);
    if (!messageId) { next(); return; }
    try {
      if (await store.isPubSubMessageProcessed(messageId)) {
        console.log(`[pubsub] duplicate messageId sub=${subscription} — ACK without processing`);
        res.status(200).json({ received: true, duplicate: true });
        return;
      }
    } catch (err: any) {
      // Dedupe is best-effort; the handlers are idempotent on their own.
      console.warn(`[pubsub] dedupe lookup failed: ${err?.message ?? err}`);
    }
    res.once("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        store.markPubSubMessageProcessed(messageId, subscription)
          .catch(err => console.warn(`[pubsub] dedupe record failed: ${err?.message ?? err}`));
      }
    });
    next();
  };
}
