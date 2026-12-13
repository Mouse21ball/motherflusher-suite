// Wave 3 — native 1.11 keeps the session token in the Keychain/Keystore
// (@aparajita/capacitor-secure-storage); the web keeps today's localStorage path.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const plugin = vi.hoisted(() => {
  const state = {
    store: new Map<string, unknown>(),
    calls: [] as string[],
    failSynchronize: false,
    failGet: false,
    access: [] as unknown[],
    gate: null as null | Promise<void>,
  };
  return { state };
});

vi.mock("@aparajita/capacitor-secure-storage", () => ({
  KeychainAccess: { whenUnlocked: 0, whenUnlockedThisDeviceOnly: 1, afterFirstUnlock: 2, afterFirstUnlockThisDeviceOnly: 3, whenPasscodeSetThisDeviceOnly: 4 },
  SecureStorage: {
    setSynchronize: async (sync: boolean) => {
      plugin.state.calls.push(`setSynchronize:${sync}`);
      if (plugin.state.failSynchronize) throw new Error("plugin not implemented");
    },
    get: async (key: string, _convert?: boolean, sync?: boolean) => {
      plugin.state.calls.push(`get:${key}:${sync}`);
      if (plugin.state.gate) await plugin.state.gate;
      if (plugin.state.failGet) throw new Error("osError: decrypt failed");
      return plugin.state.store.get(key) ?? null;
    },
    set: async (key: string, data: unknown, _convert?: boolean, sync?: boolean, access?: unknown) => {
      plugin.state.calls.push(`set:${key}:${sync}`);
      plugin.state.access.push(access);
      plugin.state.store.set(key, data);
    },
    remove: async (key: string, sync?: boolean) => {
      plugin.state.calls.push(`remove:${key}:${sync}`);
      return plugin.state.store.delete(key);
    },
  },
}));

const KEY = "cgp_session_token";
const local = new Map<string, string>();

function setPlatform(native: boolean) {
  (globalThis as any).window = { Capacitor: { isNativePlatform: () => native } };
}

async function loadSession() {
  vi.resetModules();
  return import("../client/src/lib/session");
}

beforeEach(() => {
  plugin.state.store.clear();
  plugin.state.calls = [];
  plugin.state.access = [];
  plugin.state.failSynchronize = false;
  plugin.state.failGet = false;
  plugin.state.gate = null;
  local.clear();
  (globalThis as any).localStorage = {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v); },
    removeItem: (k: string) => { local.delete(k); },
  };
});

afterEach(() => {
  delete (globalThis as any).window;
});

describe("Wave 3 — web is unchanged", () => {
  it("localStorage as before; the plugin is never touched", async () => {
    setPlatform(false);
    const s = await loadSession();
    expect(s.isSessionReady()).toBe(true);
    s.setSessionToken("web-tok");
    expect(local.get(KEY)).toBe("web-tok");
    expect(s.getSessionToken()).toBe("web-tok");
    s.clearSessionToken();
    expect(s.getSessionToken()).toBeNull();
    expect(plugin.state.calls).toEqual([]);
  });
});

describe("Wave 3 — native secure storage", () => {
  it("first 1.11 launch: the 1.10 token moves to the Keychain and leaves localStorage, with no logout", async () => {
    setPlatform(true);
    local.set(KEY, "legacy-tok");
    const s = await loadSession();
    expect(s.getSessionToken()).toBe("legacy-tok");          // early sync callers still work
    await s.sessionReady;
    expect(s.getSessionToken()).toBe("legacy-tok");
    expect(plugin.state.store.get(KEY)).toBe("legacy-tok");
    expect(local.has(KEY)).toBe(false);
    expect(plugin.state.calls).toContain("setSynchronize:false");   // never iCloud
    expect(plugin.state.access).toEqual([3]);                        // afterFirstUnlockThisDeviceOnly
  });

  it("later launches: the token comes from the Keychain once hydrated; apiFetch waits for it", async () => {
    setPlatform(true);
    plugin.state.store.set(KEY, "secure-tok");
    let release!: () => void;
    plugin.state.gate = new Promise<void>(r => { release = r; });
    const s = await loadSession();
    expect(s.isSessionReady()).toBe(false);
    expect(s.getSessionToken()).toBeNull();
    const sent: Headers[] = [];
    (globalThis as any).fetch = async (_u: string, init: RequestInit) => { sent.push(new Headers(init.headers)); return new Response("{}"); };
    const pending = s.apiFetch("/api/auth/me");
    release();
    await pending;
    expect(sent[0].get("X-Session-Token")).toBe("secure-tok");
    expect(s.getSessionToken()).toBe("secure-tok");
  });

  it("set / clear / set land in order; nothing is written to localStorage", async () => {
    setPlatform(true);
    const s = await loadSession();
    await s.sessionReady;
    s.setSessionToken("a");
    s.clearSessionToken();
    s.setSessionToken("b");
    await s.__flushSessionWrites();
    expect(plugin.state.store.get(KEY)).toBe("b");
    expect(s.getSessionToken()).toBe("b");
    expect(local.has(KEY)).toBe(false);
  });

  it("a login during hydration is never overwritten by the stored or legacy token", async () => {
    setPlatform(true);
    local.set(KEY, "legacy-tok");
    let release!: () => void;
    plugin.state.gate = new Promise<void>(r => { release = r; });
    const s = await loadSession();
    s.setSessionToken("fresh-tok");
    release();
    await s.sessionReady;
    await s.__flushSessionWrites();
    expect(s.getSessionToken()).toBe("fresh-tok");
    expect(plugin.state.store.get(KEY)).toBe("fresh-tok");
    expect(local.has(KEY)).toBe(false);
  });

  it("a broken plugin falls back to 1.10 behaviour instead of logging the player out", async () => {
    setPlatform(true);
    plugin.state.failSynchronize = true;
    local.set(KEY, "legacy-tok");
    const s = await loadSession();
    await s.sessionReady;
    expect(s.getSessionToken()).toBe("legacy-tok");
    expect(local.get(KEY)).toBe("legacy-tok");
    s.setSessionToken("next");
    expect(local.get(KEY)).toBe("next");
  });

  it("an unreadable Keychain/Keystore entry (e.g. restored backup) is discarded: signed out, not stuck", async () => {
    setPlatform(true);
    plugin.state.store.set(KEY, "garbage");
    plugin.state.failGet = true;
    const s = await loadSession();
    await s.sessionReady;
    expect(s.getSessionToken()).toBeNull();
    expect(plugin.state.store.has(KEY)).toBe(false);
  });
});
