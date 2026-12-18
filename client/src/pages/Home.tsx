import { useState, useEffect, useCallback, useRef, useReducer } from 'react';
import { Link, useLocation } from 'wouter';
import { isPracticeModeId } from '@/lib/practiceRoute';
import { getStripeGoal } from '@/lib/stripeGoal';
import {
  ensurePlayerIdentity,
  getAvatarInitials,
  getAvatarColor,
  resolveAvatarSrc,
  getAllChips,
  getHandHistory,
  getPlayerStats,
} from '@/lib/persistence';
import {
  getProgression,
  getLevelInfo,
  getRankForLevel,
  clearNewAchievements,
  initProgressionBaseline,
  ACHIEVEMENT_MAP,
  type Achievement,
} from '@/lib/progression';
import { generateTableCode } from '@/lib/tableSession';
import {
  MATCHMAKING_IDLE, matchmakingReducer, matchmakingBusy, resolveMatchmaking,
  pickQuickJoinTable, readLastMode, recordLastMode, seatedModeId,
  SEATED_MODE_PATH, SEATED_MODE_NAME,
  type MatchmakingState, type SeatedModeId,
} from '@/lib/matchmaking';
import { MatchmakingOverlay } from '@/components/MatchmakingOverlay';
import { getTableExitMessage, getTableExitTarget } from '@/lib/tableConnectionHealth';
import { PrivateTableSetup } from '@/components/PrivateTableSetup';
import {
  isHourlyReady,
} from '@/lib/retention';
import { DailyBonusCalendarModal } from '@/components/DailyBonusCalendarModal';
import { YardMap } from '@/components/YardMap';
import { ChainLinks } from '@/components/ChainLinks';
import { CommissaryWheel } from '@/components/CommissaryWheel';
import { HourlyBonusModal } from '@/components/HourlyBonusModal';
import { StarterPackModal } from '@/components/StarterPackModal';
import { AvatarWithFrame } from '@/components/ui/AvatarWithFrame';
import { HowToPlay } from '@/components/ui/HowToPlay';
import { useServerProfile } from '@/lib/useServerProfile';
import { apiUrl } from '@/lib/apiConfig';
import { apiFetch } from '@/lib/session';
import { track, fire2, trackHomeViewed } from '@/lib/analytics';
import { startMenuReview } from '@/lib/reviewFlow';
import { MusicButton } from '@/components/MusicButton';
import { DEFAULT_STAKE_TIER_ID, getStakeTierId, STAKE_TIERS, type StakeTierId } from '@shared/stakeTiers';
import { isYardHours, yardHoursWindow, yardHoursCountdownLabel } from '@shared/yardHours';
import { shouldShowHomeChipRecovery, homeRescueBannerState } from './homeChipRecovery';
import { RESCUE_SEATED_COPY, rescueClaimErrorFrom, rescueClaimErrorMessage } from '../lib/rescueClaim';
import { useBonusStatus } from '@/lib/useBonusStatus';
import { consumePlayMode, hasInvalidPlayParam, getRefCode, PLAY_MODE_PATH } from '@/lib/deepLink';
import { publishYardBonusBadge } from '@/lib/yardBonusBadge';
import { MODE_PLACEHOLDER_ASSETS } from '@/lib/modePlaceholders';
import badugiArt from '@/assets/home/badugi.png';
import flushedUpArt from '@/assets/home/flushed-up.png';
import ladyLuckArt from '@/assets/home/lady-luck.png';
import boxChevyArt from '@/assets/home/box-chevy.png';
import { YardBottomNav } from '@/components/YardBottomNav';
import { YardPlayerHeader } from '@/components/YardPlayerHeader';
import { YardRewardFlight } from '@/components/YardRewardFlight';
import { publishYardMissionBadge } from '@/lib/yardMissionBadge';
import { buildYardNotifications, hasActionableNotification, type YardNotificationItem } from '@/lib/yardNotifications';
import { useTableBackground } from '@/lib/useTableBackground';
import { RefreshCw, ArrowRight, Medal, Crown, Trophy, Target } from 'lucide-react';
import '@/yard-reskin.css';

// ── Quest types (inline) ──────────────────────────────────────────────────────

interface QuestData {
  claimed:           string[];
  handsPlayed:       number;
  handsPlayedBadugi: number;
  handsPlayedFlushedUp: number;
  handsPlayedLadyLuck: number;
  handsPlayedBoxChevy: number;
}

function questHandsForMode(d: QuestData, modeId: string | null): number {
  if (!modeId)             return d.handsPlayed;
  if (modeId === 'badugi') return d.handsPlayedBadugi;
  if (modeId === 'flushed_up') return d.handsPlayedFlushedUp;
  if (modeId === 'lady_luck') return d.handsPlayedLadyLuck;
  if (modeId === 'box_chevy') return d.handsPlayedBoxChevy;
  return d.handsPlayed;
}

// ── Quest constants (mirrors server) ─────────────────────────────────────────

const HOME_DAILY_QUESTS: Record<number, { questId: string; description: string; modeId: string | null; requiredHands: number; stripes: number }> = {
  1: { questId: 'daily_monday',    description: 'Play 10 hands in Badugi',              modeId: 'badugi', requiredHands: 10, stripes: 5 },
  2: { questId: 'daily_tuesday',   description: 'Play 10 hands in Flushed Up',          modeId: 'flushed_up', requiredHands: 10, stripes: 5 },
  3: { questId: 'daily_wednesday', description: 'Play 10 hands in Lady Luck',           modeId: 'lady_luck', requiredHands: 10, stripes: 5 },
  4: { questId: 'daily_thursday',  description: 'Play 10 hands in Box Chevy',           modeId: 'box_chevy', requiredHands: 10, stripes: 5 },
  5: { questId: 'daily_friday',    description: 'Play 15 hands in any mode',            modeId: null,     requiredHands: 15, stripes: 5 },
  6: { questId: 'daily_saturday',  description: 'Win 15 hands in any mode',             modeId: null,     requiredHands: 15, stripes: 5 },
  0: { questId: 'daily_sunday',    description: 'Play 10 hands in two different modes', modeId: null,     requiredHands: 10, stripes: 5 },
};

const HOME_MILESTONES = [
  { questId: 'milestone_10',   label: '10',   required: 10,   stripes: 5   },
  { questId: 'milestone_50',   label: '50',   required: 50,   stripes: 10  },
  { questId: 'milestone_100',  label: '100',  required: 100,  stripes: 25  },
  { questId: 'milestone_500',  label: '500',  required: 500,  stripes: 50  },
  { questId: 'milestone_1000', label: '1K',   required: 1000, stripes: 100 },
  { questId: 'milestone_2500', label: '2.5K', required: 2500, stripes: 150 },
  { questId: 'milestone_flushed_up_100', label: 'FLUSH 100', required: 100, stripes: 25, modeId: 'flushed_up' },
  { questId: 'milestone_lady_luck_100', label: 'LADY 100', required: 100, stripes: 25, modeId: 'lady_luck' },
  { questId: 'milestone_box_chevy_100', label: 'CHEVY 100', required: 100, stripes: 25, modeId: 'box_chevy' },
];

// ── Tier badge asset map ──────────────────────────────────────────────────────

function getTierBadgeAsset(tierName: string): string {
  const map: Record<string, string> = {
    'Bronze':   '/tier-bronze.webp',
    'Silver':   '/tier-silver.webp',
    'Gold':     '/tier-gold.webp',
    'Platinum': '/tier-platinum.webp',
    'Diamond':  '/tier-diamond.webp',
    'Master':   '/tier-master.webp',
  };
  return map[tierName] ?? '/tier-bronze.webp';
}

// ── Time until next daily bonus ───────────────────────────────────────────────

