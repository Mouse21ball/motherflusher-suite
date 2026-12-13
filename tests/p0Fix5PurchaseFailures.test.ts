import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { googleVerifyFailureStatus } from "../server/billing";

describe("P0 fix 5 — Google outages never permanently reject a paid purchase", () => {
  it("only definitive invalid-token answers are permanent", () => {
    expect(googleVerifyFailureStatus({ response: { status: 400 } })).toBe("rejected");
    expect(googleVerifyFailureStatus({ response: { status: 404 } })).toBe("rejected");
    expect(googleVerifyFailureStatus({ response: { status: 410 } })).toBe("rejected");
    expect(googleVerifyFailureStatus({ code: 410 })).toBe("rejected");
  });

  it("quota, server errors, timeouts and our own auth problems stay retryable", () => {
    for (const status of [401, 403, 408, 429, 500, 502, 503, 504]) {
      expect(googleVerifyFailureStatus({ response: { status } })).toBe("failed_retryable");
    }
    expect(googleVerifyFailureStatus(new Error("socket hang up"))).toBe("failed_retryable");
    expect(googleVerifyFailureStatus(undefined)).toBe("failed_retryable");
  });

  const routes = readFileSync(resolve(__dirname, "../server/routes.ts"), "utf8");
  it("every Google consumable verify site uses the classifier", () => {
    expect(routes.match(/googleVerifyFailureStatus\(verifyErr\)/g)?.length).toBe(3);
    expect(routes).not.toMatch(/verifyErr\?\.response \? "rejected"/);
    expect(routes).not.toContain("hasGoogleResponse");
  });

  it("a pending (purchaseState 2) purchase is not marked rejected", () => {
    expect(routes.match(/purchaseState === 1 \? "rejected" : "failed_retryable"/g)?.length).toBe(2);
  });

  it("the boot-time ONE-TIME CLEANUP is gone", () => {
    const index = readFileSync(resolve(__dirname, "../server/index.ts"), "utf8");
    expect(index).not.toContain("ONE-TIME CLEANUP");
    expect(index).not.toMatch(/verificationStatus:\s*"failed_retryable"/);
  });
});
