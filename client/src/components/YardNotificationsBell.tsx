import { useState } from 'react';
import { useLocation } from 'wouter';
import { Bell, X } from 'lucide-react';
import { useBonusStatus } from '@/lib/useBonusStatus';
import {
  buildYardNotifications,
  hasActionableNotification,
  type YardNotificationItem,
} from '@/lib/yardNotifications';

// ─── Yard notifications bell (Batch 4, F12) ─────────────────────────────────
// The bell used to navigate straight to /missions. It now opens a panel
// aggregating live, already-fetched state (see lib/yardNotifications) —
// there is no server notifications feed to render. Pages that hold richer
// state (Home: quests, daily chain) pass `items` in; anywhere else the
// fallback bell builds its items from the bonus-status hook alone.

function NotificationsPanel({ items, onClose, onSelect }: {
  items: YardNotificationItem[];
  onClose: () => void;
  onSelect: (item: YardNotificationItem) => void;
}) {
  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 80 }}
      data-testid="yard-notifications-backdrop"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Notifications"
        data-testid="yard-notifications-panel"
        onClick={event => event.stopPropagation()}
        style={{
          position: 'absolute', top: 76, right: 12, left: 12, maxWidth: 400, marginLeft: 'auto',
          background: 'rgba(10,10,16,0.97)', backdropFilter: 'blur(16px)',
          border: '1px solid rgba(201,162,39,0.35)', borderRadius: 16,
          boxShadow: '0 12px 40px rgba(0,0,0,0.65)', overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <span style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 800, color: '#C9A227', letterSpacing: '0.16em' }}>NOTIFICATIONS</span>
          <button type="button" aria-label="Close notifications" onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.6)', cursor: 'pointer', display: 'flex', padding: 4 }}>
            <X size={18} />
          </button>
        </div>
        {items.length === 0 ? (
          <div data-testid="notifications-empty" style={{ padding: '20px 16px', color: 'rgba(255,255,255,0.65)', fontSize: 13, textAlign: 'center' }}>
            All caught up — nothing is waiting on you right now.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {items.map(item => (
              <button
                key={item.id}
                type="button"
                data-testid={`notification-${item.id}`}
                onClick={() => onSelect(item)}
                style={{
                  display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left',
                  padding: '12px 16px', background: 'none', border: 'none',
                  borderBottom: '1px solid rgba(255,255,255,0.05)', cursor: 'pointer',
                }}
              >
                <span style={{ fontWeight: 800, fontSize: 13, color: item.actionable ? '#F0B829' : 'rgba(255,255,255,0.85)' }}>
                  {item.title}
                </span>
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.60)' }}>{item.body}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function BellButton({ dot, readOnly, onClick }: { dot: boolean; readOnly?: boolean; onClick: () => void }) {
  return (
    <button className="yard-header-bell" type="button" disabled={readOnly} aria-label="Open notifications" onClick={onClick}>
      <Bell size={21} />
      {dot && <i aria-label="Notifications waiting" />}
    </button>
  );
}

function FallbackBell({ dotOverride, missionDot, readOnly }: {
  dotOverride?: boolean; missionDot: boolean; readOnly?: boolean;
}) {
  const [, navigate] = useLocation();
  const bonusStatus = useBonusStatus();
  const [open, setOpen] = useState(false);
  const items = buildYardNotifications({
    hourly: bonusStatus?.hourly ?? null,
    rescue: bonusStatus?.rescue ?? null,
    starterKitAvailable: bonusStatus != null && bonusStatus.welcomeKitClaimed === false,
  });
  const dot = dotOverride ?? (hasActionableNotification(items) || missionDot);
  const handleSelect = (item: YardNotificationItem) => {
    setOpen(false);
    if (item.route) navigate(item.route);
    else if (item.action === 'starter') navigate('/');
    else navigate('/bonus');
  };
  return (
    <>
      <BellButton dot={dot} readOnly={readOnly} onClick={() => setOpen(true)} />
      {open && <NotificationsPanel items={items} onClose={() => setOpen(false)} onSelect={handleSelect} />}
    </>
  );
}

export function YardNotificationsBell({ items, onSelect, dotOverride, missionDot, readOnly }: {
  items?: YardNotificationItem[];
  onSelect?: (item: YardNotificationItem) => void;
  dotOverride?: boolean;
  missionDot: boolean;
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!items) {
    return <FallbackBell dotOverride={dotOverride} missionDot={missionDot} readOnly={readOnly} />;
  }
  const dot = dotOverride ?? hasActionableNotification(items);
  const handleSelect = (item: YardNotificationItem) => {
    setOpen(false);
    onSelect?.(item);
  };
  return (
    <>
      <BellButton dot={dot} readOnly={readOnly} onClick={() => setOpen(true)} />
      {open && <NotificationsPanel items={items} onClose={() => setOpen(false)} onSelect={handleSelect} />}
    </>
  );
}
