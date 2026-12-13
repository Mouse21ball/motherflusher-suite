import { useEffect, useRef, useState } from 'react';
import type { CollectibleRarity, CollectibleState } from '@shared/collectibles';
import { apiUrl } from '@/lib/apiConfig';
import { apiFetch } from '@/lib/session';
import { fire2 } from '@/lib/analytics';

/**
 * Dot P1 — Collectibles panel (Profile overview).
 * Earn-only trophies: earned tiles in color, locked tiles silhouetted
 * with the hint. No purchase path, no currency value. The server is the
 * record; this device only remembers which trophies it has already
 * celebrated, so the backfill burst on first load seeds silently and
 * only genuinely new earns get the banner + collectible_earned telemetry.
 */

const STORAGE_KEY = 'cgp_collectibles_seen_v1';

const RARITY_COLORS: Record<CollectibleRarity, string> = {
  common: 'rgba(255,255,255,0.55)',
  rare: '#B57BE8',
  epic: '#FF9F43',
  legendary: '#FFD700',
};

interface CollectiblesPayload {
  collectibles: CollectibleState[];
  newlyEarned: string[];
  earnedCount: number;
  total: number;
}

function readSeen(): Record<string, string[]> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Ids earned since this device last looked; first sighting seeds silently. */
function observeCollectibles(profileId: string, earnedIds: string[]): string[] {
  if (!profileId) return [];
  const all = readSeen();
  const previous = all[profileId];
  const fresh = previous ? earnedIds.filter(id => !previous.includes(id)) : [];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...all,
      [profileId]: [...new Set([...(previous ?? []), ...earnedIds])],
    }));
  } catch {}
  return fresh;
}

export function CollectiblesPanel({ profileId }: { profileId: string }) {
  const [data, setData] = useState<CollectiblesPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const observedRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(apiUrl('/api/collectibles'), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Collectibles request failed (${response.status})`);
        return response.json() as Promise<CollectiblesPayload>;
      })
      .then(payload => {
        if (controller.signal.aborted) return;
        setData(payload);
        if (!observedRef.current) {
          observedRef.current = true;
          const earnedIds = payload.collectibles.filter(c => c.earnedAt).map(c => c.id);
          const fresh = observeCollectibles(profileId, earnedIds);
          if (fresh.length) {
            setFreshIds(fresh);
            for (const id of fresh) {
              const c = payload.collectibles.find(x => x.id === id);
              fire2('collectible_earned', { collectible_id: id, rarity: c?.rarity ?? 'common' });
            }
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [profileId]);

  if (failed || !data) return null;

  const fresh = data.collectibles.filter(c => freshIds.includes(c.id));

  return (
    <div
      data-testid="collectibles-panel"
      style={{ background: 'rgba(15,10,25,0.55)', border: '1px solid rgba(255,215,0,0.15)', borderRadius: 16, padding: 16 }}
    >
      <div className="flex items-center justify-between" style={{ marginBottom: 10 }}>
        <span style={{ fontSize: 9, color: 'rgba(201,162,39,0.55)', fontFamily: 'monospace', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
          Collectibles
        </span>
        <span style={{ fontSize: 11, color: '#FFD700', fontFamily: 'monospace', fontWeight: 700 }}>
          {data.earnedCount}/{data.total}
        </span>
      </div>

      {fresh.map(c => (
        <div
          key={c.id}
          data-testid={`collectible-new-${c.id}`}
          style={{
            background: 'linear-gradient(90deg, rgba(107,63,160,0.45), rgba(255,215,0,0.18))',
            border: '1px solid rgba(255,215,0,0.45)',
            borderRadius: 10, padding: '8px 12px', marginBottom: 10,
            fontSize: 12, color: '#FFD700', fontFamily: 'monospace', letterSpacing: '0.06em',
          }}
        >
          {c.glyph} TROPHY EARNED — {c.name}
        </div>
      ))}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
        {data.collectibles.map(c => {
          const earned = !!c.earnedAt;
          const color = RARITY_COLORS[c.rarity];
          return (
            <div
              key={c.id}
              data-testid={`collectible-${c.id}`}
              data-earned={earned || undefined}
              title={earned ? c.name : c.hint}
              style={{
                border: `1px solid ${earned ? color : 'rgba(255,255,255,0.08)'}`,
                borderRadius: 12,
                padding: '10px 4px 8px',
                textAlign: 'center',
                background: earned ? 'rgba(107,63,160,0.18)' : 'rgba(255,255,255,0.02)',
                opacity: earned ? 1 : 0.45,
              }}
            >
              <div style={{
                fontSize: 20, lineHeight: 1.1,
                color: earned ? color : 'rgba(255,255,255,0.35)',
                filter: earned ? undefined : 'grayscale(1)',
              }}>
                {c.glyph}
              </div>
              <div style={{
                fontSize: 9, fontWeight: 700, marginTop: 4, lineHeight: 1.25,
                color: earned ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.4)',
              }}>
                {c.name}
              </div>
              <div style={{
                fontSize: 8, fontFamily: 'monospace', letterSpacing: '0.08em',
                textTransform: 'uppercase', marginTop: 2, color,
              }}>
                {c.rarity}
              </div>
              {!earned && (
                <div style={{ fontSize: 8, color: 'rgba(255,255,255,0.35)', marginTop: 3, lineHeight: 1.3 }}>
                  {c.hint}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