function getTimeUntilMidnight(): string {
  const now      = new Date();
  const midnight = new Date(now);
  midnight.setDate(midnight.getDate() + 1);
  midnight.setHours(0, 0, 0, 0);
  const msLeft  = midnight.getTime() - now.getTime();
  const h       = Math.floor(msLeft / (1000 * 60 * 60));
  const m       = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ── Mode definitions ──────────────────────────────────────────────────────────

const MODES = [
  { id: 'badugi',     name: 'BADUGI',       tagline: 'The OG draw game',      path: '/badugi',     color: '#10b981', icon: '/mode-icon-badugi.webp'    },
  { id: 'flushedup',  name: 'FLUSHED UP',    tagline: 'Chase the flush',        path: '/flushedup',  color: '#8b5cf6', icon: MODE_PLACEHOLDER_ASSETS.flushedUpIcon },
  { id: 'box_chevy',  name: 'BOX CHEVY',   tagline: '10 cards. No pairs. Swing.', path: '/box-chevy',  color: '#3b82f6', icon: MODE_PLACEHOLDER_ASSETS.boxChevyIcon },
  { id: 'ladyluck',   name: 'LADY LUCK',    tagline: 'Pick your suit. Run the race.', path: '/ladyluck', color: '#e53935', icon: MODE_PLACEHOLDER_ASSETS.ladyLuckIcon },
] as const;

// Card-specific background images and copy (per spec)
const MODE_CARD_CONFIGS = [
  { id: 'badugi',     bg: badugiArt, color: '#8B5CF6', btnText: '#150A2E', title: 'BADUGI', subtitle: '4-CARD DRAW', tag: '4-CARD DRAW' },
  { id: 'flushedup',  bg: flushedUpArt, color: '#D946EF', btnText: '#150A2E', title: 'FLUSHED UP', subtitle: 'CHASE THE FLUSH', tag: 'CHASE THE FLUSH' },
  { id: 'ladyluck',   bg: ladyLuckArt, color: '#FB7185', btnText: '#150A2E', title: 'LADY LUCK', subtitle: 'PICK YOUR QUEEN', tag: 'PICK YOUR QUEEN', directNav: true },
  { id: 'box_chevy',  bg: boxChevyArt, color: '#F97316', btnText: '#150A2E', title: 'BOX CHEVY', subtitle: '10-CARD LOWBALL', tag: '10-CARD LOWBALL' },
];

// ── Live table browser ────────────────────────────────────────────────────────

interface LiveTableEntry {
  tableId:      string;
  modeId:       string;
  humanCount:   number;
  /** Bot seats, sent explicitly so entry surfaces never blend the counts. */
  botCount?:    number;
  /** Occupied seats (humans + bots) from live server state (Phase 1 / P3). */
  playerCount?: number;
  /** Lady Luck tier (pony/thoroughbred/champion); absent for poker modes. */
  roomType?:    string;
  phase:        string;
  maxPlayers:   number;
  isInviteOnly: boolean;
  stakeTier?: StakeTierId;
}

const LIVE_MODE_INFO: Record<string, { name: string; abbrev: string; color: string; path: string; icon: string; stakes: string }> = {
  badugi:      { name: 'Badugi',        abbrev: 'B',  color: '#10b981', path: '/badugi',     icon: '/mode-icon-badugi.webp',    stakes: '$25 ante' },
  flushed_up:  { name: 'Flushed Up',    abbrev: 'FU', color: '#8b5cf6', path: '/flushedup',  icon: MODE_PLACEHOLDER_ASSETS.flushedUpIcon, stakes: '$25 ante' },
  box_chevy:   { name: 'Box Chevy',     abbrev: 'BX', color: '#3b82f6', path: '/box-chevy',  icon: MODE_PLACEHOLDER_ASSETS.boxChevyIcon, stakes: '$25 ante' },
  ladyluck:    { name: 'Lady Luck',     abbrev: 'LL', color: '#FB7185', path: '/ladyluck',   icon: MODE_PLACEHOLDER_ASSETS.ladyLuckIcon, stakes: '' },
};

function phaseLabel(phase: string): string {
  if (phase === 'WAITING') return 'Open · Join Now';
  if (phase === 'ANTE' || phase === 'DEAL') return 'Starting';
  if (phase.startsWith('DRAW')) return 'Draw';
  if (phase.startsWith('BET')) return 'Betting';
  if (phase.startsWith('HIT')) return 'In Play';
  if (phase === 'DECLARE') return 'Declare';
  if (phase === 'SHOWDOWN') return 'Showdown';
  return 'In Play';
}

const LIVE_TABS = [
  { id: 'all',         label: 'All'    },
  { id: 'badugi',      label: 'Badugi' },
  { id: 'flushed_up',  label: 'Flush'  },
  { id: 'box_chevy',   label: 'Box Chevy'   },
] as const;

// LiveTablesSection kept for reference / join handler usage
function LiveTablesSection({ onJoin }: { onJoin: (modeId: string, tableId: string) => void }) {
  const [tables,    setTables]    = useState<LiveTableEntry[]>([]);
  const [ready,     setReady]     = useState(false);
  const [activeTab, setActiveTab] = useState<string>('all');

  const fetchTables = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/tables'));
      if (res.ok) setTables(await res.json());
    } catch {}
    setReady(true);
  }, []);

  useEffect(() => {
    fetchTables();
    const id = setInterval(fetchTables, 8000);
    return () => clearInterval(id);
  }, [fetchTables]);

  if (!ready) return null;

  const publicTables = tables
    .filter(t => !t.isInviteOnly)
    .sort((a, b) => b.humanCount - a.humanCount);

  const filteredTables = activeTab === 'all'
    ? publicTables
    : publicTables.filter(t => t.modeId === activeTab);

  const tabHasActive = (id: string) =>
    id === 'all' ? publicTables.length > 0 : publicTables.some(t => t.modeId === id);

  return (
    <div className="flex flex-col gap-2.5" data-testid="section-live-tables-legacy">
      <div className="flex gap-1.5 overflow-x-auto pb-0.5" style={{ scrollbarWidth: 'none' } as React.CSSProperties}>
        {LIVE_TABS.map(tab => {
          const active    = activeTab === tab.id;
          const modeColor = tab.id === 'all' ? '#C9A227' : (LIVE_MODE_INFO[tab.id]?.color ?? '#C9A227');
          return (
            <button key={tab.id} onClick={() => setActiveTab(tab.id)}
              data-testid={`tab-live-${tab.id}`}
              className="shrink-0 flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-bold font-mono uppercase tracking-wider transition-all"
              style={{
                background: active ? modeColor + '22' : 'rgba(255,255,255,0.04)',
                border:     `1px solid ${active ? modeColor + '55' : 'rgba(255,255,255,0.08)'}`,
                color:      active ? modeColor : 'rgba(255,255,255,0.35)',
              }}>
              {tab.label}
              {tabHasActive(tab.id) && <span className="w-1 h-1 rounded-full" style={{ background: active ? modeColor : '#10b981' }} />}
            </button>
          );
        })}
      </div>
      {filteredTables.length === 0 && (
       <p className="text-center font-mono py-2" style={{ fontSize: 12, color: 'rgba(255,255,255,0.68)' }}>No tables open.</p>
      )}
      {filteredTables.slice(0, 6).map(table => {
        const info   = LIVE_MODE_INFO[table.modeId] ?? { name: table.modeId, color: '#A0A0B8', path: '/', icon: '', stakes: '' };
        const isFull = table.humanCount >= table.maxPlayers;
        return (
          <button key={`${table.modeId}-${table.tableId}`}
            onClick={() => !isFull && onJoin(table.modeId, table.tableId)}
            disabled={isFull}
            data-testid={`button-join-table-${table.tableId}`}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 border text-left transition-all active:scale-[0.98]"
            style={{
              background:  isFull ? 'rgba(255,255,255,0.03)' : info.color + '0e',
              borderColor: isFull ? 'rgba(255,255,255,0.06)' : info.color + '35',
               opacity:     1,
              cursor:      isFull ? 'default' : 'pointer',
            }}>
            {info.icon && <img src={info.icon} alt={info.name} className="w-8 h-8 object-contain shrink-0" />}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[12px] font-bold" style={{ color: info.color }}>{info.name}</span>
                <span className="font-mono text-[9px] text-white/25" data-testid={`text-live-table-code-${table.tableId}`}>{table.tableId}</span>
              </div>
               <span className="font-mono" style={{ fontSize: 12, color: 'rgba(255,255,255,0.68)' }} data-testid={`text-live-players-${table.tableId}`}>
                {(table.playerCount ?? table.humanCount)}/{table.maxPlayers} · {phaseLabel(table.phase)}
              </span>
               <span className="font-mono" style={{ fontSize: 10, color: 'rgba(201,162,39,0.78)' }} data-testid={`text-live-stakes-${table.tableId}`}>
                 {(() => { const tier = STAKE_TIERS.find(t => t.id === getStakeTierId(table.stakeTier))!; return `${tier.label} · ${tier.minBet} BB`; })()}
               </span>
               {info.stakes && <span className="font-mono" style={{ fontSize: 10, color: 'rgba(255,255,255,0.45)' }}>{info.stakes}</span>}
            </div>
             <div className="shrink-0 px-2.5 py-1 rounded-lg font-bold font-mono uppercase"
               style={{ fontSize: 12, background: isFull ? 'rgba(255,255,255,0.05)' : info.color + '22', color: isFull ? 'rgba(255,255,255,0.68)' : info.color }}>
              {isFull ? 'FULL' : 'JOIN'}
            </div>
          </button>
        );
      })}
    </div>
  );
}

// ── XP sync ──────────────────────────────────────────────────────────────────

function syncXPFromHistory(): void {
  const history = getHandHistory();
  initProgressionBaseline(history.length);
}

// ── Home ─────────────────────────────────────────────────────────────────────

