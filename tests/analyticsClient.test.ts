import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readAppReleaseInfo } from "../scripts/appReleaseInfo";

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "ios", isNativePlatform: () => true },
}));
vi.mock("../client/src/lib/apiConfig", () => ({ apiUrl: (path: string) => `https://test.invalid${path}` }));

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, String(value)),
    removeItem: (key: string) => data.delete(key),
  };
}
let visibility: (() => void) | undefined;
let doc: { visibilityState: string; addEventListener: ReturnType<typeof vi.fn> };
const fetchMock = vi.fn().mockResolvedValue({});

beforeEach(() => {
  vi.resetModules();
  fetchMock.mockClear();
  visibility = undefined;
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("window", { location: { pathname: "/badugi" }, addEventListener: vi.fn(), gtag: vi.fn() });
  doc = { visibilityState: "visible", addEventListener: vi.fn((name, fn) => { if (name === "visibilitychange") visibility = fn; }) };
  vi.stubGlobal("document", doc);
});
afterEach(() => vi.unstubAllGlobals());
const bodies = () => fetchMock.mock.calls.map(call => JSON.parse(call[1].body));

describe("additive native funnel helper", () => {
  it("captures creation even when a profile consumer initializes identity first", async () => {
    const persistence = await import("../client/src/lib/persistence");
    persistence.ensurePlayerIdentity();
    const { initAnalytics } = await import("../client/src/lib/analytics");
    initAnalytics(); initAnalytics();
    expect(bodies().map(b => b.eventType)).toEqual(["session_start", "app_open"]);
    const release = readAppReleaseInfo(process.cwd()).ios;
    expect(bodies()[1]).toMatchObject({ platform: "ios", appVersion: release.version, properties: { first_open: true, build_number: release.build } });
    expect(bodies()[0]).not.toHaveProperty("properties");
    expect(window.gtag).not.toHaveBeenCalled();
  });
  it("does not label a migrated identity or existing account as a new install", async () => {
    localStorage.setItem("poker_table_player_name", "Existing");
    const { initAnalytics } = await import("../client/src/lib/analytics");
    initAnalytics();
    expect(bodies()[1].properties.first_open).toBe(false);
  });
  it("adds a kept-mode join without replacing legacy mode_play", async () => {
    const { trackModePlay, fire2 } = await import("../client/src/lib/analytics");
    trackModePlay("flushedup");
    fire2("table_joined", { mode: "unsupported" });
    expect(bodies().map(b => b.eventType)).toEqual(["mode_play", "table_joined"]);
    expect(bodies()[1]).toMatchObject({ mode: "flushed_up", properties: { mode: "flushed_up" } });
    expect(fetchMock.mock.calls[1][0]).toBe("https://test.invalid/api/analytics/track");
  });
  it("preserves a session identity bridge when login changes player_id", async () => {
    const { initAnalytics, fire2 } = await import("../client/src/lib/analytics");
    const { savePlayerIdentity } = await import("../client/src/lib/persistence");
    initAnalytics();
    const initial = bodies()[1];
    // The adopted account id is the server's profileId, which is always a
    // UUID (every login/register adoption path stores data.profileId, and
    // the server validates ids as z.string().uuid()). Batch 1.1 repairs a
    // stored NON-UUID id at load — that state is the poisoned legacy
    // migration artifact, not a login — so the fixture must be UUID-shaped
    // to model a login. (Fixture changed from the literal "account-id"
    // for exactly this reason; the bridge assertions are unchanged.)
    const accountId = "9b7e2c41-5a3d-4f6e-8c1a-2d4b6e8f0a1b";
    savePlayerIdentity({ id: accountId, name: "Name", avatarSeed: "seed", createdAt: 0 });
    fire2("signup_completed", { method: "login", name_length: 4 });
    expect(bodies()[2].playerId).toBe(accountId);
    expect(bodies()[2].properties.session_player_id).toBe(initial.playerId);
    expect(bodies()[2].properties.session_id).toBe(initial.properties.session_id);
  });
  it("tracks first home per identity and emits foreground returns with a new session", async () => {
    const { initAnalytics, trackHomeViewed } = await import("../client/src/lib/analytics");
    initAnalytics(); trackHomeViewed(); trackHomeViewed();
    expect(bodies().filter(b => b.eventType === "home_viewed").map(b => b.properties.is_first_home)).toEqual([true, false]);
    const first = bodies()[1].properties.session_id;
    doc.visibilityState = "hidden"; visibility!();
    doc.visibilityState = "visible"; visibility!();
    expect(bodies().at(-1)).toMatchObject({ eventType: "app_open", properties: { first_open: false } });
    expect(bodies().at(-1).properties.session_id).not.toBe(first);
  });
  it("records a native warm return once even if visibility also changes", async () => {
    const { initAnalytics } = await import("../client/src/lib/analytics");
    initAnalytics();
    const pause = doc.addEventListener.mock.calls.find(call => call[0] === "pause")![1];
    const resume = doc.addEventListener.mock.calls.find(call => call[0] === "resume")![1];
    pause();
    resume();
    visibility!();
    resume();
    const opens = bodies().filter(b => b.eventType === "app_open");
    expect(opens).toHaveLength(2);
    expect(opens[1].properties.first_open).toBe(false);
    expect(opens[1].properties.session_id).not.toBe(opens[0].properties.session_id);
    expect(bodies().filter(b => b.eventType === "session_end")).toHaveLength(0);
  });
  it("does not create identities or send first-party events in practice", async () => {
    window.location.pathname = "/practice/badugi";
    const { initAnalytics, fire2, trackHomeViewed } = await import("../client/src/lib/analytics");
    initAnalytics(); fire2("hand_started", { mode: "badugi" }); trackHomeViewed();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem("poker_table_identity")).toBeNull();
  });
});
