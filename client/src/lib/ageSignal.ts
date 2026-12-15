// ─── Platform age signal (native 1.11+, wave 6) ───────────────────────────────
// Asks the OS for the player's age range before anything else happens:
//   • iOS 26.2+: Apple Declared Age Range (system sheet, gates 13/16/18).
//   • Android:   Google Play Age Signals (no UI; returns data only where Play
//                provides it — elsewhere the answer is DECLINED_SHARING).
// Plugin: @capgo/capacitor-age-range 8.2.7, registered as "AgeRange".
//
// Verdicts:
//   minor   → hard block: no play, no account, no profile bootstrap.
//   adult   → proceed.
//   unknown → web, old OS, declined, error, no plugin: the existing
//             self-attestation gate in WelcomeGate, unchanged.
//
// Stored on the device only: verdict, bracket ("16-17", "18+"), declaration
// source, platform, check time. Never a birthdate, never the raw result, never
// sent to the server, analytics or ads — this module imports none of them.
//
// Wave 3 lesson: calling an unregistered native plugin hangs instead of
// rejecting, so the plugin is only loaded when the bridge lists "AgeRange" in
// PluginHeaders, and every call is time-bounded.

export type AgeVerdict = "adult" | "minor" | "unknown";
export type AgePlatform = "ios" | "android";

/** The 8.2.7 result fields this module reads (see the plugin's definitions.d.ts). */
export interface AgeRangeResultLike {
  status: "SHARING" | "DECLINED_SHARING" | "NOT_AVAILABLE" | "ERROR" | string;
  ageLower?: number;
  ageUpper?: number;
  declarationSource?: string;
  androidUserStatus?: string;
}
interface AgeRangeModuleLike {
  AgeRange: { requestAgeRange(options?: { ageGates?: number[] }): Promise<AgeRangeResultLike> };
}

export interface CachedAgeSignal {
  v: 1;
  verdict: AgeVerdict;
  bracket: string | null;
  declaration: string | null;
  platform: AgePlatform;
  checkedAt: number;
}

export interface AgeDecision {
  verdict: AgeVerdict;
  /** true only for a platform-reported minor: render the block screen. */
  block: boolean;
}

export const AGE_GATES = [13, 16, 18] as const;
export const AGE_SIGNAL_KEY = "cgp_age_signal";
const DAY = 24 * 60 * 60 * 1000;
/** A minor is re-checked monthly (they may have turned 18); the block holds meanwhile. */
export const MINOR_RECHECK_MS = 30 * DAY;
/** No signal (declined / unavailable): ask again weekly, not on every launch.
 *  An adult verdict is never re-asked. */
export const UNKNOWN_RECHECK_MS = 7 * DAY;

// Android answers without UI; iOS waits on the person in a system sheet.
let BOUNDS_MS: Record<AgePlatform, number> = { android: 10_000, ios: 10 * 60_000 };

let loadPlugin: () => Promise<AgeRangeModuleLike> =
  () => import("@capgo/capacitor-age-range") as unknown as Promise<AgeRangeModuleLike>;

const UNKNOWN: AgeDecision = { verdict: "unknown", block: false };

// ── Pure classification ──────────────────────────────────────────────────────

const SUPERVISED = new Set(["SUPERVISED", "SUPERVISED_APPROVAL_PENDING", "SUPERVISED_APPROVAL_DENIED"]);

/** Platform result → verdict. Anything short of a clear range is "unknown". */
export function classifyAgeRange(r: AgeRangeResultLike | null | undefined): { verdict: AgeVerdict; bracket: string | null } {
  if (!r || r.status !== "SHARING") return { verdict: "unknown", bracket: null };
  const lower = typeof r.ageLower === "number" ? r.ageLower : null;
  const upper = typeof r.ageUpper === "number" ? r.ageUpper : null;
  const bracket = upper !== null ? `${lower ?? 0}-${upper}` : lower !== null ? `${lower}+` : null;
  if (upper !== null && upper < 18) return { verdict: "minor", bracket };
  if (lower !== null && lower >= 18) return { verdict: "adult", bracket };
  // Google Family Link supervision is a minor's account even without a range.
  if (r.androidUserStatus && SUPERVISED.has(r.androidUserStatus)) return { verdict: "minor", bracket };
  return { verdict: "unknown", bracket };
}

// ── Platform / plugin presence ───────────────────────────────────────────────

/** "ios" | "android" only when this binary ships the AgeRange plugin (1.11+). */
export function agePlatform(): AgePlatform | null {
  try {
    if (typeof window === "undefined") return null;
    const cap = (window as any).Capacitor;
    if (!cap?.isNativePlatform?.()) return null;
    const headers = cap.PluginHeaders as Array<{ name: string }> | undefined;
    // Unlike session.ts, a bridge without PluginHeaders is treated as "absent":
    // the cost of a wrong "absent" here is only today's self-attestation.
    if (!Array.isArray(headers) || !headers.some(h => h?.name === "AgeRange")) return null;
    const platform = cap.getPlatform?.();
    return platform === "ios" || platform === "android" ? platform : null;
  } catch {
    return null;
  }
}

