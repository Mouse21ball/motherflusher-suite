import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { verifyIdToken } = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class { verifyIdToken = verifyIdToken; },
}));

import {
  makePubSubAuthMiddleware,
  checkPubSubClaims,
  parseAllowedServiceAccounts,
} from "../server/middleware/pubsubAuth";

const PUSH_SA = "rtdn-push@cgp-prod.iam.gserviceaccount.com";
const AUD = "https://chainggangpoker.com/api/billing/play-webhook";

function fakeRes() {
  const res: any = {};
  res.status = vi.fn(() => res);
  res.end = vi.fn(() => res);
  return res;
}
function fakeReq(token = "tok") {
  return { headers: { authorization: `Bearer ${token}` }, path: "/api/billing/play-webhook" } as any;
}
function ticket(payload: Record<string, unknown>) {
  return { getPayload: () => payload };
}

describe("P0 fix 1 — Pub/Sub push auth checks the service-account claim", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    verifyIdToken.mockReset();
    process.env.PUBSUB_AUDIENCE_PLAY = AUD;
    process.env.PUBSUB_PUSH_SERVICE_ACCOUNT = PUSH_SA;
  });
  afterEach(() => { process.env = { ...saved }; });

  it("fails closed (503) when PUBSUB_PUSH_SERVICE_ACCOUNT is unset, without verifying", async () => {
    delete process.env.PUBSUB_PUSH_SERVICE_ACCOUNT;
    const res = fakeRes(); const next = vi.fn();
    await makePubSubAuthMiddleware("PUBSUB_AUDIENCE_PLAY")(fakeReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(next).not.toHaveBeenCalled();
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it("rejects a valid Google-signed token minted by some other service account", async () => {
    verifyIdToken.mockResolvedValue(ticket({
      iss: "https://accounts.google.com", email: "attacker@evil-project.iam.gserviceaccount.com", email_verified: true,
    }));
    const res = fakeRes(); const next = vi.fn();
    await makePubSubAuthMiddleware("PUBSUB_AUDIENCE_PLAY")(fakeReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects the right email when email_verified is false", async () => {
    verifyIdToken.mockResolvedValue(ticket({ iss: "https://accounts.google.com", email: PUSH_SA, email_verified: false }));
    const res = fakeRes(); const next = vi.fn();
    await makePubSubAuthMiddleware("PUBSUB_AUDIENCE_PLAY")(fakeReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("accepts the configured push service account and passes the audience through", async () => {
    verifyIdToken.mockResolvedValue(ticket({ iss: "https://accounts.google.com", email: PUSH_SA.toUpperCase(), email_verified: true }));
    const res = fakeRes(); const next = vi.fn();
    await makePubSubAuthMiddleware("PUBSUB_AUDIENCE_PLAY")(fakeReq("abc"), res, next);
    expect(verifyIdToken).toHaveBeenCalledWith({ idToken: "abc", audience: AUD });
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("still returns 401 when signature/audience verification throws", async () => {
    verifyIdToken.mockRejectedValue(new Error("Wrong recipient, payload audience != requiredAudience"));
    const res = fakeRes(); const next = vi.fn();
    await makePubSubAuthMiddleware("PUBSUB_AUDIENCE_PLAY")(fakeReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("pure claim check: issuer, list parsing", () => {
    const allowed = parseAllowedServiceAccounts(` ${PUSH_SA} , second@x.iam.gserviceaccount.com ,`);
    expect(allowed).toEqual([PUSH_SA, "second@x.iam.gserviceaccount.com"]);
    expect(checkPubSubClaims({ iss: "https://evil.example", email: PUSH_SA, email_verified: true }, allowed).ok).toBe(false);
    expect(checkPubSubClaims({ iss: "https://accounts.google.com", email: "second@x.iam.gserviceaccount.com", email_verified: "true" }, allowed).ok).toBe(true);
    expect(checkPubSubClaims(undefined, allowed).ok).toBe(false);
  });
});
