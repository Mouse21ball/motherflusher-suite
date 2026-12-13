// ─── Session token management ─────────────────────────────────────────────────
// The server issues a session token on every login / guest init (via /api/auth/me).
// We attach it as X-Session-Token on every API call.
// Use apiFetch() as a drop-in replacement for fetch() on all authenticated endpoints.
//
// Where the token lives:
//   • Web: localStorage (unchanged). P2 fix 24: with SESSION_COOKIES on, the
//     server answers with a non-secret marker instead of the token and keeps the
//     real token in an HttpOnly cookie; the marker is stored and sent unchanged.
//   • Native (1.11+, P2 fix 24 native): the iOS Keychain / Android Keystore via
//     @aparajita/capacitor-secure-storage, never localStorage. The plugin is
//     async, so the token is hydrated into memory once at launch:
//       - getSessionToken() stays synchronous and reads memory;
//       - sessionReady resolves once hydration finished (App renders after it);
//       - apiFetch() awaits sessionReady itself, so it is always safe.
//     First 1.11 launch migrates a 1.10 token out of localStorage.
//
// iOS Safari private browsing mode throws on localStorage.setItem (quota = 0).
// To survive that, we keep an in-memory fallback.  The fallback is cleared on a
// full page reload but persists across SPA navigations — enough for a play session.

// Lazy: importing the plugin registers it with Capacitor, which breaks web
// pages that stub window.Capacitor (ad harness). Load only on native.
type SecureStorageModule = typeof import("@aparajita/capacitor-secure-storage");
let _secureMod: SecureStorageModule | null = null;
async function secureMod(): Promise<SecureStorageModule> {
  _secureMod ??= await import("@aparajita/capacitor-secure-storage");
  return _secureMod;
}

const SESSION_KEY = "cgp_session_token";

// In-memory copy: the only copy on native after hydration; a fallback on web.
let _memoryToken: string | null = null;

function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const cap = (window as any).Capacitor;
    if (!cap?.isNativePlatform?.()) return false;
    // Only when the native SecureStorage plugin is actually registered
    // (1.11+). A stubbed/older bridge without it must stay on localStorage:
    // calling an unregistered plugin hangs instead of rejecting.
    const headers = cap.PluginHeaders as Array<{ name: string }> | undefined;
    return !headers || headers.some(h => h.name === "SecureStorage");
  } catch { return false; }
}

function readLegacy(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}

function removeLegacy(): void {
  try { localStorage.removeItem(SESSION_KEY); } catch {}
}

// ── Native secure storage ─────────────────────────────────────────────────────

/** true once hydration finished (always true on web). */
let _hydrated = !isNativeApp();
/** Secure storage failed at launch: fall back to the 1.10 behaviour (localStorage). */
let _secureUnavailable = false;
/** Bumped by every set/clear: hydration never overwrites a newer value. */
let _writeSeq = 0;
/** Serializes plugin writes so set → clear → set can never land out of order. */
let _writeChain: Promise<void> = Promise.resolve();

// AfterFirstUnlockThisDeviceOnly: readable for background reconnects once the
// phone has been unlocked after boot; never synced to iCloud or restored onto
// another device from a backup.
let ACCESS: unknown = undefined; // KeychainAccess.afterFirstUnlockThisDeviceOnly, set on plugin load
const NO_SYNC = false;

function queueWrite(op: () => Promise<unknown>): void {
  _writeChain = _writeChain.then(op).then(() => undefined, err => {
    console.warn("[session] secure storage write failed:", err);
  });
}

