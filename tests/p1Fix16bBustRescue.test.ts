// P1 fix 16B — the bust-rescue offer shows the store price (last piece of fix 16).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("P1 fix 16B — bust-rescue offer shows the store price", () => {
  const src = readFileSync(resolve(__dirname, "../client/src/components/game/BustOutModal.tsx"), "utf8");

  it("price and chip count come from the store and the shared catalog", () => {
    expect(src).toContain("BUST_RESCUE_PRODUCT.appleId : BUST_RESCUE_PRODUCT.googleId");
    expect(src).toContain("formatUsdCents(BUST_RESCUE_PRODUCT.priceCents)");
    expect(src).not.toMatch(/\$0\.99/);
    expect(src).not.toMatch(/3,000/);
  });

  it("the App Store product is chosen by the native platform, not the user agent", () => {
    expect(src).not.toContain("navigator.userAgent");
    expect(src.match(/Capacitor\?\.getPlatform\?\.\(\) === "ios"/g)?.length).toBe(2);
  });
});
