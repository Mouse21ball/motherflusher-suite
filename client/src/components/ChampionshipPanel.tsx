import { useEffect, useRef, useState } from 'react';
import type { ChampionshipResponse } from '@shared/championship';
import { apiUrl } from '@/lib/apiConfig';
import { apiFetch } from '@/lib/session';
import { fire2 } from '@/lib/analytics';

/**
 * Dot P1 — Weekly Yard Championship panel.
 * This week's standings (Mon–Sun ET), viewer's rank/points, week
 * countdown, and the defending champion. Identity only — title/badge,
 * no currency prizes. Purple/gold to match the yard.
 */

function countdownLabel(weekEndsAt: string, now: number): string {
  const ms = new Date(weekEndsAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return 'NEW WEEK STARTING';
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `ENDS IN ${days}D ${hours}H`;
  if (hours > 0) return `ENDS IN ${hours}H ${minutes}M`;
  return `ENDS IN ${minutes}M`;
}

export function ChampionshipPanel({ variant = 'full' }: { variant?: 'full' | 'compact' }) {
  const [data, setData] = useState<ChampionshipResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const viewedRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(apiUrl('/api/championship'), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Championship request failed (${response.status})`);
        return response.json() as Promise<ChampionshipResponse>;
      })
      .then(payload => {
        if (controller.signal.aborted) return;
        setData(payload);
        if (!viewedRef.current) {
          viewedRef.current = true;
          fire2('championship_viewed', {
            variant,
            ranked: payload.me.rank !== null,
            defending_champion: payload.me.isDefendingChampion,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [variant]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  if (failed) return null;
  if (!data) return null;

  const { me, lastChampion, standings } = data;
  const capReached = me.pointsToday >= me.dailyCap;

  return (
    <div
      data-testid="championship-panel"
      style={{
        background: 'rgba(15,10,25,0.55)',
        border: '1px solid rgba(255,215,0,0.15)',
        borderRadius: 16, padding: 16, width: '100%',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
        <div style={{ fontSize: 9, color: 'rgba(201,162,39,0.55)', fontFamily: 'monospace', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
          Weekly Yard Championship
        </div>
        <div data-testid="championship-countdown" style={{ fontSize: 10, color: '#FFD700', fontFamily: 'monospace', letterSpacing: '0.08em', whiteSpace: 'nowrap' }}>
          {countdownLabel(data.weekEndsAt, now)}
        </div>
      </div>

      {lastChampion && (
        <div
          data-testid="championship-last-champion"
          style={{
            background: 'linear-gradient(90deg, rgba(107,63,160,0.45), rgba(255,215,0,0.18))',
            border: '1px solid rgba(255,215,0,0.45)',
            borderRadius: 10, padding: '8px 12px', marginBottom: 10,
            fontSize: 12, color: '#FFD700', fontFamily: 'monospace', letterSpacing: '0.06em',
          }}
        >
          ♛ YARD CHAMPION — {lastChampion.displayName} · {lastChampion.points.toLocaleString()} PTS
          {me.isDefendingChampion ? ' · THAT\'S YOU — DEFEND THE CROWN' : ''}
        </div>
      )}

      <div data-testid="championship-me" style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', fontFamily: 'monospace', marginBottom: variant === 'full' ? 12 : 0 }}>
        {me.rank !== null
          ? <>YOU — #{me.rank} · {me.points.toLocaleString()} PTS · {me.wins}W / {me.hands} HANDS</>
          : <>YOU — NO POINTS YET THIS WEEK. PLAY A HAND TO ENTER.</>}
        <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.45)', marginTop: 4, letterSpacing: '0.04em' }}>
          {data.pointsPerHand} PT PER HAND · +{data.winBonus} PER WIN · {me.pointsToday}/{me.dailyCap} PTS TODAY
          {capReached ? ' · DAILY CAP REACHED' : ''}
        </div>
      </div>

      {variant === 'full' && (
        standings.length === 0 ? (
          <div className="text-center text-sm text-white/70" style={{ padding: '8px 0' }}>
            No championship points yet this week. First hand takes the lead.
          </div>
        ) : (
          <div>
            {standings.map(row => (
              <div
                key={row.playerId}
                data-testid={`championship-row-${row.rank}`}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '8px 10px',
                  borderBottom: '1px solid rgba(255,255,255,0.04)',
                  background: row.rank === 1 ? 'rgba(255,215,0,0.06)' : 'transparent',
                  borderRadius: 8,
                }}
              >
                <div style={{ width: 28, textAlign: 'center', fontSize: 12, fontWeight: 900, color: row.rank === 1 ? '#FFD700' : 'rgba(255,255,255,0.4)', fontFamily: 'monospace', flexShrink: 0 }}>
                  {row.rank}
                </div>
                <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, fontWeight: 700, color: '#fff' }}>
                  {row.displayName}
                  {lastChampion?.playerId === row.playerId ? <span style={{ color: '#FFD700' }}> ♛</span> : null}
                </div>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.45)', fontFamily: 'monospace', flexShrink: 0 }}>
                  {row.wins}W / {row.hands}H
                </div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#C9A227', fontFamily: 'monospace', flexShrink: 0 }}>
                  {row.points.toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
