// ─── Leaderboard ──────────────────────────────────────────────────────────────
// Prison-vault redesign matching the CGP aesthetic mockup.
// Ranked by server-authoritative lifetime profit.

import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { ensurePlayerIdentity, resolveAvatarSrc, resolvePlayerDisplayName } from '@/lib/persistence';
import { ChainMark } from '@/components/ChainMark';
import { getLevelInfo, getRankForLevel } from '@/lib/progression';
import { AvatarWithFrame } from '@/components/ui/AvatarWithFrame';
import { useServerProfile } from '@/lib/useServerProfile';
import { apiUrl } from '@/lib/apiConfig';
import { apiFetch } from '@/lib/session';
import { leaderboardTopPercent, type LeaderboardResponse } from '@shared/leaderboard';
import { ChampionshipPanel } from '@/components/ChampionshipPanel';

// ── Medal badge component ─────────────────────────────────────────────────────
function MedalBadge({ pos }: { pos: number }) {
  if (pos === 1) {
    return (
      <div style={{
        width: 28, height: 28, borderRadius: '50%',
        background: 'radial-gradient(circle, #FFD700 0%, #B8860B 100%)',
        border: '2px solid #FFD700',
        boxShadow: '0 0 8px rgba(255,215,0,0.6)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 12, fontWeight: 900, color: '#3a2000', fontFamily: 'monospace',
        flexShrink: 0,
      }}>1</div>
    );
  }
  if (pos === 2) {
    return (
      <div style={{
        width: 28, height: 28, borderRadius: '50%',
        background: 'radial-gradient(circle, #D0D0D0 0%, #888 100%)',
        border: '2px solid #C0C0C0',
        boxShadow: '0 0 6px rgba(192,192,192,0.4)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 12, fontWeight: 900, color: '#1a1a1a', fontFamily: 'monospace',
        flexShrink: 0,
      }}>2</div>
    );
  }
  if (pos === 3) {
    return (
      <div style={{
        width: 28, height: 28, borderRadius: '50%',
        background: 'radial-gradient(circle, #CD7F32 0%, #7B4A15 100%)',
        border: '2px solid #CD7F32',
        boxShadow: '0 0 6px rgba(205,127,50,0.4)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 12, fontWeight: 900, color: '#2a1200', fontFamily: 'monospace',
        flexShrink: 0,
      }}>3</div>
    );
  }
  return (
    <div style={{
      width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.28)', fontFamily: 'monospace',
      flexShrink: 0,
    }}>{pos}</div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Leaderboard() {
  const [, navigate] = useLocation();
  const identity    = ensurePlayerIdentity();
  const { profile: serverProfile, loading: profileLoading, refetch: refetchProfile } = useServerProfile();
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!serverProfile?.profileId) return;
    const controller = new AbortController();
    setLeaderboard(null);
    setError(null);
    apiFetch(apiUrl('/api/leaderboard'), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Leaderboard request failed (${response.status})`);
        return response.json() as Promise<LeaderboardResponse>;
      })
      .then(data => {
        if (!controller.signal.aborted) setLeaderboard(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not load the leaderboard. Please try again later.');
      });
    return () => controller.abort();
  }, [serverProfile?.profileId, reloadNonce]);

  const levelInfo = serverProfile ? getLevelInfo(serverProfile.xp) : null;
  const progressionRank = levelInfo ? getRankForLevel(levelInfo.level) : null;
  const myPosition = leaderboard?.me?.rank;
  // Percentile is computed over the ranked population only (Batch 4): the
  // server's total already excludes 0-hand and test accounts, and an
  // unranked viewer (me === null) gets no rank and no TOP x% claim.
  const topPct = leaderboard ? leaderboardTopPercent(myPosition, leaderboard.total) : null;
  const viewerUnranked = !!leaderboard && !leaderboard.me && (serverProfile?.handsPlayed ?? 0) === 0;
  // P4: same HUD identity rule as Home — a generic 'Player' seed never
  // outranks the handle the player picked (see resolvePlayerDisplayName).
  const myName = resolvePlayerDisplayName({
    identityName: identity.name,
    serverDisplayName: leaderboard?.me?.displayName ?? serverProfile?.displayName,
    hasAuth: serverProfile?.hasAuth,
  });

  return (
    <div
      className="min-h-[100dvh] flex flex-col"
      style={{
        background: '#09070f',
        position: 'relative',
        overflowX: 'hidden',
      }}
    >
      {/* ── Atmospheric background layers ──────────────────────────────── */}
      {/* Stone/concrete noise texture via CSS */}
      <div
        aria-hidden
        style={{
          position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none',
          backgroundImage: `
            radial-gradient(ellipse 80% 40% at 50% 0%, rgba(90,40,180,0.18) 0%, transparent 70%),
            radial-gradient(ellipse 60% 50% at 20% 80%, rgba(60,20,120,0.12) 0%, transparent 60%),
            radial-gradient(ellipse 50% 40% at 80% 60%, rgba(80,30,160,0.10) 0%, transparent 60%),
            repeating-linear-gradient(0deg, rgba(255,255,255,0.012) 0px, rgba(255,255,255,0.012) 1px, transparent 1px, transparent 40px),
            repeating-linear-gradient(90deg, rgba(255,255,255,0.008) 0px, rgba(255,255,255,0.008) 1px, transparent 1px, transparent 40px)
          `,
        }}
      />
      {/* Chain shadow streaks */}
      <div
        aria-hidden
        style={{
          position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none',
          backgroundImage: `
            repeating-linear-gradient(
              -55deg,
              transparent 0px,
              transparent 60px,
              rgba(0,0,0,0.08) 60px,
              rgba(0,0,0,0.08) 62px
            )
          `,
        }}
      />
      {/* Faint CGP laurel watermark top-right */}
      <img
        src="/profile/cgp-laurel.webp"
        alt=""
        aria-hidden
        style={{
          position: 'fixed', top: 48, right: -20, width: 220, height: 220,
          opacity: 0.07, zIndex: 0, pointerEvents: 'none', objectFit: 'contain',
        }}
        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
      />

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* HEADER                                                             */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <header
        className="sticky top-0 z-40 w-full"
        style={{
          background: 'rgba(9,7,15,0.92)',
          backdropFilter: 'blur(20px)',
          borderBottom: '1px solid rgba(120,70,220,0.20)',
          boxShadow: '0 2px 24px rgba(0,0,0,0.60)',
        }}
      >
        <div className="flex items-center px-4 py-3 gap-3 max-w-md mx-auto">
          {/* Back button — gold-rimmed circle */}
          <button
            onClick={() => navigate('/')}
            aria-label="Back to lobby"
            data-testid="link-back-home"
            style={{
              width: 44, height: 44, borderRadius: '50%', flexShrink: 0,
              background: 'rgba(15,10,25,0.80)',
              border: '2px solid rgba(201,162,39,0.50)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#C9A227', fontSize: 18, cursor: 'pointer',
            }}
          >
            ‹
          </button>

          {/* LOBBY label */}
          <span style={{ fontSize: 11, fontFamily: 'monospace', color: 'rgba(201,162,39,0.55)', letterSpacing: '0.12em', fontWeight: 600, flexShrink: 0 }}>
            LOBBY
          </span>
          <ChainMark width={15} color="rgba(255,255,255,0.15)" />

          {/* Centered title */}
          <div className="flex-1 min-w-0 flex flex-col items-center">
            <div style={{ fontSize: 12, color: 'rgba(201,162,39,0.50)', fontFamily: 'monospace', letterSpacing: '0.28em', textTransform: 'uppercase', lineHeight: 1 }}>
              CGP
            </div>
            <div style={{
              fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
              fontSize: 18,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: '#fff',
              lineHeight: 1.1,
              whiteSpace: 'nowrap',
              textShadow: '0 0 20px rgba(120,70,220,0.40), 0 1px 3px rgba(0,0,0,0.80)',
            }}>
              LEADERBOARD
            </div>
          </div>

          {/* Number of eligible players in the ranking, not an online count */}
          {leaderboard && <div
            style={{
              display: 'flex', alignItems: 'center', gap: 5,
              padding: '5px 10px', borderRadius: 20, flexShrink: 0,
              background: 'rgba(201,162,39,0.10)',
              border: '1px solid rgba(201,162,39,0.40)',
              boxShadow: '0 0 10px rgba(201,162,39,0.15)',
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 800, fontFamily: 'monospace', color: '#C9A227', letterSpacing: '0.04em' }}>
              {leaderboard.total.toLocaleString()} RANKED
            </span>
          </div>}
        </div>
      </header>

      {/* ── Scrollable content ─────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col items-center px-4 py-4 gap-4 max-w-md mx-auto w-full" style={{ position: 'relative', zIndex: 1 }}>

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* PLAYER RANK PLAQUE                                             */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <div
          className="w-full relative overflow-hidden"
          style={{
            background: 'linear-gradient(135deg, #140e2a 0%, #1c1440 60%, #120c24 100%)',
            borderRadius: 16,
            padding: '1.5px',
            boxShadow: '0 0 32px rgba(120,60,220,0.30), 0 4px 16px rgba(0,0,0,0.60)',
          }}
        >
          {/* Metal border gradient wrapper */}
          <div style={{
            position: 'absolute', inset: 0, borderRadius: 16,
            background: 'linear-gradient(135deg, rgba(201,162,39,0.60) 0%, rgba(120,60,220,0.50) 40%, rgba(201,162,39,0.30) 80%, rgba(120,60,220,0.60) 100%)',
            zIndex: 0,
          }} />
          <div style={{
            position: 'relative', zIndex: 1,
            background: 'linear-gradient(135deg, #140e2a 0%, #1c1440 60%, #120c24 100%)',
            borderRadius: 14.5,
            padding: '16px',
          }}>
            {/* Purple edge glow inside */}
            <div aria-hidden style={{
              position: 'absolute', inset: 0, borderRadius: 14,
              background: 'radial-gradient(ellipse at 80% 20%, rgba(120,60,220,0.20) 0%, transparent 60%)',
              pointerEvents: 'none',
            }} />

            {/* CGP laurel watermark on right */}
            <img
              src="/profile/cgp-laurel.webp"
              alt="" aria-hidden
              style={{
                position: 'absolute', right: -10, top: -10,
                width: 140, height: 140,
                opacity: 0.12, objectFit: 'contain', pointerEvents: 'none',
              }}
              onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />

            <div className="relative flex items-center gap-4">
              {/* Avatar */}
              <AvatarWithFrame
                avatarSrc={resolveAvatarSrc(serverProfile?.equippedAvatarId, serverProfile?.avatarId)}
                frameSrc={serverProfile?.equippedFrameId ? `/cosmetics/frames/${serverProfile.equippedFrameId.replace(/_/g, '-')}.png` : null}
                initials={(myName || 'ME').slice(0, 2).toUpperCase()}
                initialsColor="#F0B829"
                size={86}
              />

              {/* Identity */}
              <div className="flex-1 min-w-0">
                <div style={{ fontWeight: 800, fontSize: 22, color: '#C9A227', fontFamily: 'monospace', letterSpacing: '0.02em', lineHeight: 1.1, marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }} data-testid="text-leaderboard-name">
                  {myName}
                </div>
                <div className="flex items-center gap-2">
                  <span style={{ fontSize: 12, fontFamily: 'monospace', color: 'rgba(255,255,255,0.60)', fontWeight: 600 }}>
                    LVL {levelInfo?.level ?? '—'}
                  </span>
                  <span style={{ color: 'rgba(255,255,255,0.20)', fontSize: 10 }}>•</span>
                  <span style={{ fontSize: 12, fontFamily: 'monospace', color: '#C9A227', fontWeight: 700, letterSpacing: '0.06em' }}>
                    {progressionRank?.name.toUpperCase() ?? 'UNAVAILABLE'}
                  </span>
                </div>
              </div>

              {/* Rank display */}
              <div className="text-right shrink-0" style={{ marginLeft: 8 }}>
                <div style={{
                  fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
                  fontSize: 42, lineHeight: 1, color: '#fff',
                  textShadow: '0 0 24px rgba(201,162,39,0.50)',
                  letterSpacing: '0.02em',
                }} data-testid="text-leaderboard-rank">
                   {myPosition ? `#${myPosition}` : '—'}
                </div>
                <div style={{ fontSize: 12, fontFamily: 'monospace', color: 'rgba(255,255,255,0.40)', letterSpacing: '0.14em', textTransform: 'uppercase', marginTop: 2 }}>
                   {topPct !== null ? `TOP ${topPct}%` : viewerUnranked ? 'PLAY A HAND TO RANK' : 'RANK PENDING'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Weekly Yard Championship (Dot P1): this week's competition */}
        <ChampionshipPanel variant="full" />

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* RANKING CRITERION — a single real, server-calculated ranking    */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <div
          className="w-full"
          style={{
            background: 'rgba(15,10,30,0.80)',
            border: '1px solid rgba(120,70,220,0.25)',
            borderRadius: 12,
            overflow: 'hidden',
          }}
        >
            <div style={{
              padding: '13px 16px', textAlign: 'center',
              fontFamily: 'Impact, "Arial Narrow Bold", Arial, sans-serif',
              fontSize: 15, letterSpacing: '0.14em', color: '#fff',
              background: 'linear-gradient(135deg, rgba(100,50,200,0.50) 0%, rgba(70,30,150,0.60) 100%)',
            }}>
              RANKED BY LIFETIME PROFIT
            </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* LEADERBOARD LIST — prison ledger strips                        */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <div
          className="w-full overflow-hidden"
          style={{
            background: 'rgba(12,8,22,0.92)',
            border: '1px solid rgba(120,70,220,0.18)',
            borderRadius: 14,
            boxShadow: '0 4px 24px rgba(0,0,0,0.50)',
          }}
        >
          {(error || (!profileLoading && !serverProfile)) && (
            <div role="alert" className="p-6 text-center text-sm text-white/70">
              <p>{error ?? 'Could not load your profile. Please reconnect and try again.'}</p>
              <button
                data-testid="btn-leaderboard-retry"
                onClick={() => { setError(null); if (!serverProfile) void refetchProfile(); setReloadNonce(n => n + 1); }}
                className="font-mono text-xs font-bold tracking-widest px-4 mt-3 rounded-lg active:scale-95"
                style={{ border: '1px solid #C9A227', color: '#C9A227', background: 'transparent', minHeight: 44 }}>
                RETRY
              </button>
            </div>
          )}
          {!error && (profileLoading || (serverProfile && !leaderboard)) && (
            <div role="status" className="p-6 text-center text-sm text-white/70">Loading real player rankings…</div>
          )}
          {!error && leaderboard?.entries.length === 0 && (
            <div className="p-6 text-center text-sm text-white/70">No ranked players yet.</div>
          )}
          {!error && leaderboard?.entries.map((entry, i) => {
            const pos       = entry.rank;
            const isTop3    = pos <= 3;
            const entryLevel = getLevelInfo(entry.xp);
            const entryRank = getRankForLevel(entryLevel.level);
            const isMe      = entry.id === serverProfile?.profileId;

            return (
              <div
                key={entry.id}
                data-testid={isMe ? 'leaderboard-me' : `leaderboard-row-${pos}`}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '10px 14px',
                  borderBottom: i < leaderboard.entries.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none',
                  background: isMe
                    ? 'rgba(201,162,39,0.08)'
                    : isTop3
                    ? 'rgba(100,50,200,0.06)'
                    : 'transparent',
                  borderLeft: isMe ? '3px solid rgba(201,162,39,0.55)' : '3px solid transparent',
                  position: 'relative',
                  boxShadow: !isMe && pos === 1 ? '0 0 12px rgba(255,215,0,0.4)'
                           : !isMe && pos === 2 ? '0 0 12px rgba(192,192,192,0.3)'
                           : !isMe && pos === 3 ? '0 0 12px rgba(205,127,50,0.3)'
                           : 'none',
                }}
              >
                {/* Subtle row glow for top 3 */}
                {isTop3 && !isMe && (
                  <div aria-hidden style={{
                    position: 'absolute', inset: 0, pointerEvents: 'none',
                    background: `radial-gradient(ellipse at 0% 50%, rgba(100,50,200,0.08) 0%, transparent 60%)`,
                  }} />
                )}

                {/* Medal / rank number */}
                <MedalBadge pos={pos} />

                {/* Avatar */}
                <AvatarWithFrame
                  avatarSrc={resolveAvatarSrc(entry.equippedAvatarId, entry.avatarId)}
                  frameSrc={entry.equippedFrameId ? `/cosmetics/frames/${entry.equippedFrameId.replace(/_/g, '-')}.png` : null}
                  initials={(entry.displayName ?? '??').slice(0, 2).toUpperCase()}
                  initialsColor="#fff"
                  size={52}
                />

                {/* Name + level — stacked (P3): the meta line used to sit
                    beside the name and starve it to ~40px, truncating every
                    name to 2–4 chars. Name gets the full column width now;
                    LVL · hands reads on its own line underneath. */}
                <div className="flex-1 min-w-0 flex flex-col">
                  <span style={{
                    fontWeight: 700, fontSize: 15, fontFamily: 'sans-serif',
                    color: isMe ? '#C9A227' : isTop3 ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.80)',
                    letterSpacing: '0.01em',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {entry.displayName}
                    {isMe && (
                      <span style={{ fontSize: 12, fontFamily: 'monospace', color: 'rgba(201,162,39,0.55)', marginLeft: 4 }}>
                        (you)
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: 12, fontFamily: 'var(--font-num)', fontWeight: 600, flexShrink: 0, color: entryRank.color }}>
                    LVL {entryLevel.level} · {entry.handsPlayed} hands
                  </span>
                </div>

                {/* Stat value */}
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <span style={{
                    fontSize: 14, fontWeight: 900, fontFamily: 'var(--font-num)',
                    color: isMe ? '#FFD700' : '#C9A227CC',
                    letterSpacing: '0.02em',
                    textShadow: isTop3 ? '0 0 8px rgba(201,162,39,0.40)' : 'none',
                  }}>
                    {entry.lifetimeProfit >= 0 ? '+' : ''}{entry.lifetimeProfit.toLocaleString()}
                  </span>
                  <div style={{ fontSize: 12, fontFamily: 'monospace', color: 'rgba(255,255,255,0.45)' }}>PROFIT</div>
                </div>
              </div>
            );
          })}
        </div>

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* FOOTER                                                          */}
        {/* ══════════════════════════════════════════════════════════════ */}

      </div>
    </div>
  );
}