export default function Home() {
  const { background: tableBackground } = useTableBackground();
  const [location, navigate] = useLocation();
  const isMissionsPage = location === '/missions';
  const pullStartY = useRef<number | null>(null);
  const [refreshingMissions, setRefreshingMissions] = useState(false);
  const [missionRefreshSuccess, setMissionRefreshSuccess] = useState(false);
  const homeTracked = useRef(false);
  useEffect(() => {
    if (homeTracked.current) return;
    homeTracked.current = true;
    trackHomeViewed();
  }, []);
  const selectMode = (id: string, path: string, direct: boolean) => {
    fire2("mode_selected", { mode: id });
    if (direct) navigate(path);
    else void navigateToMode(id, path);
  };
  const [showPrivateSetup,   setShowPrivateSetup]   = useState(false);
  const [showOpenTableModal, setShowOpenTableModal] = useState(false);
  // WS5 entry triad: BROWSE filters the live strip to one mode (feed id).
  const [browseMode, setBrowseMode] = useState<string | null>(null);
  const liveTablesRef = useRef<HTMLDivElement | null>(null);
  const browseModeTables = (modeId: string) => {
    setBrowseMode(modeId);
    requestAnimationFrame(() => liveTablesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const [howToPlayMode, setHowToPlayMode] = useState<'badugi' | 'flushedup' | 'box_chevy' | 'ladyluck' | null>(null);
  const [tableExitDismissed, setTableExitDismissed] = useState(false);

  const HOW_TO_PLAY_ID: Record<string, 'badugi' | 'flushedup' | 'box_chevy' | 'ladyluck'> = {
    badugi: 'badugi', flushedup: 'flushedup', box_chevy: 'box_chevy', ladyluck: 'ladyluck',
  };

  const identity    = ensurePlayerIdentity();
  const initials    = getAvatarInitials(identity.name);
  const avatarColor = getAvatarColor(identity.avatarSeed);

  useEffect(() => { syncXPFromHistory(); }, []);

  const [progression, setProgression] = useState(() => getProgression());
  const { profile: serverProfile, loading: profileLoading, loadError: profileLoadError, refetch, applyWalletBalance } = useServerProfile();
  const bonusStatus = useBonusStatus();
  useEffect(() => { void refetch(); }, [refetch]);
  const levelInfo = getLevelInfo(serverProfile?.xp ?? 0);


  // ── P5 first-run sequencing state ────────────────────────────────────────
  // A brand-new player's first Home session used to stack every ask at once:
  // the starter-kit modal auto-opened over the guest nudge banner and the
  // first-hand banner, so the first thing a new player could do was
  // claim/dismiss instead of play. The sequence is now:
  //   1st Home session → play only (quick-join, first-hand CTA, mode cards):
  //                      no auto-opened modal, no nudge banner.
  //   First hand played OR 2nd Home session → the starter-kit modal, alone.
  //   Guest nudge → only after the kit ask has had its turn, and never while
  //                      the starter modal is open.
  const [starterOpen,  setStarterOpen]  = useState(false);
  const [starterShown, setStarterShown] = useState(false);
  const [returningHomePlayer] = useState<boolean>(() => {
    try { return localStorage.getItem('cgp_home_seen') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('cgp_home_seen', '1'); } catch {}
  }, []);

  // ── Guest nudge banner (show once per device for unauthenticated guests) ─────
  const [guestNudgeDismissed, setGuestNudgeDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem('cgp_guest_nudge_dismissed') === '1'; } catch { return false; }
  });
  const isGuestUser   = serverProfile !== null && serverProfile !== undefined && serverProfile.hasAuth === false;
  // ── New-player interruption sequence (Batch 6B, E2) ─────────────────────
  // A brand-new player meets ONE surface before the first SIT DOWN: the
  // guided first-hand card. The starter-kit modal takes the slot on every
  // later visit (or once the first game is played); the guest nudge waits
  // until the kit is claimed or the first game is in. Nothing is removed —
  // the three surfaces are queued instead of stacked.
  const [homeVisitCount] = useState<number>(() => {
    try {
      const n = (parseInt(localStorage.getItem('cgp_home_visit_count') ?? '0', 10) || 0) + 1;
      localStorage.setItem('cgp_home_visit_count', String(n));
      return n;
    } catch { return 1; }
  });
  const playedFirstGame = (serverProfile?.handsPlayed ?? 0) > 0 || getHandHistory().length > 0;
  const kitPending = serverProfile?.welcomeKitClaimed === false;
  const freshFirstVisit = homeVisitCount <= 1 && !playedFirstGame;
  const starterModalDue = kitPending && !freshFirstVisit;

  // P5 first-run sequencing: the guest register nudge also yields while the
  // starter modal itself is open or still due its turn (starterShown).
  const showGuestNudge = isGuestUser && !guestNudgeDismissed && (!kitPending || playedFirstGame)
    && !(serverProfile?.welcomeKitClaimed === false && !starterShown)
    && !starterOpen;
  const dismissGuestNudge = () => {
    try { localStorage.setItem('cgp_guest_nudge_dismissed', '1'); } catch {}
    setGuestNudgeDismissed(true);
  };

  const chipMap    = getAllChips();
  const stats      = getPlayerStats();
  const totalChips = Object.values(chipMap).reduce((a, b) => a + b, 0);

  const displayChips = Math.max(0, serverProfile?.chipBalance ?? totalChips);
  const hasAuthoritativeZeroBalance = shouldShowHomeChipRecovery(serverProfile, profileLoading);

  // Broke rescue (Batch 2, F1): the out-of-chips banner offers the
  // server-authoritative rescue claim. A failed profile load (loadError)
  // never offers it — an unknown balance is not a broke balance.
  const rescueBannerState = homeRescueBannerState(serverProfile, profileLoading, profileLoadError, bonusStatus?.rescue);
  const [rescueClaiming, setRescueClaiming] = useState(false);
  const [rescueError, setRescueError] = useState<string | null>(null);
  const handleClaimRescue = useCallback(async () => {
    if (rescueClaiming || !serverProfile) return;
    setRescueClaiming(true);
    setRescueError(null);
    try {
      const r = await apiFetch(apiUrl(`/api/players/${serverProfile.profileId}/rewards/rescue/claim`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!r.ok) throw await rescueClaimErrorFrom(r);
      const result = await r.json() as { chips: number; newBalance: number };
      applyWalletBalance(result.newBalance);
      void refetch();
    } catch (err) {
      setRescueError(rescueClaimErrorMessage(err));
    } finally {
      setRescueClaiming(false);
    }
  }, [rescueClaiming, serverProfile, applyWalletBalance, refetch]);
  const serverLevel  = serverProfile?.level ?? levelInfo.level;

  const rank        = getRankForLevel(serverLevel);
  const progressPct = Math.round(levelInfo.progress * 100);

  const [dailyBonusCalOpen, setDailyBonusCalOpen] = useState(false);
  const [serverBonusCanClaim,  setServerBonusCanClaim]  = useState<boolean | null>(null);
  const [serverBonusStreakDay, setServerBonusStreakDay] = useState(1);
  const [hourlyOpen,        setHourlyOpen]        = useState(false);
  // starterOpen state lives in the P5 sequencing block above.
  const starterAvailable = serverProfile?.welcomeKitClaimed === false;
  // The kit ask becomes eligible once the player has played a hand or come
  // back for a second Home session — never during the very first session.
  const starterEligible = starterAvailable && (returningHomePlayer || getHandHistory().length > 0);

  // Live tables (30s poll, used for header live count + new live section)
  const [liveTables, setLiveTables] = useState<LiveTableEntry[]>([]);
  const [liveTablesLoaded, setLiveTablesLoaded] = useState(false);
  useEffect(() => {
    const fetchLive = async () => {
      try {
        const res = await fetch(apiUrl('/api/tables'));
        if (res.ok) { setLiveTables(await res.json()); setLiveTablesLoaded(true); }
      } catch {}
    };
    fetchLive();
    const id = setInterval(fetchLive, 30000);
    return () => clearInterval(id);
  }, []);
  const publicTables    = liveTables.filter(t => !t.isInviteOnly).sort((a, b) => b.humanCount - a.humanCount);
  const realPlayerCount = liveTables.reduce((sum, t) => sum + (t.humanCount ?? 0), 0);

  // Yard Hours (8–10 PM ET): banner clock ticks with the tables poll cadence.
  const [yardNow, setYardNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setYardNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);
  const yardWindow = yardHoursWindow(yardNow);
  const yardViewedFired = useRef(false);
  useEffect(() => {
    if (!liveTablesLoaded || yardViewedFired.current) return;
    yardViewedFired.current = true;
    fire2("yard_hours_viewed", { live: yardWindow.live, human_count: realPlayerCount });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveTablesLoaded]);

  const [newAchievements, setNewAchievements] = useState<Achievement[]>(() => {
    const p = getProgression();
    return (p.newAchievements ?? []).map(id => ACHIEVEMENT_MAP.get(id)!).filter(Boolean);
  });

  // ── Quest inline state ──────────────────────────────────────────────────────
  const [questData,     setQuestData]     = useState<QuestData | null>(null);
  const [questClaiming, setQuestClaiming] = useState<string | null>(null);
  const [questToast,    setQuestToast]    = useState<string | null>(null);
  const [rewardFlight, setRewardFlight] = useState<{ id: number; amount: number } | null>(null);

  const fetchQuestData = useCallback(async (pid: string): Promise<boolean> => {
    try {
      const r = await apiFetch(apiUrl(`/api/players/${pid}/quests`));
      if (r.ok) {
        setQuestData(await r.json());
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!serverProfile?.profileId) return;
    fetchQuestData(serverProfile.profileId);
  }, [serverProfile?.profileId, fetchQuestData]);

  useEffect(() => {
    if (!questToast) return;
    const t = setTimeout(() => setQuestToast(null), 3000);
    return () => clearTimeout(t);
  }, [questToast]);

  const claimQuestById = useCallback(async (questId: string, stripes: number) => {
    if (!serverProfile || questClaiming) return;
    setQuestClaiming(questId);
    try {
      const r = await apiFetch(apiUrl(`/api/players/${serverProfile.profileId}/quests/claim`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questId }),
      });
      if (r.ok) {
        const body = await r.json();
        setQuestToast(`+${body.stripesGranted ?? stripes} ◆ Stripes earned!`);
        setRewardFlight(previous => ({ id: (previous?.id ?? 0) + 1, amount: body.stripesGranted ?? stripes }));
        refetch();
        fetchQuestData(serverProfile.profileId);
      } else {
        const err = await r.json().catch(() => ({}));
        setQuestToast(err.error ?? 'Could not claim');
      }
    } catch {
      setQuestToast('Network error');
    } finally {
      setQuestClaiming(null);
    }
  }, [serverProfile, questClaiming, refetch, fetchQuestData]);

  // ── Today's daily quest ─────────────────────────────────────────────────────
  const todayDow          = new Date().getUTCDay();
  const todayQuest        = HOME_DAILY_QUESTS[todayDow];
  const todayQuestHands   = questData ? questHandsForMode(questData, todayQuest?.modeId ?? null) : 0;
  const todayQuestPct     = todayQuest ? Math.min(100, Math.round((todayQuestHands / todayQuest.requiredHands) * 100)) : 0;
  const todayQuestEligible = todayQuestHands >= (todayQuest?.requiredHands ?? 0);
  const todayQuestClaimed  = questData?.claimed.includes(todayQuest?.questId ?? '') ?? false;
  const hasClaimableMissions = (todayQuestEligible && !todayQuestClaimed) || HOME_MILESTONES.some(m =>
    !!questData && !questData.claimed.includes(m.questId) && questHandsForMode(questData, m.modeId ?? null) >= m.required);

  // ── Bell panel items (Batch 4, F12): honest aggregation of the live
  // state already fetched above — bonuses, rescue, starter kit, quests.
  const claimableMilestoneCount = HOME_MILESTONES.filter(m =>
    !!questData && !questData.claimed.includes(m.questId) && questHandsForMode(questData, m.modeId ?? null) >= m.required).length;
  const notificationItems = buildYardNotifications({
    hourly: bonusStatus?.hourly ?? null,
    dailyChainClaimable: serverBonusCanClaim === true,
    dailyChainStreakDay: serverBonusStreakDay,
    rescue: bonusStatus?.rescue ?? null,
    starterKitAvailable: starterAvailable,
    dailyQuest: todayQuest ? {
      description: todayQuest.description,
      stripes: todayQuest.stripes,
      hands: todayQuestHands,
      requiredHands: todayQuest.requiredHands,
      claimed: todayQuestClaimed,
    } : null,
    claimableMilestoneCount,
  });
  const handleNotificationSelect = (item: YardNotificationItem) => {
    if (item.action === 'hourly') { setHourlyOpen(true); return; }
    if (item.action === 'starter') { setStarterOpen(true); return; }
    if (item.route) navigate(item.route);
  };
  useEffect(() => {
    if (serverProfile?.profileId) publishYardMissionBadge(serverProfile.profileId, hasClaimableMissions);
  }, [serverProfile?.profileId, hasClaimableMissions]);
  const refreshMissions = useCallback(async () => {
    if (!serverProfile?.profileId || refreshingMissions) return;
    setRefreshingMissions(true);
    const succeeded = await fetchQuestData(serverProfile.profileId);
    setMissionRefreshSuccess(succeeded);
    window.setTimeout(() => setMissionRefreshSuccess(false), 1500);
    setRefreshingMissions(false);
  }, [serverProfile?.profileId, refreshingMissions, fetchQuestData]);

  // Auto-show starter pack — P5 sequenced: only once the kit ask is eligible
  // (first hand played or a return Home session), only once per page load,
  // and never while another Home modal is already open — one ask at a time.
  useEffect(() => {
    if (!starterEligible || starterShown) return;
    if (starterOpen || dailyBonusCalOpen || hourlyOpen) return;
    setStarterShown(true);
    setStarterOpen(true);
  }, [starterEligible, starterShown, starterOpen, dailyBonusCalOpen, hourlyOpen]);

  // Fetch server-authoritative daily bonus status
  useEffect(() => {
    const identity = ensurePlayerIdentity();
    apiFetch(apiUrl(`/api/players/${identity.id}/daily-bonus/status`))
      .then(r => r.ok ? r.json() : null)
      .then((data: { canClaim: boolean; currentStreakDay: number } | null) => {
        if (data) {
          setServerBonusCanClaim(data.canClaim);
          setServerBonusStreakDay(data.currentStreakDay);
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDailyBonusClaimed = useCallback(
    (_chips: number, _stripes: number, newChipBalance: number, newStripesBalance: number) => {
      setServerBonusCanClaim(false);
      refetch();
      const modes = ['badugi', 'flushed_up', 'box_chevy'];
      for (const modeId of modes) {
        try { localStorage.setItem(`pt_chips_${modeId}`, String(newChipBalance)); } catch {}
      }
      void newStripesBalance;
    },
    [refetch],
  );

  const handleHourlyClose = useCallback(() => {
    setHourlyOpen(false);
  }, []);

  const handleStarterClose = useCallback((claimed?: boolean) => {
    setStarterOpen(false);
    if (claimed) refetch();
  }, [refetch]);

  const handleJoinTable = useCallback((modeId: string, tableId: string) => {
    const info = LIVE_MODE_INFO[modeId];
    if (!info) return;
    recordLastMode(modeId);
    navigate(`${info.path}?t=${tableId}${hasAuthoritativeZeroBalance ? '&watch=1' : ''}`);
  }, [navigate, hasAuthoritativeZeroBalance]);

  // ── WS1 matchmaking status ───────────────────────────────────────────────
  // Honest overlay over the auto-seat lookup: SEARCHING while /api/tables
  // is in flight, MATCHED with real feed counts, BOT TABLE for a fresh
  // code, failure card with retry. Nothing is reserved before navigation,
  // so cancel just abandons the attempt (attempt id + abort guard).
  const [matchmaking, dispatchMatchmaking] = useReducer(matchmakingReducer, MATCHMAKING_IDLE);
  const matchmakingRef = useRef<MatchmakingState>(MATCHMAKING_IDLE);
  matchmakingRef.current = matchmaking;
  const matchmakingAttempt = useRef(0);
  const matchmakingAbort = useRef<AbortController | null>(null);
  const matchmakingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastMode] = useState<SeatedModeId | null>(() => readLastMode());

  const clearMatchmakingTimer = () => {
    if (matchmakingTimer.current) { clearTimeout(matchmakingTimer.current); matchmakingTimer.current = null; }
  };
  useEffect(() => () => { clearMatchmakingTimer(); matchmakingAbort.current?.abort(); }, []);

  /** Show MATCHED/BOT TABLE briefly (a real reached state), then seat. */
  const commitMatchmakingSeat = useCallback((attempt: number, mode: SeatedModeId, url: string) => {
    clearMatchmakingTimer();
    matchmakingTimer.current = setTimeout(() => {
      const s = matchmakingRef.current;
      if ((s.stage === 'matched' || s.stage === 'created') && s.attempt === attempt) {
        recordLastMode(mode);
        dispatchMatchmaking({ type: 'cancel' });
        navigate(url);
      }
    }, 650);
  }, [navigate]);

  const cancelMatchmaking = useCallback(() => {
    const s = matchmakingRef.current;
    if (s.stage !== 'idle') {
      fire2("matchmaking_cancelled", { mode: s.mode, stage: s.stage });
    }
    matchmakingAttempt.current += 1;
    matchmakingAbort.current?.abort();
    clearMatchmakingTimer();
    dispatchMatchmaking({ type: 'cancel' });
  }, []);

  const openFreshTable = useCallback((attempt: number, mode: SeatedModeId, watching: boolean) => {
    const newCode = generateTableCode();
    const url = `${SEATED_MODE_PATH[mode]}?t=${newCode}&qp=1${watching ? '&watch=1' : ''}`;
    fire2("matchmaking_created", { mode, table_id: newCode });
    if (isYardHours()) fire2("yard_hours_seated", { mode, human_count: 1, created: true });
    dispatchMatchmaking({ type: 'created', attempt, tableId: newCode, url });
    commitMatchmakingSeat(attempt, mode, url);
  }, [commitMatchmakingSeat]);

  const navigateToMode = useCallback(async (modeId: string, path: string) => {
    const mode = seatedModeId(modeId);
    if (!mode) { navigate(path); return; }
    if (matchmakingBusy(matchmakingRef.current)) return;
    const watching = hasAuthoritativeZeroBalance;
    const watchQuery = watching ? '&watch=1' : '';
    if (mode === 'badugi') track({ name: 'mode_started', mode: 'badugi' });
    const attempt = ++matchmakingAttempt.current;
    const abort = new AbortController();
    matchmakingAbort.current = abort;
    dispatchMatchmaking({ type: 'start', attempt, mode, watching });
    const outcome = await resolveMatchmaking(mode, watching, async (signal) => {
      const res = await fetch(apiUrl('/api/tables'), { signal });
      if (!res.ok) throw new Error(`tables ${res.status}`);
      return res.json() as Promise<LiveTableEntry[]>;
    }, { signal: abort.signal });
    // Cancelled (or superseded) while searching: stay put, no seat taken.
    if (matchmakingAttempt.current !== attempt) return;
    if (outcome.kind === 'cancelled') return;
    if (outcome.kind === 'matched') {
      const t = outcome.table;
      const url = `${path}?t=${t.tableId}${watchQuery}`;
      fire2("matchmaking_matched", { mode, table_id: t.tableId, human_count: t.humanCount, bot_count: t.botCount ?? 0 });
      if (isYardHours()) fire2("yard_hours_seated", { mode, human_count: t.humanCount, created: false });
      dispatchMatchmaking({ type: 'matched', attempt, tableId: t.tableId, humanCount: t.humanCount, botCount: t.botCount ?? 0, url });
      commitMatchmakingSeat(attempt, mode, url);
    } else if (outcome.kind === 'created') {
      openFreshTable(attempt, mode, watching);
    } else {
      fire2("matchmaking_failed", { mode, reason: outcome.reason });
      dispatchMatchmaking({ type: 'failed', attempt, reason: outcome.reason });
    }
  }, [navigate, hasAuthoritativeZeroBalance, commitMatchmakingSeat, openFreshTable]);

  // Guest deep link: ?play=<mode> seats directly once the guest profile is
  // bootstrapped (age gate already passed in WelcomeGate). Consumed once;
  // invalid play param falls through to normal Home.
  const playIntentHandled = useRef(false);
  useEffect(() => {
    if (playIntentHandled.current || !serverProfile?.profileId) return;
    playIntentHandled.current = true;
    if (hasInvalidPlayParam(window.location.search)) {
      fire2("deep_link_invalid", { kind: "play" });
      return;
    }
    const mode = consumePlayMode();
    if (!mode) return;
    fire2("deep_link_opened", { kind: "play", mode, ref_code: getRefCode() ?? undefined });
    if (mode === 'lady_luck') { navigate(PLAY_MODE_PATH[mode]); return; }
    void navigateToMode(mode, PLAY_MODE_PATH[mode]);
  }, [serverProfile?.profileId, navigate, navigateToMode]);

  const retryMatchmaking = useCallback(() => {
    const s = matchmakingRef.current;
    if (s.stage !== 'failed') return;
    dispatchMatchmaking({ type: 'cancel' });
    matchmakingRef.current = MATCHMAKING_IDLE;
    void navigateToMode(s.mode, SEATED_MODE_PATH[s.mode]);
  }, [navigateToMode]);

  const freshFromFailure = useCallback(() => {
    const s = matchmakingRef.current;
    if (s.stage !== 'failed') return;
    openFreshTable(s.attempt, s.mode, s.watching);
  }, [openFreshTable]);

  const dismissAchievement = useCallback((id: string) => {
    setNewAchievements(prev => prev.filter(a => a.id !== id));
    clearNewAchievements();
  }, []);

  // Suppress unused-var lint on stats (kept for existing logic parity)
  void stats;

  const canClaimBonus = serverBonusCanClaim === true;
  useEffect(() => {
    if (serverProfile?.profileId) publishYardBonusBadge(serverProfile.profileId, canClaimBonus);
  }, [serverProfile?.profileId, canClaimBonus]);

  const stripes = serverProfile?.stripes ?? 0;
  const { label: stripeGoalLabel, progress: stripeGoalPct } = getStripeGoal(stripes);

  // ── P5 quick-join ────────────────────────────────────────────────────────
  // One-tap seat above the mode cards. Returning players (last mode on
  // record) get their game's best open table, else a fresh table in that
  // mode. First-ever players keep the original behavior exactly (D-02
  // undecided): most populated open public table across seated modes,
  // fresh Badugi fallback.
  const quickJoinTable = pickQuickJoinTable(publicTables, lastMode);
  const quickJoinInfo = quickJoinTable ? LIVE_MODE_INFO[quickJoinTable.modeId] : null;
  const handleQuickJoin = useCallback(() => {
    if (matchmakingBusy(matchmakingRef.current)) return;
    const targetMode = quickJoinTable ? seatedModeId(quickJoinTable.modeId) : lastMode;
    fire2("quick_play_tapped", { mode: targetMode ?? 'badugi', matched: Boolean(quickJoinTable) });
    if (quickJoinTable && quickJoinInfo && targetMode) {
      // Matched from the live feed already on screen — show the real
      // counts, then seat. Cancel in this window takes no seat.
      const watching = hasAuthoritativeZeroBalance;
      const attempt = ++matchmakingAttempt.current;
      const url = `${quickJoinInfo.path}?t=${quickJoinTable.tableId}${watching ? '&watch=1' : ''}`;
      dispatchMatchmaking({ type: 'start', attempt, mode: targetMode, watching });
      fire2("matchmaking_matched", { mode: targetMode, table_id: quickJoinTable.tableId, human_count: quickJoinTable.humanCount, bot_count: quickJoinTable.botCount ?? 0 });
      if (isYardHours()) fire2("yard_hours_seated", { mode: targetMode, human_count: quickJoinTable.humanCount, created: false });
      dispatchMatchmaking({ type: 'matched', attempt, tableId: quickJoinTable.tableId, humanCount: quickJoinTable.humanCount, botCount: quickJoinTable.botCount ?? 0, url });
      commitMatchmakingSeat(attempt, targetMode, url);
      return;
    }
    const mode = lastMode ?? 'badugi';
    void navigateToMode(mode, SEATED_MODE_PATH[mode]);
  }, [quickJoinTable, quickJoinInfo, lastMode, hasAuthoritativeZeroBalance, commitMatchmakingSeat, navigateToMode]);

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <>
    <MatchmakingOverlay state={matchmaking} onCancel={cancelMatchmaking} onRetry={retryMatchmaking} onOpenFresh={freshFromFailure} />
    {/* ── Fixed background ──────────────────────────────────────────────────── */}
    <div style={{ position: 'fixed', inset: 0, zIndex: 0, backgroundImage: `url('${tableBackground.url}')`, backgroundSize: 'cover', backgroundPosition: 'center top' }} />
    <div style={{ position: 'fixed', inset: 0, zIndex: 0, background: 'rgba(0,0,0,0.55)' }} />

    <div className={`yard-page${isMissionsPage ? ' is-missions-page' : ''}`} style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>

      {/* ── Sticky header ─────────────────────────────────────────────────────── */}
      <YardPlayerHeader notifications={notificationItems} onNotificationSelect={handleNotificationSelect} notificationDot={hasActionableNotification(notificationItems)} actions={<>
        <button className="yard-header-action" type="button" onClick={() => navigate('/leaderboard')} aria-label="Leaderboard">
          <Trophy size={20} color="#FBBF24" />
        </button>
        <MusicButton size={40} popoverAlign="right" popoverDirection="down" />
      </>} />

      {/* ── Toasts ────────────────────────────────────────────────────────────── */}
      {newAchievements.length > 0 && (
        <div style={{ position: 'fixed', top: 68, right: 12, zIndex: 60, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 280 }}>
          {newAchievements.map(ach => (
            <button key={ach.id} onClick={() => dismissAchievement(ach.id)} data-testid={`toast-achievement-${ach.id}`}
              style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(10,10,16,0.96)', backdropFilter: 'blur(16px)', border: '1px solid rgba(201,162,39,0.35)', borderRadius: 14, padding: '10px 12px', cursor: 'pointer', textAlign: 'left' }}>
              <span style={{ fontSize: 20 }}>{ach.icon}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'monospace', fontSize: 8, color: 'rgba(201,162,39,0.75)', textTransform: 'uppercase', letterSpacing: '0.10em', marginBottom: 2 }}>Achievement Unlocked</div>
                <div style={{ fontWeight: 800, color: 'white', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ach.name}</div>
              </div>
              <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 10, color: '#10b981' }}>+{ach.xpReward} XP</div>
            </button>
          ))}
        </div>
      )}
      {!isMissionsPage && hasAuthoritativeZeroBalance && <div className="yard-zero-wallet">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <span data-testid="text-bankroll">You're out of chips</span>
          {rescueBannerState === 'cooldown' && bonusStatus?.rescue?.nextAt && (
            <span style={{ fontSize: 12 }}>Broke rescue claimed — next rescue {new Date(bonusStatus.rescue.nextAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          )}
          {bonusStatus?.rescue?.blockedBy === 'seated' && !profileLoadError && (
            <span style={{ fontSize: 12 }}>{RESCUE_SEATED_COPY}</span>
          )}
          {bonusStatus?.hourly.available && (
            <span style={{ fontSize: 12 }}>Hourly bonus ready: +{bonusStatus.hourly.chips.toLocaleString()} chips in the Bonus Center</span>
          )}
          {bonusStatus && !bonusStatus.hourly.available && bonusStatus.hourly.nextAt && (
            <span style={{ fontSize: 12 }}>Next hourly bonus {new Date(bonusStatus.hourly.nextAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
          )}
          {rescueError && <span style={{ fontSize: 12, color: '#FCA5A5' }}>{rescueError}</span>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rescueBannerState === 'claim' && (
            <button type="button" data-testid="button-home-claim-rescue" disabled={rescueClaiming} onClick={() => void handleClaimRescue()}>
              {rescueClaiming ? 'CLAIMING…' : `CLAIM ${(bonusStatus?.rescue?.chips ?? 1000).toLocaleString()} RESCUE`}
            </button>
          )}
          <button type="button" data-testid="button-home-get-chips" onClick={() => navigate('/shop')}>GET CHIPS</button>
        </div>
      </div>}
      {rewardFlight && <YardRewardFlight key={rewardFlight.id} amount={rewardFlight.amount} />}
      {questToast && (
        <div style={{ position: 'fixed', bottom: 96, left: '50%', transform: 'translateX(-50%)', background: 'rgba(12,8,24,0.96)', backdropFilter: 'blur(16px)', border: '1.5px solid rgba(201,162,39,0.55)', borderRadius: 12, padding: '10px 22px', color: '#F0B829', fontFamily: 'monospace', fontWeight: 800, fontSize: 13, zIndex: 9999, whiteSpace: 'nowrap', boxShadow: '0 8px 32px rgba(0,0,0,0.60)' }}>
          {questToast}
        </div>
      )}

      {/* ── Modals ────────────────────────────────────────────────────────────── */}
      <DailyBonusCalendarModal open={dailyBonusCalOpen} onClose={() => setDailyBonusCalOpen(false)} onClaimed={handleDailyBonusClaimed} />
      {/* Detroit 2026-10-16: Commissary Wheel replaces plain hourly modal */}
      <CommissaryWheel open={hourlyOpen} onClose={handleHourlyClose} />
      <StarterPackModal open={starterOpen} onClose={handleStarterClose} onRefetchProfile={refetch} />
      {howToPlayMode && <HowToPlay modeId={howToPlayMode} onClose={() => setHowToPlayMode(null)} />}

      {/* ── Scrollable content ────────────────────────────────────────────────── */}
      {isMissionsPage && <main className="yard-missions-screen" onTouchStart={event => { if (event.currentTarget.scrollTop <= 0) pullStartY.current = event.touches[0]?.clientY ?? null; }}
        onTouchEnd={event => { const start = pullStartY.current; pullStartY.current = null; if (start != null && event.changedTouches[0] && event.changedTouches[0].clientY - start > 72) void refreshMissions(); }}>
        <div className="yard-missions-titlebar">
          <div><span>THE YARD / OBJECTIVES</span><h1>MISSIONS</h1></div>
          <button type="button" aria-label="Refresh missions" onClick={() => void refreshMissions()} disabled={refreshingMissions}>
            <RefreshCw size={19} className={refreshingMissions ? 'is-refreshing' : ''} />
          </button>
        </div>
        <div className={`yard-refresh-flight${missionRefreshSuccess ? ' is-visible' : ''}`} aria-live="polite">
          {missionRefreshSuccess ? 'MISSIONS REFRESHED' : refreshingMissions ? 'CHECKING THE BOARD' : ''}
        </div>
        <section className="yard-mission-group">
          <div className="yard-section-heading"><h2>DAILY MISSIONS</h2><span>ONE CONTRACT · RESET EACH DAY</span></div>
          {todayQuest && (() => {
            const modeId = todayQuest.modeId === 'flushed_up' ? 'flushedup' : todayQuest.modeId ?? 'badugi';
            const artwork = MODE_CARD_CONFIGS.find(mode => mode.id === modeId) ?? MODE_CARD_CONFIGS[0];
            // Detroit 2026-10-12: don't show 0/10 while loading — show … instead
            const hands = questData ? Math.min(todayQuestHands, todayQuest.requiredHands) : null;
            const claimed = todayQuestClaimed;
            const eligible = todayQuestEligible && !claimed;
            return <article className="yard-mission-card">
              <img className="yard-mission-art" src={artwork.bg} alt="" />
              <div className="yard-mission-copy">
                <span className="yard-mission-mode">{artwork.title}</span>
                <h3>{todayQuest.description}</h3>
                <div className="yard-mission-progress"><span>{hands === null ? '…' : `${hands}/${todayQuest.requiredHands}`}</span><span>+{todayQuest.stripes} STRIPES</span></div>
                <div className="yard-mission-track"><i style={{ width: `${hands === null ? 0 : todayQuestPct}%` }} /></div>
              </div>
              {claimed ? <button type="button" className="yard-mission-state is-done" disabled>DONE</button>
                : eligible ? <button type="button" className="yard-mission-state is-claim" disabled={!!questClaiming} onClick={() => void claimQuestById(todayQuest.questId, todayQuest.stripes)}>{questClaiming === todayQuest.questId ? 'CLAIMING' : 'CLAIM'}</button>
                : <button type="button" className="yard-mission-state is-go" onClick={() => { const target = MODES.find(mode => mode.id === modeId); if (target) void navigateToMode(modeId, target.path); else navigate('/'); }}>GO NOW <ArrowRight size={16} /></button>}
            </article>;
          })()}
        </section>
        <section className="yard-mission-group">
          <div className="yard-section-heading"><h2>WEEKLY MISSIONS</h2><span>LONGER RUN · NO ACTIVE CONTRACTS</span></div>
          <div className="yard-weekly-empty"><div className="yard-empty-emblem"><Medal size={22} /></div><div><strong>Weekly missions coming soon</strong><p>New weekly objectives drop soon. Your daily contract is live above.</p></div></div>
        </section>
        <section className="yard-mission-group yard-career-group">
          <div className="yard-section-heading"><h2>CAREER MILESTONES</h2><span>ALL-TIME PROGRESS</span></div>
          <div className="yard-career-list">{HOME_MILESTONES.map(m => {
            const total = questData ? questHandsForMode(questData, m.modeId ?? null) : 0;
            const complete = total >= m.required;
            const claimed = questData?.claimed.includes(m.questId) ?? false;
            const pct = Math.min(100, Math.round(total / m.required * 100));
            return <article className="yard-career-row" key={m.questId}>
              <div className="yard-career-copy"><strong>{m.modeId ? m.label.replace(' 100', '') : `${m.required.toLocaleString()} HANDS`}</strong><span>{Math.min(total,m.required).toLocaleString()} / {m.required.toLocaleString()}</span><div className="yard-mission-track"><i style={{ width: `${pct}%` }} /></div></div>
              {claimed ? <button className="yard-mission-state is-done" disabled>DONE</button>
                : complete ? <button className="yard-mission-state is-claim" disabled={!!questClaiming} onClick={() => void claimQuestById(m.questId, m.stripes)}>CLAIM</button>
                  : <span className="yard-career-reward">+{m.stripes} STRIPES</span>}
            </article>;
          })}</div>
        </section>
      </main>}
      <div className={`yard-home-regular${isMissionsPage ? ' is-hidden' : ''}`} style={{ flex: 1, paddingBottom: 140 }}>
        <div style={{ width: '100%', maxWidth: 1100, margin: '0 auto' }}>

          {/* ══ GUEST NUDGE BANNER ═══════════════════════════════════════════════ */}
          {showGuestNudge && (
            <div data-testid="banner-guest-nudge"
              style={{ margin: '10px 14px 2px', padding: '12px 14px 12px 16px', background: 'linear-gradient(135deg,rgba(201,162,39,0.12),rgba(10,10,16,0.80))', border: '1px solid rgba(201,162,39,0.30)', borderLeft: '3px solid #C9A227', borderRadius: 12, display: 'flex', alignItems: 'flex-start', gap: 12, backdropFilter: 'blur(12px)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 12, color: '#C9A227', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 3 }}>
                  LOCK IN YOUR SPOT
                </div>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.70)', lineHeight: 1.4 }}>
                  You're playing as a guest. Create a free account and your chips, stats, and streak never disappear.
                </div>
                <button
                  onClick={() => navigate('/profile')}
                  data-testid="btn-guest-nudge-cta"
                  style={{ marginTop: 8, padding: '10px 16px', minHeight: 44, background: '#C9A227', color: '#0A0A10', fontFamily: 'monospace', fontWeight: 800, fontSize: 12, letterSpacing: '0.06em', borderRadius: 6, border: 'none', cursor: 'pointer' }}>
                  CREATE ACCOUNT
                </button>
              </div>
              <button onClick={dismissGuestNudge} data-testid="btn-guest-nudge-dismiss"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.30)', fontSize: 18, lineHeight: 1, padding: 0, width: 44, height: 44, margin: '-8px -8px 0 0', flexShrink: 0 }}
                aria-label="Dismiss">✕</button>
            </div>
          )}

          {/* ══ FIRST HAND CTA — Detroit 2026-10-16: guided onboarding for new players ══ */}
          {/* Batch 6B, E2: hidden while the starter-kit modal holds the
              interruption slot, so a new player never meets both at once. */}
          {starterAvailable && !starterModalDue && (
            <div data-testid="banner-first-hand"
              style={{ margin: '10px 14px 2px', padding: '20px 18px', background: 'linear-gradient(135deg,rgba(201,162,39,0.22),rgba(88,40,180,0.25),rgba(10,10,16,0.85))', border: '2px solid rgba(201,162,39,0.55)', borderRadius: 16, textAlign: 'center', backdropFilter: 'blur(12px)', boxShadow: '0 8px 32px rgba(201,162,39,0.15)' }}>
              <div style={{ fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 900, fontSize: 22, color: '#F0B829', letterSpacing: '1px', marginBottom: 6, textShadow: '0 2px 12px rgba(0,0,0,0.8)' }}>
                RUN YOUR FIRST HAND
              </div>
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.75)', lineHeight: 1.5, marginBottom: 14, maxWidth: 320, margin: '0 auto 14px' }}>
                Learn Badugi in 60 seconds. Play against bots, we'll coach you through every step.
              </div>
              <button
                onClick={() => { fire2("practice_started", { mode: 'badugi', guided: true }); navigate('/practice/badugi?guided=true'); }}
                data-testid="btn-first-hand-cta"
                style={{ padding: '14px 48px', background: 'linear-gradient(135deg,#F0B829,#C9A227)', color: '#0A0A10', fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 900, fontSize: 18, letterSpacing: '2px', borderRadius: 12, border: 'none', cursor: 'pointer', boxShadow: '0 4px 20px rgba(240,184,41,0.4)' }}>
                RUN IT →
              </button>
              <div style={{ fontFamily: 'monospace', fontSize: 10, color: 'rgba(255,215,0,0.5)', marginTop: 10, letterSpacing: '0.06em' }}>
                +2,500 CHIP WELCOME KIT ON COMPLETION
              </div>
            </div>
          )}

          {/* ══ PLAYER AREA — floating, no box ═══════════════════════════════════ */}
          <button className="yard-home-player-area" onClick={() => navigate('/profile')} data-testid="button-profile-strip"
            style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 16px 14px', width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
            <AvatarWithFrame
              avatarSrc={resolveAvatarSrc(serverProfile?.equippedAvatarId, serverProfile?.avatarId)}
              frameSrc={serverProfile?.equippedFrameId ? `/cosmetics/frames/${serverProfile.equippedFrameId.replace(/_/g, '-')}.png` : null}
              initials={initials} initialsColor="#F0B829" size={68} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <span style={{ fontWeight: 900, color: 'white', fontSize: 20, lineHeight: 1, textShadow: '0 2px 12px rgba(0,0,0,0.80)' }} data-testid="text-player-name">{identity.name}</span>
                <img src={getTierBadgeAsset(rank.name)} alt={rank.name} style={{ height: 20, width: 'auto', objectFit: 'contain' }} data-testid="badge-rank-home" />
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 10, color: 'rgba(255,215,0,0.55)', marginBottom: 5 }}>LVL {serverLevel} &nbsp;·&nbsp; {levelInfo.xpIntoLevel} / {levelInfo.xpNeeded} XP</div>
              <div style={{ width: '100%', height: 4, background: 'rgba(255,255,255,0.12)', borderRadius: 4, overflow: 'hidden', marginBottom: 5 }}>
                <div style={{ width: `${progressPct}%`, height: '100%', background: 'rgba(201,162,39,0.85)', borderRadius: 4, transition: 'width 0.7s' }} />
              </div>
              <div style={{ fontSize: 11, color: 'rgba(255,215,0,0.55)', fontFamily: 'monospace' }}>Welcome back, {identity.name.split(' ')[0]}.</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flexShrink: 0 }}>
              <div data-testid="text-bankroll-legacy" style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: hasAuthoritativeZeroBalance ? 11 : 18, color: hasAuthoritativeZeroBalance ? '#F2C66D' : '#22c55e', textShadow: hasAuthoritativeZeroBalance ? 'none' : '0 0 12px rgba(34,197,94,0.45)', lineHeight: 1, textAlign: 'right', maxWidth: 132 }}>
                {hasAuthoritativeZeroBalance ? "You're out of chips" : `$${displayChips.toLocaleString()}`}
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 9, color: 'rgba(34,197,94,0.55)', letterSpacing: '0.08em', marginTop: -3 }}>CHIPS</div>
              <div data-testid="text-stripes-lobby" style={{ display: 'flex', alignItems: 'center', gap: 5, fontFamily: 'monospace', fontWeight: 800, fontSize: 18, color: '#a855f7', textShadow: '0 0 12px rgba(168,85,247,0.45)', lineHeight: 1 }}>
                <span style={{ fontSize: 13, color: '#a855f7' }}>◆</span>{(serverProfile?.stripes ?? 0).toLocaleString()}
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 9, color: 'rgba(168,85,247,0.55)', letterSpacing: '0.08em', marginTop: -3 }}>STRIPES</div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, marginTop: -2 }}>
                <div style={{ width: 60, height: 3, background: 'rgba(255,255,255,0.12)', borderRadius: 2, overflow: 'hidden' }}>
                  <div style={{ width: `${Math.round(stripeGoalPct * 100)}%`, height: '100%', background: '#C9A227', borderRadius: 2, transition: 'width 0.5s' }} />
                </div>
                <span style={{ fontFamily: 'monospace', fontSize: 8, color: '#a855f7', textAlign: 'right', lineHeight: 1 }}>{stripeGoalLabel}</span>
              </div>
            </div>
          </button>

          {hasAuthoritativeZeroBalance && (
            <button
              type="button"
              onClick={() => navigate('/shop')}
              data-testid="button-home-get-chips-legacy"
              style={{ margin: '0 16px 12px 98px', alignSelf: 'stretch', padding: '11px 16px', border: '1px solid rgba(201,162,39,0.55)', borderRadius: 12, background: 'linear-gradient(135deg, rgba(201,162,39,0.20), rgba(201,162,39,0.08))', color: '#F2C66D', fontFamily: 'monospace', fontWeight: 800, fontSize: 12, letterSpacing: '0.1em', cursor: 'pointer' }}
            >
              GET CHIPS
            </button>
          )}

          {/* ══ YARD HOURS — prime-time window, honest counts only ═══════════ */}
          <div data-testid="banner-yard-hours"
            style={{ margin: '2px 14px 8px', padding: '10px 14px', borderRadius: 12, background: yardWindow.live ? 'linear-gradient(135deg,rgba(240,184,41,0.28),rgba(88,40,180,0.35),rgba(21,10,46,0.9))' : 'rgba(21,10,46,0.85)', border: `1px solid ${yardWindow.live ? 'rgba(240,184,41,0.75)' : 'rgba(240,184,41,0.35)'}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 900, fontSize: 15, letterSpacing: '1.5px', color: '#F0B829', lineHeight: 1.15 }}>
                {yardWindow.live ? 'YARD HOURS · LIVE' : 'YARD HOURS · 8 PM ET'}
              </div>
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.72)', lineHeight: 1.35 }}>
                {yardWindow.live
                  ? realPlayerCount > 0
                    ? `${realPlayerCount} real player${realPlayerCount === 1 ? '' : 's'} at the tables — sit down with people, not bots.`
                    : 'Be first in — real tables, real people, 8–10 PM ET.'
                  : `Tables fill at prime time, 8–10 PM ET — real people, not bots.`}
              </div>
            </div>
            <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 11, color: yardWindow.live ? '#22c55e' : 'rgba(255,215,0,0.65)', letterSpacing: '0.06em', textAlign: 'right', flexShrink: 0 }}>
              {yardWindow.live
                ? `UNTIL 10 PM ET`
                : `IN ${yardHoursCountdownLabel(yardWindow.msUntilStart).toUpperCase()}`}
            </div>
          </div>

          {/* ══ QUICK-JOIN + HOST — P5: one-tap seat above the mode cards ══════ */}
          <div style={{ display: 'flex', gap: 8, margin: '2px 14px 10px' }}>
            <button type="button" onClick={handleQuickJoin} data-testid="button-quick-join"
              style={{ flex: 1, minHeight: 52, borderRadius: 12, border: 'none', cursor: 'pointer', background: 'linear-gradient(135deg,#F0B829,#C9A227)', color: '#150A2E', boxShadow: '0 4px 20px rgba(240,184,41,0.35)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '6px 10px' }}>
              <span style={{ fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 900, fontSize: 19, letterSpacing: '2px', lineHeight: 1.1 }}>SIT DOWN</span>
              <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 9, letterSpacing: '0.08em', opacity: 0.75 }}>
                {quickJoinInfo && quickJoinTable
                  ? `${quickJoinInfo.name.toUpperCase()} · ${(quickJoinTable.playerCount ?? quickJoinTable.humanCount)}/${quickJoinTable.maxPlayers} SEATED`
                  : lastMode
                    ? `YOUR GAME · ${SEATED_MODE_NAME[lastMode].toUpperCase()}`
                    : 'OPEN TABLE · PLAY NOW'}
              </span>
            </button>
            <button type="button" onClick={() => setShowPrivateSetup(true)} data-testid="button-host-table"
              style={{ minHeight: 52, padding: '6px 16px', borderRadius: 12, background: 'rgba(21,10,46,0.85)', border: '1px solid rgba(240,184,41,0.55)', color: '#F0B829', fontFamily: 'Oswald, Impact, sans-serif', fontWeight: 800, fontSize: 14, letterSpacing: '1px', cursor: 'pointer', backdropFilter: 'blur(8px)' }}>
              HOST A TABLE
            </button>
          </div>

          {/* ══ GAME MODE CARDS — 4 atmospheric stacked banners ══════════════════ */}
          {(() => {
            const exitReason = new URLSearchParams(window.location.search).get('tableExit');
            if (!exitReason || tableExitDismissed) return null;
            const exitMessage = getTableExitMessage();
            const exitTarget = getTableExitTarget();
            const exitHeading =
              exitReason === 'unavailable' ? "That table didn't open."
              : exitReason === 'timeout' ? "The table didn't answer."
              : "You're back in the lobby.";
            const dismissExitCard = () => {
              setTableExitDismissed(true);
              const params = new URLSearchParams(window.location.search);
              params.delete('tableExit');
              const qs = params.toString();
              window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
            };
            return (
              <div
                role="status"
                data-testid="card-table-exit"
                className="mx-4 mb-3 rounded-2xl border border-[#C9A227]/40 bg-[#14101f]/95 p-4 shadow-xl"
              >
                <p className="text-base font-bold text-amber-100">{exitHeading}</p>
                <p className="mt-1 text-sm leading-relaxed text-white/70">
                  {exitMessage ?? 'You’re back in the lobby. Your table balance remains server-controlled and may still be awaiting confirmation.'}
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  {exitTarget && (
                    <button
                      type="button"
                      data-testid="button-table-exit-retry"
                      onClick={() => window.location.assign(exitTarget)}
                      className="min-h-[48px] w-full rounded-xl bg-[#C9A227] px-4 font-bold uppercase tracking-wider text-[#0B0B0D] touch-manipulation"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="button-table-exit-find-table"
                    onClick={() => {
                      dismissExitCard();
                      document.querySelector('.yard-game-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="min-h-[48px] w-full rounded-xl border border-white/25 bg-transparent px-4 font-bold uppercase tracking-wider text-white/85 touch-manipulation"
                  >
                    Find another table
                  </button>
                </div>
              </div>
            );
          })()}
          <div className="yard-home-title">
            <h1>CHAIN GANG</h1>
            <em>Poker</em>
            <p>DIFFERENT GAMES. SAME YARD.</p>
          </div>
          <div className="yard-game-grid">
            {MODE_CARD_CONFIGS.map(card => {
              const mode       = MODES.find(m => m.id === card.id)!;
              const htpModeId  = HOW_TO_PLAY_ID[card.id];
              return (
                <div key={card.id} data-testid={`button-mode-${card.id}`}
                  className="yard-game-card"
                  onClick={() => selectMode(card.id, mode.path, Boolean((card as any).directNav))}
                  role="button" tabIndex={0}
                  onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectMode(card.id, mode.path, Boolean((card as any).directNav)); } }}
                  style={{ '--card-accent': card.color } as React.CSSProperties}>
                  <img className="yard-card-art" src={card.bg} alt={`${card.title} — ${card.tag}`} loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center' }} />
                  <div className="yard-card-wash" style={{ position: 'absolute', inset: 0 }} />
                  <div style={{ position: 'absolute', inset: 0, zIndex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'flex-start', padding: 12, textAlign: 'left' }}>
                       <Crown size={18} aria-hidden="true" color="#FBBF24" />
                       <div data-testid={`text-mode-name-${card.id}`}
                        style={{ fontFamily: 'Oswald, Impact, sans-serif', fontSize: 'clamp(21px,5vw,32px)', color: '#E5E7EB', letterSpacing: '1px', lineHeight: 1, textShadow: '0 2px 8px #0A0618', marginBottom: 4 }}>
                        {card.title}
                      </div>
                      <div style={{ fontFamily: 'Oswald, sans-serif', fontSize: 12, color: '#C4B5FD', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 7, maxWidth: 'calc(100% - 54px)' }}>
                        {card.subtitle}
                      </div>
                       <button className="yard-card-chevron" data-testid={`button-play-${card.id}`}
                         aria-label={`Play ${card.title}`}
                         onClick={e => { e.stopPropagation(); selectMode(card.id, mode.path, Boolean((card as any).directNav)); }}>›</button>
                       <div className="yard-card-utilities">
                       {/* WS5 entry triad — same three choices, same order, every
                           mode: QUICK PLAY / BROWSE / PRACTICE. Practice exists
                           for every mode with a practice page (PRACTICE_MODES,
                           wave 5: all four); Lady Luck QUICK PLAY keeps its lobby. */}
                       <button
                         className="yard-card-entry"
                         data-testid={`button-quick-play-${card.id}`}
                         aria-label={`Quick play ${card.title}`}
                         onClick={e => { e.stopPropagation(); selectMode(card.id, mode.path, Boolean((card as any).directNav)); }}
                         style={{ background: '#C9A227', border: '1px solid #C9A227', borderRadius: 8, minHeight: 44, padding: '4px 12px', fontFamily: 'monospace', fontSize: 12, fontWeight: 800, color: '#150A2E', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.05em' }}
                       >
                         QUICK PLAY
                       </button>
                       <button
                         className="yard-card-entry"
                         data-testid={`button-browse-${card.id}`}
                         aria-label={`Browse ${card.title} tables`}
                         onClick={e => { e.stopPropagation(); browseModeTables(card.id === 'flushedup' ? 'flushed_up' : card.id); }}
                         style={{ background: '#150A2Edd', border: '1px solid #C4B5FD', borderRadius: 8, minHeight: 44, padding: '4px 12px', fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: '#EDE9FE', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.05em' }}
                       >
                         BROWSE
                       </button>
                       {isPracticeModeId(card.id) && (
                        <button
                          className="yard-card-practice"
                          data-testid={`button-practice-${card.id}`}
                           aria-label={`Practice ${card.title}`}
                          onClick={e => { e.stopPropagation(); fire2("practice_started", { mode: card.id }); navigate(`/practice/${card.id}`); }}
                          style={{ background: '#150A2Edd', border: '1px solid #C4B5FD', borderRadius: 8, minHeight: 44, minWidth: 44, padding: '4px 12px', fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: '#EDE9FE', cursor: 'pointer', textTransform: 'uppercase' }}
                        >
                           <Target size={14} aria-hidden="true" />
                           Practice
                        </button>
                      )}
                       {htpModeId && (
                        <button
                          className="yard-card-htp"
                          data-testid={`button-how-to-play-${card.id}`}
                           aria-label={`How to play ${card.title}`}
                          onClick={e => { e.stopPropagation(); setHowToPlayMode(htpModeId); }}
                          style={{ background: '#150A2Edd', border: '1px solid #FBBF24', borderRadius: 8, minHeight: 44, padding: '4px 12px', fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: '#FBBF24', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.05em' }}
                        >
                           HOW TO PLAY
                        </button>
                      )}
                       </div>
                  </div>
                </div>
              );
            })}
          </div>


          {/* ══ THE YARD MAP (P6) — the four modes as places on the yard.
              Same selectMode entry as the cards; the only count shown is
              the real human total from the /api/tables feed Home polls. ══ */}
          <YardMap
            entries={MODE_CARD_CONFIGS.map(card => {
              const feedId = card.id === 'flushedup' ? 'flushed_up' : card.id;
              const humans = publicTables
                .filter(t => t.modeId === feedId)
                .reduce((sum, t) => sum + (t.humanCount ?? 0), 0);
              const zone = card.id === 'badugi' ? 'Cell Block'
                : card.id === 'flushedup' ? 'The Yard'
                : card.id === 'ladyluck' ? 'The Chapel'
                : 'Motor Pool';
              return { id: card.id, title: card.title, subtitle: card.subtitle, color: card.color, bg: card.bg, zone, humans };
            })}
            onSelect={(id) => {
              const card = MODE_CARD_CONFIGS.find(c => c.id === id)!;
              const mode = MODES.find(m => m.id === card.id)!;
              selectMode(card.id, mode.path, Boolean((card as any).directNav));
            }}
          />

          {/* ══ DAILY BONUS ═════════════════════════════════════════════════════ */}
          <div className="yard-bonus-mission-grid" style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8, padding: '10px 12px 0' }}>

            {/* Daily Bonus — Chain Links (Detroit 2026-10-16) */}
            <ChainLinks
              currentDay={serverBonusStreakDay || 1}
              canClaim={canClaimBonus}
              onClaim={() => setDailyBonusCalOpen(true)}
            />

          </div>

          {/* ══ MILESTONES — floating circles, no container ═══════════════════════ */}
          <div style={{ padding: '10px 14px 0' }}>
            <div style={{ fontFamily: 'monospace', fontSize: 12, color: '#C4B5FD', textTransform: 'uppercase', letterSpacing: '0.12em', marginBottom: 8 }}>LIFETIME MILESTONES</div>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', scrollbarWidth: 'none' } as React.CSSProperties}>
              {HOME_MILESTONES.map(m => {
                const totalHands = questData
                  ? questHandsForMode(questData, m.modeId ?? null)
                  : 0;
                const eligible   = totalHands >= m.required;
                const claimed    = questData?.claimed.includes(m.questId) ?? false;
                const isClaiming = questClaiming === m.questId;
                return (
                  <button key={m.questId} data-testid={`milestone-badge-${m.questId}`}
                    disabled={!eligible || claimed || !!questClaiming}
                    onClick={() => eligible && !claimed && claimQuestById(m.questId, m.stripes)}
                    style={{ width: 52, height: 52, borderRadius: '50%', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: `2px solid ${claimed ? 'rgba(201,162,39,0.90)' : eligible ? 'rgba(201,162,39,0.55)' : 'rgba(255,255,255,0.10)'}`, background: claimed ? 'rgba(201,162,39,0.18)' : eligible ? 'rgba(201,162,39,0.08)' : 'rgba(0,0,0,0.25)', cursor: eligible && !claimed ? 'pointer' : 'default', padding: 0, opacity: isClaiming ? 0.6 : 1, animation: eligible && !claimed ? 'pulse 2s infinite' : 'none', backdropFilter: 'blur(4px)' }}>
                    {claimed ? (
                      <>
                        <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 9, color: '#C9A227', lineHeight: 1 }}>{m.label}</span>
                        <span style={{ color: '#C9A227', fontSize: 12, lineHeight: 1 }}>✓</span>
                      </>
                    ) : isClaiming ? (
                      <span style={{ color: '#C9A227', fontSize: 13 }}>…</span>
                    ) : (
                      <>
                        <span style={{ fontFamily: 'monospace', fontWeight: 900, fontSize: 11, color: eligible ? '#C9A227' : 'rgba(255,255,255,0.28)', lineHeight: 1 }}>{m.label}</span>
                        <span style={{ fontFamily: 'monospace', fontSize: 7, color: eligible ? 'rgba(201,162,39,0.60)' : 'rgba(255,255,255,0.15)', marginTop: 1 }}>+{m.stripes}◆</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ══ CREW MODE — cinematic dark purple banner ══════════════════════════ */}
          <div style={{ margin: '10px 12px 0', position: 'relative', height: 140, borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(168,85,247,0.20)', background: 'linear-gradient(135deg, rgba(88,28,135,0.55), rgba(40,10,60,0.40))', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}>
            {/* Crew art — bleeds from left */}
            <img src="/crews/icon-crew.webp" alt="" aria-hidden style={{ position: 'absolute', left: -8, top: '50%', transform: 'translateY(-50%)', height: 150, width: 'auto', objectFit: 'contain', filter: 'brightness(0.55) saturate(0.8) drop-shadow(0 0 40px rgba(138,43,226,0.80))', pointerEvents: 'none' }} />
            {/* Radial purple glow behind icon */}
            <div style={{ position: 'absolute', left: 0, top: 0, width: '50%', height: '100%', background: 'radial-gradient(ellipse at 25% 50%, rgba(138,43,226,0.35) 0%, transparent 70%)' }} />
            {/* Purple smoke / glow */}
            <div style={{ position: 'absolute', left: 0, top: 0, width: '55%', height: '100%', background: 'radial-gradient(ellipse at 30% 60%, rgba(138,43,226,0.22) 0%, transparent 70%)' }} />
            {/* Fade left-to-right so text is readable */}
            <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to right, transparent 30%, rgba(8,3,18,0.70) 70%, rgba(8,3,18,0.90) 100%)' }} />

            {/* Content — right aligned */}
            <div style={{ position: 'relative', zIndex: 1, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', padding: '0 16px', textAlign: 'right' }}>
              <div style={{ fontFamily: 'Anton, Impact, "Arial Narrow Bold", sans-serif', fontSize: 26, letterSpacing: '0.05em', lineHeight: 1, marginBottom: 3, background: 'linear-gradient(135deg, #C9A227 0%, #a855f7 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>
                CREW MODE
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'rgba(255,255,255,0.55)', letterSpacing: '0.10em', textTransform: 'uppercase', marginBottom: 14 }}>
                BUILD YOUR EMPIRE.
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => navigate('/crews')} data-testid="button-create-crew"
                  style={{ padding: '12px 16px', minHeight: 44, background: 'rgba(138,43,226,0.30)', border: '1px solid rgba(138,43,226,0.65)', borderRadius: 20, color: '#d8b4fe', fontFamily: 'monospace', fontWeight: 900, fontSize: 12, cursor: 'pointer', letterSpacing: '0.04em' }}>
                  CREATE CREW
                </button>
                <button onClick={() => navigate('/crews')} data-testid="button-join-crew"
                  style={{ padding: '12px 16px', minHeight: 44, background: 'rgba(138,43,226,0.18)', border: '1px solid rgba(138,43,226,0.45)', borderRadius: 20, color: '#c4b5fd', fontFamily: 'monospace', fontWeight: 900, fontSize: 12, cursor: 'pointer', letterSpacing: '0.04em' }}>
                  JOIN CREW
                </button>
              </div>
            </div>
          </div>

          {/* ══ LIVE TABLES — only if tables exist ═══════════════════════════════ */}
          {(publicTables.length > 0 || browseMode) && (
            <div ref={liveTablesRef} style={{ padding: '10px 12px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', boxShadow: '0 0 8px #22c55e', animation: 'pulse 2s infinite' }} />
                <span style={{ fontWeight: 800, color: 'white', fontSize: 13, letterSpacing: '0.06em', fontFamily: 'monospace' }}>{browseMode ? `${(LIVE_MODE_INFO[browseMode]?.name ?? browseMode).toUpperCase()} TABLES` : 'LIVE TABLES'}</span>
                {browseMode && (
                  <button onClick={() => setBrowseMode(null)} data-testid="button-browse-clear"
                    style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(201,162,39,0.85)', background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', minHeight: 44, display: 'inline-flex', alignItems: 'center', letterSpacing: '0.06em' }}>
                    SHOW ALL
                  </button>
                )}
                {realPlayerCount > 0 && <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(255,255,255,0.68)' }}>{realPlayerCount} playing</span>}
                <div style={{ flex: 1 }} />
                <button onClick={() => setShowOpenTableModal(true)} data-testid="link-view-all-tables"
                  style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(201,162,39,0.70)', background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px', minHeight: 44, display: 'inline-flex', alignItems: 'center', letterSpacing: '0.06em' }}>
                  VIEW ALL →
                </button>
              </div>
              <div style={{ display: 'flex', gap: 10, overflowX: 'auto', scrollbarWidth: 'none', paddingBottom: 4 } as React.CSSProperties}>
                {(browseMode ? publicTables.filter(t => t.modeId === browseMode) : publicTables).slice(0, 8).map(table => {
                  const info   = LIVE_MODE_INFO[table.modeId] ?? { name: table.modeId, abbrev: '', color: '#888', path: '/', icon: '', stakes: '' };
                  const isFull = table.humanCount >= table.maxPlayers;
                  const isOpen = table.phase === 'WAITING';
                  return (
                    <button key={`${table.modeId}-${table.tableId}`}
                      onClick={() => !isFull && handleJoinTable(table.modeId, table.tableId)}
                      disabled={isFull} data-testid={`button-join-card-${table.tableId}`}
                      style={{ width: 130, flexShrink: 0, background: 'rgba(0,0,0,0.40)', border: `1px solid rgba(255,255,255,0.05)`, borderRadius: 12, padding: '10px 10px', display: 'flex', flexDirection: 'column', gap: 5, cursor: isFull ? 'default' : 'pointer', opacity: 1, textAlign: 'left', backdropFilter: 'blur(8px)' }}>
                      {info.icon && <img src={info.icon} alt="" style={{ width: 32, height: 32, objectFit: 'contain', filter: `drop-shadow(0 0 5px ${info.color}55)` }} />}
                      <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 12, color: info.color }}>{info.name}</span>
                      <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(255,255,255,0.68)' }} data-testid={`text-live-players-${table.tableId}`}>
                        {table.humanCount} human{table.humanCount === 1 ? '' : 's'}{(table.botCount ?? 0) > 0 ? ` · ${table.botCount} bot${table.botCount === 1 ? '' : 's'}` : ''}
                      </span>
                      {info.stakes && <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(255,255,255,0.45)' }}>{info.stakes}</span>}
                      <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(201,162,39,0.70)' }} data-testid={`text-live-stakes-${table.tableId}`}>
                         {table.modeId === 'ladyluck'
                           ? `${(table.roomType ?? 'pony').toUpperCase()} race`
                           : (() => { const tier = STAKE_TIERS.find(t => t.id === getStakeTierId(table.stakeTier ?? DEFAULT_STAKE_TIER_ID))!; return `${tier.label} · ${tier.minBet} BB`; })()}
                       </span>
                      <div style={{ padding: '5px 0', borderRadius: 8, textAlign: 'center', fontFamily: 'monospace', fontWeight: 900, fontSize: 12, letterSpacing: '0.06em', background: isFull ? 'rgba(255,255,255,0.06)' : isOpen ? `${info.color}22` : 'rgba(255,255,255,0.06)', color: isFull ? 'rgba(255,255,255,0.68)' : isOpen ? info.color : 'rgba(255,255,255,0.65)' }}>
                        {isFull ? 'FULL' : isOpen ? 'JOIN' : 'WATCH'}
                      </div>
                    </button>
                  );
                })}
              </div>
              {browseMode && !publicTables.some(t => t.modeId === browseMode) && (
                <div data-testid="browse-empty" style={{ padding: '4px 0 8px', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
                  <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(255,255,255,0.68)' }}>
                    No open {(LIVE_MODE_INFO[browseMode]?.name ?? browseMode)} tables right now.
                  </span>
                  <button data-testid="button-browse-quick-play"
                    onClick={() => { const card = MODE_CARD_CONFIGS.find(c => (c.id === 'flushedup' ? 'flushed_up' : c.id) === browseMode); const mode = MODES.find(m => m.id === card?.id); if (card && mode) selectMode(card.id, mode.path, Boolean((card as any).directNav)); }}
                    style={{ background: '#C9A227', border: 'none', borderRadius: 8, minHeight: 44, padding: '4px 14px', fontFamily: 'monospace', fontSize: 12, fontWeight: 800, color: '#150A2E', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    QUICK PLAY
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ══ FOOTER ═══════════════════════════════════════════════════════════ */}
          <div style={{ padding: '14px 12px 0' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <Link href="/terms" style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.70)', letterSpacing: '0.06em', minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 4px' }} data-testid="link-home-footer-terms">Terms</Link>
              <span style={{ color: 'rgba(255,255,255,0.30)' }}>·</span>
              <Link href="/privacy" style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.70)', minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 4px' }} data-testid="link-home-footer-privacy">Privacy</Link>
              <span style={{ color: 'rgba(255,255,255,0.30)' }}>·</span>
              <a href="https://forms.gle/Vh6Uut9bB6neHA3J8" target="_blank" rel="noopener noreferrer"
                style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.70)', minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 4px' }}
                data-testid="link-home-footer-feedback"
                onClick={() => track({ name: 'feedback_link_clicked', location: 'home_footer' })}>Feedback</a>
              <span style={{ color: 'rgba(255,255,255,0.30)' }}>·</span>
              <button type="button" data-testid="button-rate-chain-home"
                onClick={() => { void startMenuReview(serverProfile?.profileId ?? identity.id).then(({ launched, saved }) => {
                  if (!launched || !saved) window.alert(!launched
                    ? 'The store could not be opened. Please try again later.'
                    : 'Your rating preference could not be saved. Please check your connection.');
                }); }}
                style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600, color: '#F0B829', letterSpacing: '0.02em', background: 'none', border: 0, padding: '0 4px', minHeight: 44, display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
                Rate the Chain
              </button>
            </div>
          </div>

        </div>
      </div>

      <YardBottomNav active={isMissionsPage ? 'MISSIONS' : 'HOME'} missionDot={hasClaimableMissions} />

    </div>

    <PrivateTableSetup open={showPrivateSetup} onClose={() => setShowPrivateSetup(false)} />

    {/* ── Open Table Mode Picker ────────────────────────────────────────────── */}
    {showOpenTableModal && (
      <div style={{ position: 'fixed', inset: 0, zIndex: 100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)' }}
        onClick={() => setShowOpenTableModal(false)}>
        <div style={{ width: '100%', maxWidth: 512, borderRadius: '20px 20px 0 0', padding: '20px 20px 32px', background: 'linear-gradient(180deg,#111116 0%,#0d0d11 100%)', border: '1px solid rgba(245,158,11,0.18)', borderBottom: 'none' }}
          onClick={e => e.stopPropagation()}>
          <div style={{ width: 40, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.18)', margin: '0 auto 18px' }} />
          <h2 style={{ fontFamily: 'Impact,"Arial Narrow Bold",Arial,sans-serif', fontSize: 16, fontWeight: 900, color: 'white', letterSpacing: '0.10em', textAlign: 'center', marginBottom: 4 }}>OPEN A TABLE</h2>
          <p style={{ fontFamily: 'monospace', fontSize: 12, color: 'rgba(255,255,255,0.68)', textAlign: 'center', marginBottom: 18 }}>Pick a mode — a public table opens instantly</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8, marginBottom: 18 }}>
            {MODES.map(mode => (
              <button key={mode.id} data-testid={`button-open-table-mode-${mode.id}`}
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', background: 'rgba(40,28,8,0.85)', border: '1px solid rgba(80,55,15,0.45)', borderRadius: 8, padding: '8px 4px 7px', cursor: 'pointer' }}
                onClick={() => { setShowOpenTableModal(false); track({ name: 'crew_table_opened', mode: mode.id as 'badugi' }); navigateToMode(mode.id, mode.path); }}>
                <img src={mode.icon} alt={mode.name} style={{ width: 40, height: 40, objectFit: 'contain' }} />
                <span style={{ fontFamily: 'Impact,"Arial Narrow Bold",Arial,sans-serif', fontSize: 12, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'rgba(210,165,55,0.90)', marginTop: 4, textAlign: 'center', lineHeight: 1.2 }}>{mode.name}</span>
              </button>
            ))}
          </div>
          <button style={{ width: '100%', padding: '10px', minHeight: 44, borderRadius: 12, fontSize: 12, fontWeight: 700, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.70)', cursor: 'pointer' }}
            onClick={() => setShowOpenTableModal(false)} data-testid="button-open-table-cancel">
            Cancel
          </button>
        </div>
      </div>
    )}
    </>
  );
}
