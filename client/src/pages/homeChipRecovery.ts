export function shouldShowHomeChipRecovery(
  profile: { chipBalance: number } | null,
  loading: boolean,
): boolean {
  return !loading && profile !== null && profile.chipBalance === 0;
}

// ─── Broke rescue banner state (Batch 2, F1) ────────────────────────────────
// Decides what the Home out-of-chips banner says about the broke rescue.
// A profile that FAILED to load (Batch 1 `loadError`) must never offer the
// rescue: an unknown balance is not a broke balance, even if a stale profile
// object is still around from an earlier successful load.
export type HomeRescueBannerState = 'hidden' | 'claim' | 'cooldown' | 'guest' | 'none';

export interface HomeRescueStatusLike {
  available: boolean;
  blockedBy: 'balance_too_high' | 'cooldown' | 'guest_reset' | 'seated' | null;
}

export function homeRescueBannerState(
  profile: { chipBalance: number } | null,
  loading: boolean,
  loadError: string | null,
  rescue: HomeRescueStatusLike | null | undefined,
): HomeRescueBannerState {
  if (loading || loadError !== null || profile === null || !rescue) return 'hidden';
  if (rescue.available) return 'claim';
  if (rescue.blockedBy === 'cooldown') return 'cooldown';
  if (rescue.blockedBy === 'guest_reset') return 'guest';
  return 'none';
}
