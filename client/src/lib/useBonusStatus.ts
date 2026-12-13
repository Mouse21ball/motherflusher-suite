import { useEffect, useState } from 'react';
import { apiUrl } from './apiConfig';
import { ensurePlayerIdentity } from './persistence';
import { apiFetch } from './session';
import { useServerProfile } from './useServerProfile';

export interface RescueStatus {
  chips: number;
  balanceThreshold: number;
  eligible: boolean;
  available: boolean;
  blockedBy: 'balance_too_high' | 'cooldown' | 'seated' | null;
  nextAt: string | null;
}

export interface BonusStatus {
  hourly: { available: boolean; chips: number; nextAt: string | null };
  welcomeKitClaimed: boolean;
  /** Broke rescue state (Batch 2). Optional: older payloads may omit it. */
  rescue?: RescueStatus;
}

export function useBonusStatus(): BonusStatus | null {
  const { profile } = useServerProfile();
  const [status, setStatus] = useState<BonusStatus | null>(null);
  useEffect(() => {
    if (!profile) return;
    let active = true;
    const refresh = () => {
      const id = ensurePlayerIdentity().id;
      apiFetch(apiUrl(`/api/players/${id}/rewards/status`))
        .then(r => { if (!r.ok) throw new Error('Bonus status unavailable'); return r.json(); })
        // Shape-check at the boundary: consumers dereference hourly
        // directly, so a partial/malformed payload must read as
        // "unavailable" (null), never crash Home/Shop/BonusCenter.
        .then((data: BonusStatus) => { if (active) setStatus(data?.hourly ? data : null); })
        .catch(() => { if (active) setStatus(null); });
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [profile?.profileId, profile?.chipBalance, profile?.xp]);
  return status;
}