// ── Device cache ─────────────────────────────────────────────────────────────

export function readCachedAgeSignal(): CachedAgeSignal | null {
  try {
    const raw = localStorage.getItem(AGE_SIGNAL_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (c?.v !== 1 || !["adult", "minor", "unknown"].includes(c.verdict) || typeof c.checkedAt !== "number") return null;
    return c as CachedAgeSignal;
  } catch {
    return null;
  }
}

function writeCache(c: CachedAgeSignal): void {
  // Exactly these six fields, whatever the plugin returned.
  const row: CachedAgeSignal = {
    v: 1, verdict: c.verdict, bracket: c.bracket, declaration: c.declaration,
    platform: c.platform, checkedAt: c.checkedAt,
  };
  try { localStorage.setItem(AGE_SIGNAL_KEY, JSON.stringify(row)); } catch {}
}

function isFresh(c: CachedAgeSignal, now: number): boolean {
  if (c.verdict === "adult") return true;
  const ttl = c.verdict === "minor" ? MINOR_RECHECK_MS : UNKNOWN_RECHECK_MS;
  return now - c.checkedAt < ttl && c.checkedAt <= now;
}

function decisionOf(verdict: AgeVerdict): AgeDecision {
  return { verdict, block: verdict === "minor" };
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Synchronous answer when no native request is needed (web, no plugin, fresh
 *  cache); null when the platform must be asked first. Lets the web render
 *  with no loading frame. */
export function initialAgeDecision(now = Date.now()): AgeDecision | null {
  const platform = agePlatform();
  if (!platform) return UNKNOWN;
  const cached = readCachedAgeSignal();
  if (cached && cached.platform === platform && isFresh(cached, now)) return decisionOf(cached.verdict);
  return null;
}

let inflight: Promise<AgeDecision> | null = null;

/** Resolve the age decision, asking the platform when needed. Never rejects. */
export function resolveAgeDecision(): Promise<AgeDecision> {
  const ready = initialAgeDecision();
  if (ready) return Promise.resolve(ready);
  inflight ??= askPlatform().finally(() => { inflight = null; });
  return inflight;
}

async function askPlatform(): Promise<AgeDecision> {
  const platform = agePlatform();
  if (!platform) return UNKNOWN;
  const previous = readCachedAgeSignal();

  // iOS presents a system sheet for this request. Firing it during the
  // first frame — before the bridge view controller is in the window
  // hierarchy — can crash the launch (1.11 build 21, App Review 2.1.0).
  // Wait for the app to be visible and settled before asking.
  if (platform === "ios") await waitForLaunchSettle();

  let result: AgeRangeResultLike | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { AgeRange } = await withBound(loadPlugin(), platform, t => (timer = t));
    clearTimeout(timer);
    result = await withBound(AgeRange.requestAgeRange({ ageGates: [...AGE_GATES] }), platform, t => (timer = t));
  } catch (err) {
    console.warn("[ageSignal] no platform age signal:", err instanceof Error ? err.message : "error");
  } finally {
    clearTimeout(timer);
  }

  let { verdict, bracket } = classifyAgeRange(result);
  // A known minor stays blocked until the platform says adult: declining or an
  // error on a re-check must not lift the block.
  if (previous?.verdict === "minor" && previous.platform === platform && verdict !== "adult") {
    verdict = "minor";
    bracket = bracket ?? previous.bracket;
  }
  writeCache({
    v: 1, verdict, bracket, platform,
    declaration: verdict === "unknown" ? null : (result?.declarationSource ?? previous?.declaration ?? null),
    checkedAt: Date.now(),
  });
  return decisionOf(verdict);
}

function waitForLaunchSettle(): Promise<void> {
  return new Promise(resolve => {
    const done = () => setTimeout(resolve, 1200);
    if (typeof document === "undefined" || document.visibilityState === "visible") done();
    else document.addEventListener("visibilitychange", function h() {
      if (document.visibilityState === "visible") { document.removeEventListener("visibilitychange", h); done(); }
    });
  });
}

function withBound<T>(p: Promise<T>, platform: AgePlatform, onTimer: (t: ReturnType<typeof setTimeout>) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    onTimer(setTimeout(() => reject(new Error("age signal timed out")), BOUNDS_MS[platform]));
    p.then(resolve, reject);
  });
}

/** Test hooks. */
export function __ageSignalTestHooks(o: { load?: () => Promise<AgeRangeModuleLike>; boundsMs?: Partial<Record<AgePlatform, number>> }): void {
  if (o.load) loadPlugin = o.load;
  if (o.boundsMs) BOUNDS_MS = { ...BOUNDS_MS, ...o.boundsMs };
  inflight = null;
}
