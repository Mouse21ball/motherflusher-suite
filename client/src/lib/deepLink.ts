// ─── Guest deep links + ambassador ref attribution ────────────────────────
// Post links land a brand-new visitor straight at a table:
//   /?play=badugi            → seat at a Badugi table (guest, no sign-up)
//   /?play=flushed-up        → Flushed Up   (aliases: flushed, flushedup)
//   /?play=box-chevy         → Box Chevy    (alias: boxchevy)
//   /?play=lady-luck         → Lady Luck    (alias: ladyluck)
//   /?play=badugi&ref=CODE   → same, with ambassador attribution
// The 18+ attestation still runs first (WelcomeGate); only the name/sign-up
// wall is skipped for a valid play intent. Invalid/missing play = normal Home.
//
// Ref codes are first-touch: captured on first load, persisted, sent with
// guest bootstrap + analytics. This is separate from the signup referral
// code (referralAttribution.ts, 6–16 uppercase, rewards) — ambassador codes
// are free-form slugs like "webgames" or "cookout-spades".

export type PlayModeId = 'badugi' | 'flushed_up' | 'box_chevy' | 'lady_luck';

export const PLAY_MODE_PATH: Record<PlayModeId, string> = {
  badugi: '/badugi',
  flushed_up: '/flushedup',
  box_chevy: '/box-chevy',
  lady_luck: '/ladyluck',
};

const PLAY_ALIASES: Record<string, PlayModeId> = {
  badugi: 'badugi',
  flushed: 'flushed_up',
  flushedup: 'flushed_up',
  flushed_up: 'flushed_up',
  'flushed-up': 'flushed_up',
  boxchevy: 'box_chevy',
  box_chevy: 'box_chevy',
  'box-chevy': 'box_chevy',
  ladyluck: 'lady_luck',
  lady_luck: 'lady_luck',
  'lady-luck': 'lady_luck',
};

/** Parse ?play= from a query string; null when absent or not a real mode. */
export function parsePlayMode(search: string): PlayModeId | null {
  const raw = new URLSearchParams(search).get('play');
  if (!raw) return null;
  return PLAY_ALIASES[raw.trim().toLowerCase()] ?? null;
}

/** True when a play param is present but doesn't name a real mode. */
export function hasInvalidPlayParam(search: string): boolean {
  const raw = new URLSearchParams(search).get('play');
  return raw !== null && raw.trim() !== '' && parsePlayMode(search) === null;
}

// ── Ref attribution (first-touch) ────────────────────────────────────────────

export const REF_CODE_KEY = 'cgp_ref_code';

interface RefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): RefStorage | null {
  try { return localStorage; } catch { return null; }
}

/** Ambassador slug: 2–32 chars, lowercase alnum with -/_ inside. */
export function normalizeRefCode(value: string | null | undefined): string | null {
  const code = value?.trim().toLowerCase() ?? '';
  return /^[a-z0-9][a-z0-9_-]{1,31}$/.test(code) ? code : null;
}

/**
 * Capture ?ref= on load. First-touch wins: an existing stored code is never
 * overwritten, so the ambassador who brought the player keeps the credit.
 * Returns the stored code (new or pre-existing), or null.
 */
export function captureRefCode(
  search: string = typeof window !== 'undefined' ? window.location.search : '',
  storage: RefStorage | null = defaultStorage(),
): string | null {
  if (!storage) return null;
  const existing = normalizeRefCode(storage.getItem(REF_CODE_KEY));
  if (existing) return existing;
  const code = normalizeRefCode(new URLSearchParams(search).get('ref'));
  if (!code) return null;
  try { storage.setItem(REF_CODE_KEY, code); } catch { return null; }
  return code;
}

export function getRefCode(storage: RefStorage | null = defaultStorage()): string | null {
  if (!storage) return null;
  try { return normalizeRefCode(storage.getItem(REF_CODE_KEY)); } catch { return null; }
}

// ── Play intent (consume once per page load) ─────────────────────────────────
// Home consumes the intent after age gate + guest bootstrap. Module-level
// flag + stripping ?play= from the URL means refresh/back never re-seats.

let playIntentConsumed = false;

export function peekPlayMode(): PlayModeId | null {
  if (typeof window === 'undefined' || playIntentConsumed) return null;
  return parsePlayMode(window.location.search);
}

export function consumePlayMode(): PlayModeId | null {
  const mode = peekPlayMode();
  if (!mode) return null;
  playIntentConsumed = true;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('play');
    window.history.replaceState(null, '', url.toString());
  } catch {}
  return mode;
}

/** Test hook: reset the once-per-load guard. */
export function resetPlayIntentForTests(): void {
  playIntentConsumed = false;
}
