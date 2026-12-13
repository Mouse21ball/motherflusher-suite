// P1 fix 13 — Pub/Sub messageId dedupe.
import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "events";
import { readFileSync } from "fs";
import { resolve } from "path";
import { pubsubDedupe, pubsubMessageId } from "../server/middleware/pubsubDedupe";

function memStore() {
  const seen = new Set<string>();
  return {
    seen,
    isPubSubMessageProcessed: vi.fn(async (id: string) => seen.has(id)),
    markPubSubMessageProcessed: vi.fn(async (id: string) => { seen.add(id); }),
  };
}
function fakeRes() {
  const res: any = new EventEmitter();
  res.statusCode = 200;
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn(() => { res.emit("finish"); return res; });
  return res;
}
const body = (id?: string) => ({ message: { data: "e30=", ...(id ? { messageId: id } : {}) } });
const flush = () => new Promise(r => setTimeout(r, 0));

describe("P1 fix 13 — Pub/Sub messageId dedupe", () => {
  it("reads messageId and message_id", () => {
    expect(pubsubMessageId(body("123"))).toBe("123");
    expect(pubsubMessageId({ message: { message_id: "456" } })).toBe("456");
    expect(pubsubMessageId({})).toBeNull();
  });

  it("first delivery is processed and recorded on 2xx; redelivery is ACKed without processing", async () => {
    const store = memStore(); const mw = pubsubDedupe(store, "play");
    const res1 = fakeRes(); const next1 = vi.fn(() => res1.status(200).json({}));
    await mw({ body: body("m1") } as any, res1, next1); await flush();
    expect(next1).toHaveBeenCalledOnce();
    expect(store.seen.has("m1")).toBe(true);

    const res2 = fakeRes(); const next2 = vi.fn();
    await mw({ body: body("m1") } as any, res2, next2);
    expect(next2).not.toHaveBeenCalled();
    expect(res2.json).toHaveBeenCalledWith({ received: true, duplicate: true });
  });

  it("a failed attempt (5xx) is not recorded, so the retry is processed", async () => {
    const store = memStore(); const mw = pubsubDedupe(store, "play");
    const res = fakeRes(); await mw({ body: body("m2") } as any, res, () => res.status(500).json({}));
    await flush();
    expect(store.seen.has("m2")).toBe(false);
  });

  it("a dedupe-store outage never blocks processing", async () => {
    const store = memStore(); store.isPubSubMessageProcessed.mockRejectedValueOnce(new Error("db down"));
    const next = vi.fn(); await pubsubDedupe(store, "play")({ body: body("m3") } as any, fakeRes(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("all three Pub/Sub routes run the dedupe after the JWT check", () => {
    const routes = readFileSync(resolve(__dirname, "../server/routes.ts"), "utf8");
    for (const [path, auth, sub] of [["play-webhook", "verifyPlayWebhook", "play"], ["refund-webhook", "verifyRefundWebhook", "refund"], ["subscription-webhook", "verifySubscriptionWebhook", "subscription"]]) {
      expect(routes).toContain(`"/api/billing/${path}", ${auth}, pubsubDedupe(storage, "${sub}")`);
    }
  });
});
