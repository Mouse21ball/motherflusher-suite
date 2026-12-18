// ─── useServerProfile ─────────────────────────────────────────────────────────
// Fetches the canonical player profile from the server on mount.
// Returns server-authoritative fields: chipBalance, lifetimeProfit,
// handsPlayed, displayName, email, hasAuth, level, avatarId, cooldowns,
// and equipped cosmetics (equippedAvatarId, equippedFrameId, equippedNameColorId).
//
// While the fetch is loading, `profile` is null and callers can fall back
// to localStorage stats. A FAILED fetch is no longer silent: it surfaces as
// `loadError` (distinct from the 403 guest-proof lock, which WelcomeGate
// handles via the guest_locked flag) so the UI can show a recoverable error
// instead of rendering a fake $0 balance.

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ensurePlayerIdentity, replaceUnknownLegacyIdentity, saveGuestSecret } from './persistence';
import { ProfileLoadError, classifyProfileLoadFailure, profileLoadErrorFrom } from './profileLoadError';
import { getPushInstallationId } from './pushNotifications';
import { apiUrl } from './apiConfig';
import { apiFetch, getSessionToken, setSessionToken } from './session';
import { setUserId } from './analytics';
import { getRefCode } from './deepLink';

export interface ServerProfile {
  profileId:            string;
  displayName:          string;
  chipBalance:          number;
  stripes:              number;
  handsPlayed:          number;
  lifetimeProfit:       number;
  level:                number;
  xp:                   number;
  hasAuth:              boolean;
  email:                string | null;
  // ── Avatar & customisation ─────────────────────────────────────────────────
  avatarId:             string | null;  // null → show initials
  equippedAvatarId:     string | null;  // premium avatar override
  equippedFrameId:      string | null;  // decorative frame
  equippedNameColorId:  string | null;  // colored display name
  // ── Cooldowns ─────────────────────────────────────────────────────────────
  lastNameChangeAt:     string | null;  // ISO string; null → never changed
  nextResetAt:          string | null;  // always null since WS2 (guests never reset); kept for shape
  sessionToken?:        string;         // issued by server on every /me call
  // ── Subscription ───────────────────────────────────────────────────────────
  activeSubscriptionTier:  string | null;  // "gold_pro" | "diamond_elite" | null
  subscriptionExpiresAt:   string | null;  // ISO string
  // ── Admin ──────────────────────────────────────────────────────────────────
  isAdmin?:                boolean;        // true only for admin accounts
  welcomeKitClaimed?:      boolean;        // false until new-player kit is claimed
  // ── Music ──────────────────────────────────────────────────────────────────
  equippedLobbyTrack:      string | null;  // cosmetic item id or null
  equippedGameTrack:       string | null;
  equippedLadyLuckTrack:   string | null;
  handsWon?:               number;         // total hands won (server-side)
  mastery?:                import('@shared/mastery').ModeMastery[]; // Mode Mastery per mode (Dot P1)
  achievements?:           string[];       // unlocked achievement IDs (server-side)
}

interface UseServerProfileResult {
  profile:  ServerProfile | null;
  loading:  boolean;
  /** Non-null when the last profile load failed for a recoverable reason
   *  (network failure, 400/404/500 from /me or guest-init). The 403
   *  guest-proof lock is NOT reported here — it keeps its guest_locked
   *  behavior and WelcomeGate's recovery notice. `refetch` is the retry. */
  loadError: string | null;
  refetch:  () => Promise<ServerProfile | null>;
  applyWalletBalance: (balance: number) => void;
}

const ServerProfileContext = createContext<UseServerProfileResult | null>(null);

/**
 * Owns the single server-profile request lifecycle for the application.
 * Consumers use useServerProfile() to share this state rather than starting
 * independent /me or guest-init requests.
 */