async function hydrate(): Promise<void> {
  const seqAtStart = _writeSeq;
  try {
    const { SecureStorage, KeychainAccess } = await secureMod();
    ACCESS = KeychainAccess.afterFirstUnlockThisDeviceOnly;
    await SecureStorage.setSynchronize(NO_SYNC);
    let stored: unknown = null;
    try {
      stored = await SecureStorage.get(SESSION_KEY, false, NO_SYNC);
    } catch (err) {
      // e.g. Android data restored from a backup without its Keystore key: the
      // value cannot be decrypted. Treat as signed out and drop the bad entry.
      console.warn("[session] unreadable secure token, discarding:", err);
      await SecureStorage.remove(SESSION_KEY, NO_SYNC).catch(() => false);
    }
    const secureToken = typeof stored === "string" && stored ? stored : null;
    const legacy = readLegacy();

    if (_writeSeq === seqAtStart) {
      // Nothing was set or cleared while we were reading: adopt what is stored.
      _memoryToken = secureToken ?? legacy;
      if (!secureToken && legacy) {
        // First 1.11 launch: move the 1.10 token into the Keychain/Keystore.
        await SecureStorage.set(SESSION_KEY, legacy, false, NO_SYNC, ACCESS as never);
      }
    }
    // Only once the secure copy is written (or superseded) does localStorage lose it.
    if (legacy) removeLegacy();
  } catch (err) {
    // The plugin is missing or broken: keep 1.10 behaviour rather than log out.
    console.warn("[session] secure storage unavailable, using localStorage:", err);
    _secureUnavailable = true;
    if (_writeSeq === seqAtStart && !_memoryToken) _memoryToken = readLegacy();
  } finally {
    _hydrated = true;
  }
}

/** Resolves once the stored session is available to getSessionToken().
 *  Bounded: a plugin that never answers must not hang every apiFetch. */
export const sessionReady: Promise<void> = _hydrated
  ? Promise.resolve()
  : Promise.race([
      hydrate(),
      new Promise<void>(resolve => setTimeout(() => {
        if (!_hydrated) {
          console.warn("[session] secure storage hydration timed out, using localStorage");
          _secureUnavailable = true;
          if (!_memoryToken) _memoryToken = readLegacy();
          _hydrated = true;
        }
        resolve();
      }, 500)),
    ]);

/** Synchronous: has hydration finished (always true on web)? */
export function isSessionReady(): boolean {
  return _hydrated;
}

function secureStorageActive(): boolean {
  return isNativeApp() && !_secureUnavailable;
}

// ── Public API (unchanged signatures) ─────────────────────────────────────────

export function getSessionToken(): string | null {
  if (secureStorageActive()) {
    // Before hydration completes on a first 1.11 launch, the 1.10 token is
    // still in localStorage: serve it so early callers keep working.
    return _memoryToken ?? (_hydrated ? null : readLegacy());
  }
  try {
    const stored = localStorage.getItem(SESSION_KEY);
    if (stored) return stored;
  } catch {}
  return _memoryToken;
}

export function setSessionToken(token: string): void {
  _memoryToken = token; // always set memory copy first
  _writeSeq += 1;
  if (secureStorageActive()) {
    queueWrite(async () => (await secureMod()).SecureStorage.set(SESSION_KEY, token, false, NO_SYNC, ACCESS as never));
    return;
  }
  try { localStorage.setItem(SESSION_KEY, token); } catch {}
}

export function clearSessionToken(): void {
  _memoryToken = null;
  _writeSeq += 1;
  if (secureStorageActive()) {
    queueWrite(async () => (await secureMod()).SecureStorage.remove(SESSION_KEY, NO_SYNC));
    removeLegacy();
    return;
  }
  removeLegacy();
}

/** Drop-in for fetch() — adds X-Session-Token header automatically. */
export async function apiFetch(url: string, options: RequestInit = {}): Promise<Response> { console.log("[dbg] apiFetch", url, _hydrated);
  if (!_hydrated) await Promise.race([sessionReady, new Promise(r => setTimeout(r, 500))]);
  const token = getSessionToken();
  const headers = new Headers(options.headers as HeadersInit | undefined);
  if (token) headers.set("X-Session-Token", token);
  return fetch(url, { ...options, headers });
}

/** Test hook: wait for queued secure-storage writes. */
export function __flushSessionWrites(): Promise<void> {
  return _writeChain;
}
