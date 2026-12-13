import { apiUrl } from './apiConfig';
import { getSessionToken } from './session';

/**
 * Dot P0 WS3 — tutorial completion persistence.
 *
 * Server is the record (player_profiles.tutorials_completed, returned by
 * /api/auth/me); localStorage is a same-device mirror so completion state
 * renders instantly and survives a failed POST. Recording is best-effort:
 * a tutorial must never block on the network to close.
 */

const STORAGE_KEY = 'cgp_tutorials_completed_v1';

export const TUTORIAL_MODES = ['badugi', 'flushedup', 'box_chevy', 'ladyluck'] as const;
export type TutorialModeId = (typeof TUTORIAL_MODES)[number];

export function getLocalTutorialsCompleted(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === 'string') : [];
  } catch {
    return [];
  }
}

export function hasCompletedTutorial(mode: string, serverList?: string[] | null): boolean {
  return (serverList ?? []).includes(mode) || getLocalTutorialsCompleted().includes(mode);
}

/** Merge a server list into the local mirror (union; completion never un-happens). */
export function mergeTutorialsCompleted(serverList: string[] | null | undefined): string[] {
  const merged = [...new Set([...getLocalTutorialsCompleted(), ...(serverList ?? [])])];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {}
  return merged;
}

export function recordTutorialCompleted(mode: string): void {
  mergeTutorialsCompleted([mode]);
  const token = getSessionToken();
  if (!token) return;
  fetch(apiUrl('/api/tutorials/complete'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
    body: JSON.stringify({ mode }),
    keepalive: true,
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.tutorialsCompleted)) mergeTutorialsCompleted(data.tutorialsCompleted);
    })
    .catch(() => {});
}
