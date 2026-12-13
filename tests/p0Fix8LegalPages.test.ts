import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { PRIVACY_HTML, TERMS_HTML, SUPPORT_HTML } from "../server/legal/pages";

describe("P0 fix 8 — legal copy matches what the app does", () => {
  it("privacy policy discloses every third party that receives data", () => {
    for (const name of ["Google AdMob", "Firebase Cloud Messaging", "Sentry", "Resend", "Google Play", "Apple App Store"]) {
      expect(PRIVACY_HTML).toContain(name);
    }
    expect(PRIVACY_HTML).not.toContain("We do not share your information with advertisers");
  });

  it("privacy policy describes in-app deletion and what is kept", () => {
    expect(PRIVACY_HTML).toContain("Delete Account");
    expect(PRIVACY_HTML).toMatch(/de-identified/);
    expect(PRIVACY_HTML).toMatch(/does not cancel|Not cancelled automatically/);
  });

  it("terms cover direct chip sales, refunds clawback, subscriptions and guest persistence", () => {
    expect(TERMS_HTML).toContain("buy chip packs directly");
    expect(TERMS_HTML).toMatch(/refunded, reversed or charged back/);
    expect(TERMS_HTML).toContain("then every month of the year");   // P1 fix 10
    // WS2 (D-04): guest progress persists; no page may promise a reset.
    expect(TERMS_HTML).toContain("your progress persists");
    for (const page of [PRIVACY_HTML, TERMS_HTML, SUPPORT_HTML]) {
      expect(page).not.toContain("reset to the starting chip balance every 24 hours");
    }
  });

  it("support page no longer says deletion is email-only within 30 days", () => {
    expect(SUPPORT_HTML).toContain("Delete Account");
    expect(SUPPORT_HTML).not.toContain("within 30 days");
  });

  it("URLs are unchanged and served from the legal module", () => {
    const index = readFileSync(resolve(__dirname, "../server/index.ts"), "utf8");
    for (const route of ["'/privacy'", "'/terms'", "'/support'"]) expect(index).toContain(route);
    expect(index).toContain('from "./legal/pages"');
    expect(index).not.toContain("<h1>Privacy Policy</h1>");
  });
});
