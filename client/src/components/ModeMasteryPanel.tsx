import { useEffect, useMemo, useState } from 'react';
import type { MasteryLevelUp, ModeMastery } from '@shared/mastery';
import { observeMastery } from '@/lib/masteryProgress';

/**
 * Dot P1 — Mode Mastery panel (Profile overview).
 * Identity/progression only: level, title, progress to next. No currency.
 * Purple/gold to match the yard; rows are plain flow layout, no overlap.
 */
export function ModeMasteryPanel({ profileId, mastery }: {
  profileId: string;
  mastery: ModeMastery[] | null | undefined;
}) {
  const [levelUps, setLevelUps] = useState<MasteryLevelUp[]>([]);
  // Stable key so observeMastery runs once per distinct server payload.
  const payloadKey = useMemo(
    () => (mastery ?? []).map(m => `${m.mode}:${m.level}:${m.points}`).join('|'),
    [mastery],
  );

  useEffect(() => {
    if (!mastery?.length) return;
    const ups = observeMastery(profileId, mastery);
    if (ups.length) setLevelUps(ups);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, payloadKey]);

  if (!mastery?.length) return null;

  return (
    <div
      data-testid="mode-mastery-panel"
      style={{ background: 'rgba(15,10,25,0.55)', border: '1px solid rgba(255,215,0,0.15)', borderRadius: 16, padding: 16 }}
    >
      <div style={{ fontSize: 9, color: 'rgba(201,162,39,0.55)', fontFamily: 'monospace', letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 10 }}>
        Mode Mastery
      </div>

      {levelUps.map(up => (
        <div
          key={up.mode}
          data-testid={`mastery-level-up-${up.mode}`}
          style={{
            background: 'linear-gradient(90deg, rgba(107,63,160,0.45), rgba(255,215,0,0.18))',
            border: '1px solid rgba(255,215,0,0.45)',
            borderRadius: 10, padding: '8px 12px', marginBottom: 10,
            fontSize: 12, color: '#FFD700', fontFamily: 'monospace', letterSpacing: '0.06em',
          }}
        >
          ★ LEVEL UP — {mastery.find(m => m.mode === up.mode)?.label ?? up.mode} Lv {up.toLevel} · {up.title}
        </div>
      ))}

      <div className="space-y-3">
        {mastery.map(m => (
          <div key={m.mode} data-testid={`mastery-${m.mode}`}>
            <div className="flex items-center justify-between" style={{ marginBottom: 4 }}>
              <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.75)', fontWeight: 700 }}>
                {m.label}
                <span style={{ color: '#B57BE8', fontWeight: 400 }}> · {m.title}</span>
              </span>
              <span style={{ fontSize: 11, color: '#FFD700', fontFamily: 'monospace', fontWeight: 700 }}>
                LV {m.level}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={Math.round(m.progress * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${m.label} mastery progress`}
              style={{ height: 6, borderRadius: 3, background: 'rgba(181,123,232,0.18)', overflow: 'hidden' }}
            >
              <div style={{
                height: '100%',
                width: `${Math.round(m.progress * 100)}%`,
                background: 'linear-gradient(90deg, #6B3FA0, #FFD700)',
                borderRadius: 3,
                transition: 'width 0.4s ease',
              }} />
            </div>
            <div className="flex items-center justify-between" style={{ marginTop: 3 }}>
              <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)', fontFamily: 'monospace' }}>
                {m.hands} hands · {m.wins} wins
              </span>
              <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)', fontFamily: 'monospace' }}>
                {m.nextLevelAt == null ? 'MAX LEVEL' : `${m.pointsToNext} pts to Lv ${m.level + 1}`}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
