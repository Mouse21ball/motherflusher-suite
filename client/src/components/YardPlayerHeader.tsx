import { useLocation } from 'wouter';
import { Bell, Coins, Crown, Plus } from 'lucide-react';
import { ensurePlayerIdentity, getAvatarInitials, resolveAvatarSrc, resolvePlayerDisplayName } from '@/lib/persistence';
import { getLevelInfo, getRankForLevel } from '@/lib/progression';
import { useServerProfile } from '@/lib/useServerProfile';
import { useYardMissionBadge } from '@/lib/yardMissionBadge';
import { AvatarWithFrame } from '@/components/ui/AvatarWithFrame';
import { YardNotificationsBell } from '@/components/YardNotificationsBell';
import type { YardNotificationItem } from '@/lib/yardNotifications';
import '@/yard-reskin.css';

export function YardPlayerHeader({ notifications, onNotificationSelect, actions, notificationDot, readOnly = false }: {
  notifications?: YardNotificationItem[];
  onNotificationSelect?: (item: YardNotificationItem) => void;
  actions?: React.ReactNode; notificationDot?: boolean; readOnly?: boolean;
}) {
  const [, navigate] = useLocation();
  const { profile, loadError } = useServerProfile();
  const cachedMissionDot = useYardMissionBadge(profile?.profileId);
  const identity = ensurePlayerIdentity();
  // P4: never let the generic server seed ('Player') outrank the handle
  // the player actually picked — see resolvePlayerDisplayName.
  const name = resolvePlayerDisplayName({
    identityName: identity.name,
    serverDisplayName: profile?.displayName,
    hasAuth: profile?.hasAuth,
  });
  const levelInfo = getLevelInfo(profile?.xp ?? 0);
  const level = profile?.level ?? levelInfo.level;
  const rank = getRankForLevel(level);
  const frame = profile?.equippedFrameId ? `/cosmetics/frames/${profile.equippedFrameId.replace(/_/g, '-')}.png` : null;
  return <header className="yard-player-header">
    <button className="yard-player-avatar" type="button" disabled={readOnly} onClick={() => navigate('/profile')} aria-label="Open player profile">
      <AvatarWithFrame avatarSrc={resolveAvatarSrc(profile?.equippedAvatarId, profile?.avatarId)} frameSrc={frame}
        initials={getAvatarInitials(name)} initialsColor="#FDE68A" size={72} />
      <span className="yard-header-crown" aria-hidden="true"><Crown size={15} fill="currentColor" /></span>
    </button>
    <button className="yard-player-identity" type="button" disabled={readOnly} onClick={() => navigate('/profile')}>
      <strong>{name}</strong>
      <span>LV {level} <i>·</i> {rank.name}</span>
      <span className="yard-player-xp"><i style={{ width: `${Math.round(levelInfo.progress * 100)}%` }} /></span>
    </button>
    <div className="yard-player-wallet">
      <div className="yard-player-balance"><span><Coins size={16} />CHIPS</span>{!profile && loadError ? (
        // Profile failed to load: never render a fake $0 — that is
        // indistinguishable from a genuinely broke player (the Tammy bug).
        <strong data-testid="text-bankroll-unavailable" title="Your balance couldn't be loaded. Check your connection and try again.">FAILED TO LOAD</strong>
      ) : (
        <strong data-testid={profile?.chipBalance === 0 ? undefined : 'text-bankroll'}>${(profile?.chipBalance ?? 0).toLocaleString()}</strong>
      )}<button type="button" disabled={readOnly} aria-label="Get chips" onClick={() => navigate('/shop')}><Plus size={16} /></button></div>
      <div className="yard-player-balance" data-yard-balance="stripes"><span><Crown size={16} />STRIPES</span>{!profile && loadError ? (
        // Same false-zero guard as CHIPS above: a failed profile load must
        // not render as a genuine 0 Stripes balance.
        <strong data-testid="text-stripes-unavailable" title="Your Stripes balance couldn't be loaded. Check your connection and try again.">FAILED TO LOAD</strong>
      ) : (
        <strong>{(profile?.stripes ?? 0).toLocaleString()}</strong>
      )}<button type="button" disabled={readOnly} aria-label="Get Stripes" onClick={() => navigate('/shop')}><Plus size={16} /></button></div>
    </div>
    <div className="yard-player-actions">{actions}<YardNotificationsBell items={notifications} onSelect={onNotificationSelect} dotOverride={notificationDot} missionDot={cachedMissionDot} readOnly={readOnly} /></div>
  </header>;
}
