import { detectMasteryLevelUps, type MasteryLevelUp, type ModeMastery } from '@shared/mastery';
import { fire2 } from './analytics';

/**
 * Dot P1 — Mode Mastery level-up moment + telemetry.
 *
 * The server payload is the record; localStorage keeps only the last levels
 * this device has seen, keyed by profile so a shared device never mixes
 * players. First sighting seeds silently (no stale celebrations, no
 * telemetry burst for levels earned before this shipped). Later increases
 * fire mastery_level_up once and are returned for the Profile banner.
 */

const STORAGE_KEY = 'cgp_mastery_levels_v1';

type Snapshot = Record<string, Partial<Record<string, number>>>;

function readSnapshot(): Snapshot {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Compare the server's current mastery against this device's snapshot for
 * the profile, persist the new snapshot, emit telemetry for genuine
 * level-ups, and return them for display. Safe to call on every render
 * cycle with the same payload — repeats return [].
 */
export function observeMastery(profileId: string, mastery: ModeMastery[] | null | undefined): MasteryLevelUp[] {
  if (!profileId || !Array.isArray(mastery) || mastery.length === 0) return [];
  const all = readSnapshot();
  const previous = all[profileId];
  const ups = detectMasteryLevelUps(previous, mastery);
  const next: Partial<Record<string, number>> = {};
  for (const m of mastery) next[m.mode] = m.level;
  // Levels never go down; keep the max seen so a stale payload can't
  // re-arm a celebration.
  if (previous) {
    for (const [mode, level] of Object.entries(previous)) {
      if (typeof level === 'number') next[mode] = Math.max(next[mode] ?? 0, level);
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...all, [profileId]: next }));
  } catch {}
  for (const up of ups) {
    fire2('mastery_level_up', { mode: up.mode, from_level: up.fromLevel, to_level: up.toLevel });
  }
  return ups;
}