export function ServerProfileProvider({ children }: { children: ReactNode }) {
  const [profile,  setProfile]  = useState<ServerProfile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [tick,     setTick]     = useState(0);
  const refetchResolvers = useRef<Array<(profile: ServerProfile | null) => void>>([]);
  const walletRevision = useRef(0);
  const confirmedWallet = useRef<number | undefined>(undefined);
  const profileIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const identity = ensurePlayerIdentity();
    const revisionAtFetch = walletRevision.current;

    setLoading(true);

    // ── Profile fetch strategy ─────────────────────────────────────────────────
    // 1. Returning users (have a token): GET /api/auth/me — token in header,
    //    player ID resolved server-side. Returns full profile + refreshed token.
    // 2. New guests (no token yet): fall back to POST /api/auth/guest-init,
    //    which creates the server-side profile and issues a first session token.
    //    This also fixes the Ticket C bootstrap: new guests must have a token
    //    before they can open a WebSocket connection.

    const fetchProfile = async (): Promise<ServerProfile> => {
      const existingToken = getSessionToken();

      if (existingToken) {
        // Fast path: authenticated refresh
        const r = await apiFetch(apiUrl('/api/auth/me'), { headers: { 'X-Guest-Auth': '2' } });   // GUEST-AUTH FIX: this build stores guest secrets
        if (r.ok) return r.json() as Promise<ServerProfile>;
        // 401 means the token expired — fall through to guest-init below
        if (r.status !== 401) throw await profileLoadErrorFrom(r, null);
      }

      // Guard: if the user just explicitly logged out, do NOT auto-create a guest
      // session. Leave profile null so WelcomeGate shows the sign-in screen and
      // the user must actively choose sign-in or "Play as Guest".
      let justLoggedOut = false;
      try { justLoggedOut = localStorage.getItem('just_logged_out') === '1'; } catch {}
      if (justLoggedOut) throw new Error('just_logged_out');

      // Bootstrap path: no token or token expired — initialize as guest.
      // apiFetch attaches X-Session-Token automatically, but guest-init
      // doesn't require one (and will ignore it if present).
      // GUEST-AUTH FIX: prove ownership with the stored guest secret, plus the device's push installation ID
      // where one exists. A legacy guest without a secret is secured by /api/auth/me while its session is live.
      let installationId: string | undefined;
      try { installationId = getPushInstallationId(); } catch {}
      const r = await apiFetch(apiUrl('/api/auth/guest-init'), {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', 'X-Guest-Auth': '2' },
        body:    JSON.stringify({ profileId: identity.id, displayName: identity.name, guestSecret: identity.guestSecret ?? undefined, installationId, refCode: getRefCode() ?? undefined }),
      });
      if (r.status === 403) {
        const body = await r.json().catch(() => ({} as { code?: string }));
        // RECOVERY_REQUIRED / GUEST_PROOF_REQUIRED: this device can't prove it owns the guest. Don't loop; show sign-in.
        // WelcomeGate still reads guest_locked; classification no longer does.
        try { localStorage.setItem('guest_locked', body.code ?? 'GUEST_PROOF_REQUIRED'); } catch {}
        throw new ProfileLoadError(403, body.code ?? null, body.code ?? '403', identity.id);
      }
      // 404 LEGACY_ID_UNKNOWN carries the id we sent, so the catch can retire
      // exactly that id (compare-and-swap) and retry under a fresh UUID.
      if (!r.ok) throw await profileLoadErrorFrom(r, identity.id);
      return r.json() as Promise<ServerProfile>;
    };

    fetchProfile()
      .then(data => {
        if (!cancelled) {
          // A refresh started before a confirmed credit must not overwrite it
          // with its older wallet snapshot. Other profile fields still refresh.
          if (revisionAtFetch !== walletRevision.current &&
              data.profileId === (profileIdRef.current ?? identity.id) &&
              confirmedWallet.current !== undefined) {
            data = { ...data, chipBalance: confirmedWallet.current };
          }
          profileIdRef.current = data.profileId;
          if (data.sessionToken) setSessionToken(data.sessionToken);
          if ((data as { guestSecret?: string }).guestSecret) saveGuestSecret((data as { guestSecret?: string }).guestSecret);   // GUEST-AUTH FIX
          setProfile(data);
          setLoadError(null);
          if (data.hasAuth) setUserId(data.profileId);
          refetchResolvers.current.splice(0).forEach(resolve => resolve(data));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        // Classified from the HTTP status (ProfileLoadError), never from
        // localStorage. 403 = guest-proof lock (WelcomeGate owns it);
        // just_logged_out = deliberate sign-out; neither is a loadError.
        const kind = classifyProfileLoadFailure(err);
        if (kind === 'legacy_unknown' && err instanceof ProfileLoadError && err.requestedId
          && replaceUnknownLegacyIdentity(err.requestedId)) {
          // Server confirmed no profile exists under this non-UUID id: the
          // id was swapped for a fresh UUID — retry guest-init under it.
          // Pending refetch resolvers settle on that pass.
          setLoadError(null);
          setTick(t => t + 1);
          return;
        }
        setLoadError(kind === 'error'
          ? ((err instanceof Error && err.message) || 'network_error')
          : null);
        refetchResolvers.current.splice(0).forEach(resolve => resolve(null));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [tick]);

  const refetch = useCallback(() => new Promise<ServerProfile | null>(resolve => {
    refetchResolvers.current.push(resolve);
    setTick(t => t + 1);
  }), []);
  const applyWalletBalance = useCallback((balance: number) => {
    if (!Number.isSafeInteger(balance) || balance < 0) return;
    walletRevision.current++;
    confirmedWallet.current = balance;
    setProfile(current => current ? { ...current, chipBalance: balance } : current);
  }, []);
  const value = useMemo(() => ({ profile, loading, loadError, refetch, applyWalletBalance }), [profile, loading, loadError, refetch, applyWalletBalance]);

  return createElement(ServerProfileContext.Provider, { value }, children);
}

/** Optional for shared dialogs that also render in isolated UI harnesses. */
export function useOptionalServerProfile(): UseServerProfileResult | null {
  return useContext(ServerProfileContext);
}

export function useServerProfile(): UseServerProfileResult {
  const context = useContext(ServerProfileContext);
  if (!context) {
    throw new Error('useServerProfile must be used within ServerProfileProvider');
  }
  return context;
}
