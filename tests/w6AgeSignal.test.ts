// Wave 6 — platform age signals for native 1.11 (@capgo/capacitor-age-range).
// Minor → hard block before any account/profile/practice; adult → proceed;
// web / no plugin / declined / error / timeout → the existing self-attestation.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AGE_SIGNAL_KEY, MINOR_RECHECK_MS, UNKNOWN_RECHECK_MS,
  __ageSignalTestHooks, agePlatform, classifyAgeRange, initialAgeDecision, readCachedAgeSignal, resolveAgeDecision,
  type AgeRangeResultLike,
} from "../client/src/lib/ageSignal";

const ROOT = resolve(__dirname, "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};

let calls: Array<{ ageGates?: number[] }> = [];
let loads = 0;
let answer: () => Promise<AgeRangeResultLike> = async () => ({ status: "NOT_AVAILABLE" });

function device(platform: "ios" | "android" | "web", opts: { plugin?: boolean; headers?: boolean } = {}) {
  const { plugin = true, headers = true } = opts;
  (globalThis as any).window = {
    Capacitor: {
      isNativePlatform: () => platform !== "web",
      getPlatform: () => platform,
      ...(headers ? { PluginHeaders: [{ name: "SecureStorage" }, ...(plugin ? [{ name: "AgeRange" }] : [])] } : {}),
    },
  };
}

beforeEach(() => {
  store.clear();
  calls = [];
  loads = 0;
  answer = async () => ({ status: "NOT_AVAILABLE" });
  __ageSignalTestHooks({
    load: async () => {
      loads++;
      return { AgeRange: { requestAgeRange: async (o?: { ageGates?: number[] }) => { calls.push(o ?? {}); return answer(); } } };
    },
    boundsMs: { android: 10_000, ios: 600_000 },
  });
});

describe("Wave 6 — classifying the platform answer", () => {
  it.each([
    [{ status: "SHARING", ageUpper: 12 }, "minor", "0-12"],
    [{ status: "SHARING", ageLower: 13, ageUpper: 15 }, "minor", "13-15"],
    [{ status: "SHARING", ageLower: 16, ageUpper: 17 }, "minor", "16-17"],
    [{ status: "SHARING", ageLower: 18 }, "adult", "18+"],
    [{ status: "SHARING", ageLower: 21, ageUpper: 99 }, "adult", "21-99"],
    [{ status: "SHARING", androidUserStatus: "SUPERVISED" }, "minor", null],
    [{ status: "SHARING", androidUserStatus: "SUPERVISED_APPROVAL_DENIED" }, "minor", null],
    [{ status: "SHARING", androidUserStatus: "VERIFIED" }, "unknown", null],
    [{ status: "SHARING" }, "unknown", null],
    [{ status: "DECLINED_SHARING" }, "unknown", null],
    [{ status: "NOT_AVAILABLE" }, "unknown", null],
    [{ status: "ERROR", ageUpper: 12 }, "unknown", null],
  ] as const)("%j → %s", (r, verdict, bracket) => {
    expect(classifyAgeRange(r as AgeRangeResultLike)).toEqual({ verdict, bracket });
  });
});

describe("Wave 6 — which devices are asked", () => {
  it("web: unknown at once, plugin never loaded", async () => {
    device("web");
    expect(initialAgeDecision()).toEqual({ verdict: "unknown", block: false });
    expect(await resolveAgeDecision()).toEqual({ verdict: "unknown", block: false });
    expect(loads).toBe(0);
    expect(store.size).toBe(0);
  });

  it("native binary without the plugin (1.10, or not synced): never called — it would hang", async () => {
    device("ios", { plugin: false });
    expect(agePlatform()).toBeNull();
    expect(await resolveAgeDecision()).toEqual({ verdict: "unknown", block: false });
    device("android", { headers: false });
    expect(await resolveAgeDecision()).toEqual({ verdict: "unknown", block: false });
    expect(loads).toBe(0);
  });

  it("native 1.11 first launch: asks once with gates 13/16/18", async () => {
    device("ios");
    expect(initialAgeDecision()).toBeNull();           // must wait for the OS
    answer = async () => ({ status: "SHARING", ageLower: 18, declarationSource: "SELF_DECLARED" });
    expect(await resolveAgeDecision()).toEqual({ verdict: "adult", block: false });
    expect(calls).toEqual([{ ageGates: [13, 16, 18] }]);
  });

  it("concurrent callers share one request", async () => {
    device("android");
    answer = async () => ({ status: "SHARING", ageLower: 18 });
    await Promise.all([resolveAgeDecision(), resolveAgeDecision(), resolveAgeDecision()]);
    expect(calls.length).toBe(1);
  });
});

describe("Wave 6 — verdicts", () => {
  it("under 18: blocked, and the cache holds only verdict, bracket, source, platform, time", async () => {
    device("ios");
    answer = async () => ({ status: "SHARING", ageLower: 16, ageUpper: 17, declarationSource: "GUARDIAN_DECLARED" });
    expect(await resolveAgeDecision()).toEqual({ verdict: "minor", block: true });
    const raw = JSON.parse(store.get(AGE_SIGNAL_KEY)!);
    expect(Object.keys(raw).sort()).toEqual(["bracket", "checkedAt", "declaration", "platform", "v", "verdict"]);
    expect(raw).toMatchObject({ v: 1, verdict: "minor", bracket: "16-17", declaration: "GUARDIAN_DECLARED", platform: "ios" });
    expect(store.size).toBe(1);
  });

  it("18+: proceeds and is never asked again", async () => {
    device("android");
    answer = async () => ({ status: "SHARING", ageLower: 18, declarationSource: "VERIFIED", installId: "x" } as any);
    await resolveAgeDecision();
    expect(JSON.stringify(readCachedAgeSignal())).not.toContain("installId");
    expect(initialAgeDecision(Date.now() + 5 * 365 * 86_400_000)).toEqual({ verdict: "adult", block: false });
    await resolveAgeDecision();
    expect(calls.length).toBe(1);
  });

  it.each([
    ["declined", async () => ({ status: "DECLINED_SHARING" })],
    ["not available (iOS < 26.2)", async () => ({ status: "NOT_AVAILABLE" })],
    ["error", async () => ({ status: "ERROR" })],
    ["plugin throws", async () => { throw new Error("UNIMPLEMENTED"); }],
  ] as const)("%s: self-attestation fallback, re-asked after a week", async (_n, a) => {
    device("ios");
    answer = a as any;
    expect(await resolveAgeDecision()).toEqual({ verdict: "unknown", block: false });
    expect(initialAgeDecision()).toEqual({ verdict: "unknown", block: false });
    expect(initialAgeDecision(Date.now() + UNKNOWN_RECHECK_MS + 1000)).toBeNull();
  });

  it("a platform call that never answers times out to the fallback", async () => {
    device("android");
    __ageSignalTestHooks({ boundsMs: { android: 20 } });
    answer = () => new Promise(() => {});
    expect(await resolveAgeDecision()).toEqual({ verdict: "unknown", block: false });
  });

  it("a plugin module that never loads times out too", async () => {
    device("android");
    __ageSignalTestHooks({ load: () => new Promise(() => {}), boundsMs: { android: 20 } });
    expect(await resolveAgeDecision()).toEqual({ verdict: "unknown", block: false });
  });
});

describe("Wave 6 — a blocked minor stays blocked", () => {
  async function blockedMonthAgo() {
    device("ios");
    answer = async () => ({ status: "SHARING", ageLower: 16, ageUpper: 17 });
    await resolveAgeDecision();
    const c = readCachedAgeSignal()!;
    store.set(AGE_SIGNAL_KEY, JSON.stringify({ ...c, checkedAt: Date.now() - MINOR_RECHECK_MS - 1000 }));
  }

  it("within 30 days: blocked from the cache, no new request", async () => {
    device("ios");
    answer = async () => ({ status: "SHARING", ageUpper: 12 });
    await resolveAgeDecision();
    expect(initialAgeDecision(Date.now() + MINOR_RECHECK_MS - 1000)).toEqual({ verdict: "minor", block: true });
  });

  it.each([
    ["declines", async () => ({ status: "DECLINED_SHARING" })],
    ["errors", async () => ({ status: "ERROR" })],
    ["throws", async () => { throw new Error("x"); }],
  ] as const)("re-check after 30 days that %s: still blocked", async (_n, a) => {
    await blockedMonthAgo();
    answer = a as any;
    expect(initialAgeDecision()).toBeNull();
    expect(await resolveAgeDecision()).toEqual({ verdict: "minor", block: true });
    expect(readCachedAgeSignal()!.bracket).toBe("16-17");
  });

  it("re-check after 30 days that says 18+: unblocked", async () => {
    await blockedMonthAgo();
    answer = async () => ({ status: "SHARING", ageLower: 18 });
    expect(await resolveAgeDecision()).toEqual({ verdict: "adult", block: false });
  });

  it("a tampered or foreign cache row is ignored, not trusted", async () => {
    device("android");
    store.set(AGE_SIGNAL_KEY, JSON.stringify({ v: 1, verdict: "adult", platform: "ios", checkedAt: Date.now() }));
    expect(initialAgeDecision()).toBeNull();
    store.set(AGE_SIGNAL_KEY, "{not json");
    expect(initialAgeDecision()).toBeNull();
  });
});

describe("Wave 6 — wiring and privacy pins", () => {
  const lib = read("client/src/lib/ageSignal.ts");
  const code = lib.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

  it("the age module talks to no server, analytics or ads, and stores no birthdate", () => {
    expect(code).not.toMatch(/\bfetch\(|apiFetch|apiUrl|XMLHttpRequest|sendBeacon|WebSocket/);
    expect(code).not.toMatch(/from\s+["'][^"']*(analytics|admob|ads|billing|session)/i);
    expect(code).not.toMatch(/\btrack\(|fire2\(|gtag\(/);
    expect(code).not.toMatch(/birth|dob\b/i);
  });

  it("the plugin is lazily imported and gated on PluginHeaders", () => {
    expect(lib).toMatch(/import\("@capgo\/capacitor-age-range"\)/);
    expect(lib).not.toMatch(/^import[^\n]*@capgo\/capacitor-age-range/m);
    expect(code).toMatch(/PluginHeaders/);
    expect(code).toMatch(/"AgeRange"/);
  });

  it("App decides age before practice, the profile provider and analytics/billing init", () => {
    const app = read("client/src/App.tsx");
    const gate = app.indexOf("if (!ageCleared) return <AgeSignalGate");
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(app.indexOf("if (isBypassRoute) {"));
    expect(gate).toBeLessThan(app.indexOf("<ServerProfileProvider>"));
    expect(app).toMatch(/if \(!isBypassRoute && ageCleared\) initAnalytics\(\)/);
    expect(app).toMatch(/if \(isBypassRoute \|\| !ageCleared\) return;/);
  });

  it("the existing self-attestation in WelcomeGate is untouched", () => {
    const wg = read("client/src/components/WelcomeGate.tsx");
    expect(wg).toContain("const AGE_KEY = 'cgp_age_18_confirmed';");
    expect(wg).toContain("<AgeGate onConfirm=");
  });

  it("the plugin is pinned to exactly 8.2.7 (Capacitor 8 line)", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.dependencies["@capgo/capacitor-age-range"]).toBe("8.2.7");
  });
});
