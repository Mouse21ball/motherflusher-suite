import { PlayerStats } from './poker/types';

// ─── Storage keys ────────────────────────────────────────────────────────────
const CHIPS_KEY    = 'poker_table_chips';
const HISTORY_KEY  = 'poker_table_history';
const IDENTITY_KEY = 'poker_table_identity';
const MAX_HISTORY  = 100;
const DEFAULT_CHIPS = 1000;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface HandRecord {
  id: string;
  mode: string;
  modeName: string;
  timestamp: number;
  potSize: number;
  chipsBefore: number;
  chipsAfter: number;
  chipChange: number;
  result: 'win' | 'loss' | 'push' | 'rollover' | 'folded';
  summary: string;
  isRollover: boolean;
}

// Stable identity for a player. Created once, persisted in localStorage.
// The `id` field is the canonical player identifier — used by analytics,
// table sessions, and future server-side player records.
export interface PlayerIdentity {
  id: string;          // stable UUID — canonical across all sessions
  name: string;        // display name
  avatarSeed: string;  // deterministic seed for avatar initials / color generation
  createdAt: number;   // unix ms — when identity was first created
  avatarId?: string | null; // selected avatar preset; null/undefined → use initials
  guestSecret?: string | null; // GUEST-AUTH FIX: server-issued proof this device owns the guest; the ID alone proves nothing
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Matches the server's guest-init validation (z.string().uuid()): the
// canonical hyphenated UUID shape, any version, case-insensitive.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidValue(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Profile-id generator: randomUUID where available, RFC 4122 v4 from
 *  getRandomValues otherwise (older WebViews / insecure contexts). The id
 *  is not a secret — the guest secret is — so the Math.random last resort
 *  only has to be unique, not unguessable. */
export function generateProfileId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Pure decision: the identity to persist after the server reported
 *  `unknownId` has no profile, or null when nothing may change. Replaces
 *  ONLY when the stored id is still exactly that id AND is non-UUID —
 *  never a UUID, never an id the server didn't name. */
export function planLegacyIdReplacement(
  current: PlayerIdentity | null,
  unknownId: string,
  gen: () => string = generateProfileId,
): PlayerIdentity | null {
  if (!current || current.id !== unknownId || isUuidValue(current.id)) return null;
  return { ...current, id: gen() };
}

/** Apply planLegacyIdReplacement to the stored identity (compare-and-swap).
 *  Call only on a server LEGACY_ID_UNKNOWN answer. Name, avatarSeed and all
 *  other fields are kept. Returns true when the id was replaced. */
export function replaceUnknownLegacyIdentity(unknownId: string): boolean {
  const current = safeRead<PlayerIdentity>(IDENTITY_KEY) ?? _memoryIdentity;
  const next = planLegacyIdReplacement(current ?? null, unknownId);
  if (!next) return false;
  _memoryIdentity = next;
  safePersist(IDENTITY_KEY, next);
  return true;
}

// In-memory fallback for environments where localStorage is unavailable (e.g.
// iOS Safari private browsing, which throws on localStorage.setItem with quota=0).
// Survives SPA navigations within the same page load.
let _memoryIdentity: PlayerIdentity | null = null;
let newlyCreatedIdentity = false;

function safePersist(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function safeRead<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function readChipsMap(): Record<string, number> {
  return safeRead<Record<string, number>>(CHIPS_KEY) ?? {};
}

// ─── Player Identity ──────────────────────────────────────────────────────────

// Returns the existing identity, or creates one from the legacy name key.
// Migrates the old `poker_table_player_name` and `poker_table_analytics_id`
// into a single identity object on first call.
//
// Memory fallback: if localStorage is unavailable (iOS Safari private browsing),
// we keep the identity in a module-level variable so the same UUID is returned
// for the entire page session rather than creating a new UUID on every call.
export function ensurePlayerIdentity(): PlayerIdentity {
  // 1. Try localStorage
  const existing = safeRead<PlayerIdentity>(IDENTITY_KEY);
  if (existing && existing.id && existing.name) {
    // A stored id is NEVER rewritten here, UUID or not: production has
    // legacy profiles under non-UUID TEXT ids, and only the server can tell
    // a legacy id from a poisoned one. A non-UUID id that the server answers
    // with LEGACY_ID_UNKNOWN is replaced by replaceUnknownLegacyIdentity().
    _memoryIdentity = existing; // keep memory in sync
    return existing;
  }

  // 2. Fall back to in-memory (localStorage unavailable)
  if (_memoryIdentity && _memoryIdentity.id && _memoryIdentity.name) {
    return _memoryIdentity;
  }

  // 3. Create a new identity (first ever visit or storage cleared)
  let legacyName = 'Player';
  const newId = generateProfileId();
  let legacyId: string = newId;
  let migratedIdentity = false;
  try {
    migratedIdentity = localStorage.getItem('poker_table_player_name') !== null
      || localStorage.getItem('poker_table_analytics_id') !== null;
    legacyName = localStorage.getItem('poker_table_player_name') ?? 'Player';
    legacyId   = localStorage.getItem('poker_table_analytics_id') ?? newId;
  } catch {}

  // Adopt the legacy analytics ID verbatim: legacy profiles were created
  // under it, so discarding it client-side could orphan one. A value with
  // no profile behind it is resolved by the server (LEGACY_ID_UNKNOWN) and
  // replaced then, via replaceUnknownLegacyIdentity().
  const identity: PlayerIdentity = {
    id: legacyId,
    name: legacyName,
    avatarSeed: legacyId.slice(0, 8),
    createdAt: Date.now(),
  };

  _memoryIdentity = identity;
  newlyCreatedIdentity = !migratedIdentity;
  safePersist(IDENTITY_KEY, identity);
  return identity;
}

export function getPlayerIdentity(): PlayerIdentity | null {
  return safeRead<PlayerIdentity>(IDENTITY_KEY) ?? _memoryIdentity;
}

// Consume the creation signal even when a profile consumer initialized identity
// before App's analytics effect. Existing/migrated identities are not installs.
export function consumeNewIdentityForAnalytics(): boolean {
  const created = newlyCreatedIdentity;
  newlyCreatedIdentity = false;
  return created;
}

export function savePlayerIdentity(identity: PlayerIdentity): void {
  _memoryIdentity = identity; // always update memory copy
  safePersist(IDENTITY_KEY, identity);
  // Keep legacy name key in sync for any code that still reads it directly
  try { localStorage.setItem('poker_table_player_name', identity.name); } catch {}
}

/** Store the guest secret the server issues (guest-init or /api/auth/me). Never overwrite one with nothing. */
export function saveGuestSecret(secret: string | null | undefined): void {
  if (!secret) return;
  const identity = ensurePlayerIdentity();
  if (identity.guestSecret === secret) return;
  savePlayerIdentity({ ...identity, guestSecret: secret });
}

export function updatePlayerName(name: string): void {
  const identity = ensurePlayerIdentity();
  savePlayerIdentity({ ...identity, name });
}

/**
 * P4 — resolve the name the HUD should actually show.
 *
 * Root of the "Player" HUD bug: the server profile is guest-init'd with
 * whatever the local identity is called at first load — the generic
 * default 'Player' — BEFORE the player picks a handle at the welcome
 * gate. Every name-changing path (guest pick, register, login, Profile
 * rename) writes the real handle into the LOCAL identity, so the local
 * identity is the freshest source; the server displayName is the
 * fallback (it catches renames synced from another device pre-login).
 * A generic 'Player' from either source must never outrank a real
 * handle from the other. If no real handle exists anywhere: guests
 * read 'Guest'; a signed-in account keeps 'Player' only in the
 * unreachable case where no name was ever recorded — we never invent
 * a handle.
 */
export function resolvePlayerDisplayName(opts: {
  identityName?: string | null;
  serverDisplayName?: string | null;
  hasAuth?: boolean | null;
}): string {
  const usable = (n?: string | null): string | null => {
    const t = n?.trim();
    return t && t.toLowerCase() !== 'player' ? t : null;
  };
  return (
    usable(opts.identityName) ??
    usable(opts.serverDisplayName) ??
    (opts.hasAuth ? 'Player' : 'Guest')
  );
}

// Legacy shims — kept so existing callers don't break
export function getPlayerName(): string | null {
  const identity = getPlayerIdentity();
  if (identity) return identity.name;
  try { return localStorage.getItem('poker_table_player_name'); } catch { return null; }
}

export function setPlayerName(name: string): void {
  updatePlayerName(name);
}

// ─── Chips ────────────────────────────────────────────────────────────────────

export function getChips(modeId: string): number {
  const map = readChipsMap();
  return Math.max(0, map[modeId] ?? DEFAULT_CHIPS);
}

export function saveChips(modeId: string, chips: number): void {
  const map = readChipsMap();
  map[modeId] = Math.max(0, chips);
  safePersist(CHIPS_KEY, map);
}

// ─── Session start chips ──────────────────────────────────────────────────────
// Captures the chip balance at the start of each calendar day so the home
// screen can show "Session: +$X / -$X" rather than lifetime net.
const SESSION_START_KEY = 'cgp_session_start';

export function getSessionStartChips(): number | null {
  try {
    const raw = localStorage.getItem(SESSION_START_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { chips: number; date: string };
    const today = new Date().toISOString().slice(0, 10);
    if (parsed.date !== today) return null;
    return parsed.chips;
  } catch { return null; }
}

export function saveSessionStartChips(chips: number): void {
  try {
    const date = new Date().toISOString().slice(0, 10);
    localStorage.setItem(SESSION_START_KEY, JSON.stringify({ chips, date }));
  } catch {}
}

export function getAllChips(): Record<string, number> {
  return readChipsMap();
}

export function resetChips(modeId: string): void {
  const map = readChipsMap();
  map[modeId] = DEFAULT_CHIPS;
  safePersist(CHIPS_KEY, map);
}

// ─── Hand History ─────────────────────────────────────────────────────────────

export function getHandHistory(modeId?: string): HandRecord[] {
  const all = safeRead<HandRecord[]>(HISTORY_KEY) ?? [];
  if (modeId) return all.filter(h => h.mode === modeId);
  return all;
}

export function addHandRecord(record: HandRecord): void {
  const all = getHandHistory();
  all.unshift(record);
  if (all.length > MAX_HISTORY) all.length = MAX_HISTORY;
  safePersist(HISTORY_KEY, all);
}

// ─── Stats Aggregation ────────────────────────────────────────────────────────

// Computes PlayerStats from the stored HandRecord history.
// Pure derivation — no stored state, recomputed on demand.
export function getPlayerStats(modeId?: string): PlayerStats {
  const records = getHandHistory(modeId);

  const byMode: PlayerStats['byMode'] = {};
  let wins = 0, losses = 0, pushes = 0;
  let biggestWin = 0, biggestLoss = 0, totalChipChange = 0;
  let streak = 0, streakType: PlayerStats['streakType'] = 'none';

  for (const r of records) {
    // per-mode tracking
    if (!byMode[r.mode]) byMode[r.mode] = { played: 0, wins: 0, chipChange: 0 };
    byMode[r.mode].played++;
    byMode[r.mode].chipChange += r.chipChange;

    if (r.result === 'win') {
      wins++;
      byMode[r.mode].wins++;
      if (r.chipChange > biggestWin) biggestWin = r.chipChange;
    } else if (r.result === 'loss' || r.result === 'folded') {
      losses++;
      if (r.chipChange < biggestLoss) biggestLoss = r.chipChange;
    } else if (r.result === 'push') {
      pushes++;
    }
    totalChipChange += r.chipChange;
  }

  // streak: iterate from most recent (records are newest-first)
  if (records.length > 0) {
    const first = records[0].result;
    streakType = first === 'win' ? 'win' : first === 'loss' || first === 'folded' ? 'loss' : 'none';
    if (streakType !== 'none') {
      for (const r of records) {
        const isMatch = streakType === 'win'
          ? r.result === 'win'
          : r.result === 'loss' || r.result === 'folded';
        if (isMatch) streak++;
        else break;
      }
    }
  }

  const handsPlayed = records.length;
  const winRate = handsPlayed > 0 ? Math.round((wins / handsPlayed) * 100) : 0;

  return {
    handsPlayed,
    wins,
    losses,
    pushes,
    winRate,
    biggestWin,
    biggestLoss,
    currentStreak: streak,
    streakType,
    totalChipChange,
    byMode,
  };
}

// ─── Avatar Utilities ─────────────────────────────────────────────────────────
// Pure functions — no state, no side effects. Used wherever avatar initials
// or a deterministic avatar color is needed.

// Returns up to 2 uppercase initials from a display name.
// "Alice" → "AL", "Bob Chen" → "BC", "" → "??"
export function getAvatarInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '??';
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

// Returns a deterministic hex color from an avatar seed string.
// The same seed always produces the same color.
const AVATAR_PALETTE = [
  '#C9A227', // gold
  '#7B61FF', // violet
  '#3B82F6', // blue
  '#10B981', // emerald
  '#F59E0B', // amber
  '#EF4444', // red
  '#8B5CF6', // purple
  '#06B6D4', // cyan
  '#EC4899', // pink
  '#84CC16', // lime
];

export function getAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) & 0x7fffffff;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

// Maps a free preset avatarId (e.g. 'bear') to its image src.
// Premium cosmetic avatars (equippedAvatarId) use /cosmetics/avatars/<id>.png
// and are NOT handled here — callers should check equippedAvatarId first.
const FREE_AVATAR_SRCS: Record<string, string> = {
  bear:    '/emote-bear-celebrating.webp',
  bulldog: '/emote-bulldog-cigar.webp',
  cat:     '/emote-cat-thinking.webp',
  fox:     '/emote-fox-smug.webp',
  gorilla: '/emote-gorilla-angry.webp',
  wolf:    '/emote-wolf-tilted.webp',
};

// Resolves the display avatar src for a player.
//   equippedAvatarId — premium cosmetic (takes priority)
//   avatarId         — free preset selection
// Returns null if neither is set (caller should render initials).
export function resolveAvatarSrc(
  equippedAvatarId: string | null | undefined,
  avatarId:         string | null | undefined,
): string | null {
  if (equippedAvatarId) {
    // DB IDs have an `avatar_` prefix (e.g. "avatar_king") that does NOT appear
    // in the filename (e.g. "king.png"). Strip it before building the path.
    const filename = equippedAvatarId.replace(/^avatar_/, '').replace(/_/g, '-');
    return `/cosmetics/avatars/${filename}.png`;
  }
  if (avatarId) {
    return FREE_AVATAR_SRCS[avatarId] ?? null;
  }
  return null;
}

// ─── Full Reset ───────────────────────────────────────────────────────────────

export function resetAllData(): void {
  try {
    localStorage.removeItem(CHIPS_KEY);
    localStorage.removeItem(HISTORY_KEY);
  } catch {}
}
