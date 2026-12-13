import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation } from 'wouter';
import { useServerMode } from '@/lib/poker/engine/useServerMode';
import { FEATURES } from '@/lib/featureFlags';
import { generateTableCode, saveRecentTable } from '@/lib/tableSession';
import { ChatBox } from '@/components/game/ChatBox';
import { ChatEmoteRow } from '@/components/game/ChatEmoteRow';
import { BustOutModal } from '@/components/game/BustOutModal';
import { ModeIntro, MODE_INTROS, ModeIntroGate } from '@/components/game/ModeIntro';
import { HowToPlay } from '@/components/ui/HowToPlay';
import { XPToast } from '@/components/XPToast';
import { useXPWatcher } from '@/lib/useXPWatcher';
import { useGameToasts } from '@/lib/useGameToasts';
import { saveChips } from '@/lib/persistence';
import { trackModePlay } from '@/lib/analytics';
import { useHandAnalytics } from '@/lib/useHandAnalytics';
import { useServerProfile } from '@/lib/useServerProfile';
import { resolveAvatarSrc } from '@/lib/persistence';
import { GameStatusBar } from '@/components/game/GameStatusBar';
import { BoxChevyTable } from '@/components/boxChevy/BoxChevyTable';
import { BoxChevyActionBar } from '@/components/boxChevy/BoxChevyActionBar';
import yardBackdrop from '@/assets/images/yard-backdrop.jpg';
import { Crown, MessageCircle } from 'lucide-react';
import { PersonalChipGiftPanel } from '@/components/game/PersonalChipGiftPanel';
import { FriendSeatActions } from '@/components/game/FriendSeatActions';
import { apiFetch } from '@/lib/session';
import { apiUrl } from '@/lib/apiConfig';
import { MODE_PLACEHOLDER_ASSETS } from '@/lib/modePlaceholders';
import { PostGameContinuation } from '@/components/game/PostGameContinuation';
import { findAnotherTableUrl, shouldShowPostGame } from '@/lib/postGame';
import { fire2 } from '@/lib/analytics';

const MODE_ID   = 'box_chevy';
const ENGINE_ID = 'box_chevy';

const ACT = '#60a5fa';
const blA = (a: number) => `rgba(59,130,246,${a})`;

function useTableId() {
  const [tableId] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('t')?.toUpperCase() ?? '';
    if (/^[A-Z0-9]{6}$/.test(fromUrl)) return fromUrl;
    const newCode = generateTableCode();
    window.history.replaceState(null, '', `/box-chevy?t=${newCode}`);
    return newCode;
  });
  return tableId;
}

/* ── Header ──────────────────────────────────────────────────────────────── */
interface HeaderProps {
  onBack: () => void;
  onOpenChat: () => void;
  onOpenHowToPlay: () => void;
  chatUnread: number;
  humanCount: number;
}

function BoxChevyHeader({ onBack, onOpenChat, onOpenHowToPlay, chatUnread, humanCount }: HeaderProps) {
  return (
    <div style={{
      flexShrink: 0, height: 52,
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '0 12px',
      background: 'rgba(0,0,0,0.80)',
      backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)',
      borderBottom: `1px solid ${blA(0.25)}`,
    }}>
      <button onClick={onBack} aria-label="Return to lobby" title="Return to lobby" data-testid="button-back" style={{
        display: 'flex', alignItems: 'center', gap: 5,
        background: blA(0.12), border: `1px solid ${blA(0.35)}`,
        borderRadius: 8, padding: '5px 10px', color: 'rgba(255,255,255,0.8)',
        fontSize: 11, fontFamily: 'monospace', fontWeight: 600, letterSpacing: '0.1em',
        cursor: 'pointer',
      }}>
        ← LOBBY
      </button>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 11, fontFamily: 'monospace', fontWeight: 700, color: ACT,
          letterSpacing: '0.06em', textTransform: 'uppercase', whiteSpace: 'nowrap',
          background: blA(0.12), padding: '1px 7px', borderRadius: 4,
        }}>
          CHAIN GANG POKER
          {humanCount > 1 && (
            <span style={{ marginLeft: 5, color: '#93c5fd' }}>{humanCount}P</span>
          )}
        </div>
        <div style={{
          fontSize: 17, fontFamily: 'monospace', fontWeight: 900, color: '#dbeafe',
          letterSpacing: '0.14em', textTransform: 'uppercase', lineHeight: 1,
        }}>
          BOX CHEVY
        </div>
        <div style={{
          fontSize: 11, fontFamily: 'monospace', fontWeight: 500, color: ACT,
          letterSpacing: '0.03em', whiteSpace: 'nowrap',
        }}>
          10 CARDS · HIGH / LOW / SWING
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button onClick={onOpenHowToPlay} aria-label="How to play" title="How to play" data-testid="button-how-to-play-header" style={{
          background: blA(0.1), border: `1px solid ${blA(0.3)}`,
          borderRadius: 8, width: 30, height: 30, color: 'rgba(255,255,255,0.85)',
          fontSize: 15, fontWeight: 700, fontFamily: 'monospace', cursor: 'pointer',
        }}>
          ?
        </button>
        <button onClick={onOpenChat} data-testid="button-chat" style={{
          position: 'relative',
          background: blA(0.1), border: `1px solid ${blA(0.3)}`,
          borderRadius: 8, padding: '5px 10px', color: 'rgba(255,255,255,0.8)',
          fontSize: 18, cursor: 'pointer',
        }}>
          <MessageCircle size={18} />
          {chatUnread > 0 && (
            <div style={{
              position: 'absolute', top: -4, right: -4,
              background: ACT, color: '#000', borderRadius: '50%',
              width: 18, height: 18, fontSize: 11, display: 'flex',
              alignItems: 'center', justifyContent: 'center', fontWeight: 700,
            }}>{chatUnread}</div>
          )}
        </button>
      </div>
    </div>
  );
}

/* ── Server-mode gate ────────────────────────────────────────────────────── */
const serverEnabled = FEATURES.SERVER_AUTHORITATIVE_BADUGI || import.meta.env.VITE_BADUGI_ALPHA === 'true';

/* ── Main game UI ────────────────────────────────────────────────────────── */
function BoxChevyGameUI() {
  const tableId = useTableId();
  const [, navigate] = useLocation();

  useEffect(() => { trackModePlay(MODE_ID); saveRecentTable(tableId); }, [tableId]);

  const { state, handleAction, requestRebuy, actionError, myId, role, sessionStats, lastWsAt, lastWsType, hasAuthoritativeState, initCount, tableSettings, isClubTable, kickedByHost, leaveAndSettle } =
    useServerMode(tableId, ENGINE_ID);

  void sessionStats; void lastWsType;
  const analyticsChipsBefore = useHandAnalytics(state, myId, tableId, 'box_chevy');

  const { profile: serverProfile, refetch: refetchProfile } = useServerProfile();
  const leaveToLobby = useCallback(async () => {
    try {
      await leaveAndSettle();
      const profile = await refetchProfile();
      if (!profile) throw new Error('Your balance could not be refreshed. Please stay connected and try again.');
      navigate('/');
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not save your table balance. Please try again.');
    }
  }, [leaveAndSettle, navigate, refetchProfile]);
  const { toast: xpToast, dismiss: dismissXP } = useXPWatcher();

  useEffect(() => { if (kickedByHost) navigate('/'); }, [kickedByHost, navigate]);

  // Detroit 2026-10-15: usePhaseSounds removed — the flight system in BoxChevyTable
  // owns ALL table sounds. Running both caused double sounds.
  useGameToasts(state, myId, 'Box Chevy');

  const isSpectator = role === 'spectator';
  const [hasBoughtIn, setHasBoughtIn] = useState(false);
  const boughtInInitRef = useRef(false);
  useEffect(() => {
    if (boughtInInitRef.current) return;
    if (lastWsAt == null) return;
    boughtInInitRef.current = true;
    if (!isClubTable) setHasBoughtIn(true);
  }, [lastWsAt, isClubTable]);
  const isPrebuyIn         = isClubTable && !hasBoughtIn;
  const effectiveSpectator = isSpectator || isPrebuyIn;

  const me    = state.players.find(p => p.id === myId);
  const phase = state.phase;

  const isDrawPhase = phase === 'DRAW_1' || phase === 'DRAW_2' || phase === 'DRAW_3';
  const isMyTurn    = state.activePlayerId === myId || phase === 'WAITING' || phase === 'DECLARE';

  /* ── Action locking ──────────────────────────────────────────────────────── */
  const [actionLocked, setActionLocked] = useState(false);
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleControlAction = useCallback((action: string, amount?: number | unknown) => {
    handleAction(action, amount);
    const PASSIVE = ['restart', 'rebuy', 'chat', 'reaction', 'ante'];
    if (!PASSIVE.includes(action)) {
      setActionLocked(true);
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
      lockTimerRef.current = setTimeout(() => setActionLocked(false), 280);
    }
  }, [handleAction]);

  /* ── Card selection for draw phases ─────────────────────────────────────── */
  const [selectedCards, setSelectedCards] = useState<Set<number>>(new Set());
  const maxSelect = isDrawPhase
    ? (phase === 'DRAW_1' ? 3 : phase === 'DRAW_2' ? 2 : 1)
    : 0;

  useEffect(() => { setSelectedCards(new Set()); }, [phase]);

  const handleCardClick = useCallback((idx: number) => {
    if (effectiveSpectator || !isMyTurn || !isDrawPhase) return;
    setSelectedCards(prev => {
      const next = new Set(prev);
      if (next.has(idx)) { next.delete(idx); return next; }
      if (next.size < maxSelect) { next.add(idx); return next; }
      return prev;
    });
  }, [effectiveSpectator, isMyTurn, isDrawPhase, maxSelect]);

  /* ── Action handlers ─────────────────────────────────────────────────────── */
  const handleFold  = useCallback(() => handleControlAction('fold'),  [handleControlAction]);
  const handleCheck = useCallback(() => handleControlAction('check'), [handleControlAction]);
  const handleCall  = useCallback(() => handleControlAction('call'),  [handleControlAction]);


  const handleRaise = useCallback((amt: number) => {
    handleControlAction('raise', amt);
  }, [handleControlAction]);

  // The hero's draw transaction (Detroit 2026-10-24, Safeguard C):
  // the exact indices submitted, bound to the drawSeq the accepted
  // draw produces — the table stages/animates exactly these slots.
  const [heroDrawTx, setHeroDrawTx] = useState<{ seq: number; indices: number[] } | null>(null);
  const recordDrawTx = useCallback((indices: number[]) => {
    const meNow = state.players.find(p => p.id === myId);
    setHeroDrawTx({ seq: ((meNow as any)?.drawSeq ?? 0) + 1, indices });
  }, [state, myId]);

  const handleDraw = useCallback(() => {
    const indices = Array.from(selectedCards).sort((a, b) => a - b);
    recordDrawTx(indices);
    handleControlAction('draw', indices);
    setSelectedCards(new Set());
  }, [selectedCards, handleControlAction, recordDrawTx]);

  const handleStandPat = useCallback(() => {
    recordDrawTx([]);
    handleControlAction('draw', []);
    setSelectedCards(new Set());
  }, [handleControlAction, recordDrawTx]);

  const handleDeclare = useCallback((d: 'HIGH' | 'LOW' | 'SWING') => {
    handleControlAction('declare', d);
  }, [handleControlAction]);

  const handleAnte = useCallback(() => {
    handleControlAction('ante');
  }, [handleControlAction]);

  const handleDeal = useCallback(() => {
    handleControlAction('start');
  }, [handleControlAction]);

  /* ── Bust out logic ──────────────────────────────────────────────────────── */
  const [bustDismissed, setBustDismissed] = useState(false);
  const heroBust        = !!me && me.chips <= 0 && !effectiveSpectator && me.status !== 'active';
  const bustEligiblePhase = me?.status === 'sitting_out' || phase === 'WAITING' || phase === 'SHOWDOWN';
  const showBustModal   = heroBust && bustEligiblePhase && !bustDismissed;
  useEffect(() => { if (me && me.chips > 0) setBustDismissed(false); }, [me?.chips]);

  const bustCountedRef = useRef(false);
  useEffect(() => {
    if (heroBust && bustEligiblePhase && !bustCountedRef.current) {
      bustCountedRef.current = true;
      const lt = parseInt(localStorage.getItem('cgp_lifetime_busts') || '0', 10);
      localStorage.setItem('cgp_lifetime_busts', (lt + 1).toString());
      const ss = parseInt(sessionStorage.getItem('cgp_session_busts') || '0', 10);
      sessionStorage.setItem('cgp_session_busts', (ss + 1).toString());
    }
    if (!heroBust) bustCountedRef.current = false;
  }, [heroBust, bustEligiblePhase]);

  const lifetimeBusts     = parseInt(localStorage.getItem('cgp_lifetime_busts') || '0', 10);
  const sessionBusts      = parseInt(sessionStorage.getItem('cgp_session_busts') || '0', 10);
  const hasNeverPurchased = !localStorage.getItem('cgp_first_purchase_complete');
  const openSeatsCount    = state.players.filter(p => p.presence === 'reserved').length;
  const humanCount        = state.players.filter(p => p.presence === 'human').length;

  const handleBorrowChips = async () => {
    await requestRebuy('borrow', 1000);
    setBustDismissed(true);
    void refetchProfile();
  };

  /* ── Chat ────────────────────────────────────────────────────────────────── */
  const [chatOpen, setChatOpen] = useState(false);
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const prevChatLenRef = useRef(state.chatMessages.length);
  useEffect(() => {
    const newLen = state.chatMessages.length;
    if (newLen > prevChatLenRef.current && !chatOpen) setChatUnread(prev => prev + newLen - prevChatLenRef.current);
    prevChatLenRef.current = newLen;
  }, [state.chatMessages.length, chatOpen]);
  useEffect(() => { if (chatOpen) setChatUnread(0); }, [chatOpen]);

  const modeIntro = (MODE_INTROS as Record<string, (typeof MODE_INTROS)[keyof typeof MODE_INTROS]>)[MODE_ID];
  const handleBack = useCallback(() => { void leaveToLobby(); }, [leaveToLobby]);

  /* Post-game continuation (Dot P0 WS5) */
  const [postGameDismissedHand, setPostGameDismissedHand] = useState<number | null>(null);
  const showPostGame = shouldShowPostGame(phase === 'SHOWDOWN', state.handId, postGameDismissedHand);
  const postGamePlayAgain = useCallback(() => {
    setPostGameDismissedHand(state.handId ?? null);
    handleAction('restart');
  }, [handleAction, state.handId]);
  const postGameFindAnother = useCallback(async () => {
    const target = await findAnotherTableUrl('box_chevy', tableId);
    fire2(target.matched ? 'matchmaking_matched' : 'matchmaking_created', {
      mode: 'box_chevy', table_id: target.tableId, human_count: target.humanCount, bot_count: target.botCount, via: 'post_game',
    });
    try {
      await leaveAndSettle();
      const profile = await refetchProfile();
      if (!profile) throw new Error('Your balance could not be refreshed. Please stay connected and try again.');
      navigate(target.url);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not save your table balance. Please try again.');
    }
  }, [leaveAndSettle, navigate, refetchProfile, tableId]);

  // Detroit 2026-10-24: ENTRY GATE. Until a valid authoritative server
  // snapshot has been received and applied (hasAuthoritativeState),
  // render ONLY a clean loading state. The hook's seeded state is a
  // local fixture (demo names, placeholder cards, wrong min bet) and
  // must never be painted as a live table — not even for one frame.
  // Session/reconnect recovery is untouched: a reconnect re-applies a
  // snapshot the same way, and once the gate has opened it never
  // closes again for this mount.
  if (!hasAuthoritativeState) {
    return (
      <div style={{
        height: '100dvh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 14,
        backgroundColor: '#0a1628',
        backgroundImage: `url('${yardBackdrop}')`,
        backgroundSize: 'cover', backgroundPosition: 'center top',
        color: ACT, fontFamily: 'monospace',
      }} data-mode={MODE_ID} data-testid="bc-loading">
        <div style={{ fontSize: 17, fontWeight: 900, letterSpacing: '0.14em', color: '#dbeafe' }}>BOX CHEVY</div>
        <div className="animate-pulse" style={{ fontSize: 12, letterSpacing: '0.08em', opacity: 0.85 }}>Connecting to table…</div>
      </div>
    );
  }

  // Detroit 2026-10-15: BoxChevyShowdown removed — the in-table celebration
  // in BoxChevyTable owns the winner moment (two winners: high + low).

  return (
    <div style={{
      height: '100dvh', display: 'flex', flexDirection: 'column',
      position: 'relative',
      backgroundColor: '#0a1628',
       backgroundImage: `url('${yardBackdrop}')`,
      backgroundSize: 'cover', backgroundPosition: 'center top', overflow: 'hidden',
    }} data-mode={MODE_ID}>

      {modeIntro && <ModeIntro modeId={MODE_ID} {...modeIntro} returningPlayer={(serverProfile?.handsPlayed ?? 0) > 0} />}

      {actionError && <div role="alert" className="fixed bottom-28 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-red-500/30 bg-black/90 px-4 py-2 text-center text-xs text-red-200">{actionError}</div>}
      <BustOutModal
        chipsBefore={analyticsChipsBefore}
        open={showBustModal}
        tableId={tableId}
        modeId={ENGINE_ID}
        bankrollAvailable={serverProfile?.chipBalance ?? 0}
        bigBlind={state.minBet}
        lifetimeBusts={lifetimeBusts}
        sessionBusts={sessionBusts}
        hasNeverPurchased={hasNeverPurchased}
        onRebuy={async amount => { await requestRebuy('reserve', amount); setBustDismissed(true); void refetchProfile(); }}
        onSpectate={() => setBustDismissed(true)}
        onLeaveTable={() => { void leaveToLobby(); }}
        onStarterPack={async () => { await requestRebuy('free'); setBustDismissed(true); void refetchProfile(); }}
        onBorrowChips={handleBorrowChips}
      />

      {xpToast && xpToast.xpGained > 0 && (
        <XPToast key={xpToast.id} xpGained={xpToast.xpGained} leveledUp={xpToast.leveledUp} newLevel={xpToast.newLevel} newAchievementName={xpToast.achievementName} onDone={dismissXP} />
      )}

      <GameStatusBar
        modeId="box_chevy"
        gameState={state}
        chips={me?.chips ?? 0}
        stripes={serverProfile?.stripes ?? 0}
        phase={phase}
        onLeave={leaveToLobby}
        tableId={tableId}
        humanCount={humanCount}
        maxPlayers={tableSettings?.maxPlayers}
        onOpenChat={() => setChatOpen(true)}
        chatUnread={chatUnread}
        spectating={effectiveSpectator}
      />

      {!effectiveSpectator && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '4px 12px 0' }}>
          <PersonalChipGiftPanel inline tableId={tableId} modeId={ENGINE_ID} myId={myId} players={state.players} onGiftSuccess={refetchProfile} />
        </div>
      )}

      <main style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px' }}>
        <FriendSeatActions state={state} myId={myId} myProfileId={serverProfile?.profileId} disabled={effectiveSpectator}>
          <BoxChevyTable
            state={state}
            myId={myId}
            isDrawPhase={isDrawPhase}
            selectedCardIndices={Array.from(selectedCards)}
            onCardClick={handleCardClick}
            heroAvatarSrc={resolveAvatarSrc(serverProfile?.equippedAvatarId, serverProfile?.avatarId)}
            heroFrameSrc={serverProfile?.equippedFrameId ? `/cosmetics/frames/${serverProfile.equippedFrameId.replace(/_/g, '-')}.png` : null}
            hydrationEpoch={initCount}
            heroDrawTx={heroDrawTx}
          />
        </FriendSeatActions>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 90, overflowY: 'auto', marginTop: 8 }}>
          {(state.messages ?? []).slice(-4).map(m => (
            <div key={m.id} style={{
              color: m.isResolution ? '#fbbf24' : 'rgba(255,255,255,0.5)',
              fontSize: 11, letterSpacing: '0.05em', textAlign: 'center',
            }}>
              {m.text}
            </div>
          ))}
        </div>

        {!isMyTurn && (phase as string) !== 'WAITING' && (phase as string) !== 'SHOWDOWN' && state.activePlayerId && (
          <div style={{ textAlign: 'center', color: ACT, fontSize: 11, opacity: 0.7, marginTop: 6 }}>
            {state.players.find(p => p.id === state.activePlayerId)?.name ?? 'Opponent'}'s turn…
          </div>
        )}

        <ChatEmoteRow
          level={serverProfile?.level}
          onReact={emoji => handleAction('reaction', emoji)}
          incomingReactions={state.liveReactions}
          onOpenChat={() => setChatOpen(true)}
          chatUnread={chatUnread}
        />
      </main>

      {/* Detroit 2026-10-15: TableDealAnimator removed — the flight system in
          BoxChevyTable owns all animations. Was doubling with flight deal. */}

      {/* Post-game continuation replaces the action bar at SHOWDOWN
          (the bar has no showdown actions — it only idles there). */}
      {!effectiveSpectator && showPostGame && !showBustModal ? (
        <PostGameContinuation
          onPlayAgain={postGamePlayAgain}
          onFindAnother={postGameFindAnother}
          onChangeGame={handleBack}
        />
      ) : !effectiveSpectator && (
        <BoxChevyActionBar
          phase={phase}
          isMyTurn={isMyTurn}
          pot={state.pot}
          currentBet={state.currentBet ?? 0}
          heroChips={me?.chips ?? 0}
          heroBet={me?.bet ?? 0}
          raisesThisRound={state.raisesThisRound ?? 0}
          selectedCards={selectedCards}
          maxSelect={maxSelect}
          communityCards={state.communityCards ?? []}
          heroCards={(me?.cards ?? []).map(c => ({ ...c, isHidden: false }))}
          humanCount={humanCount}
          activeCount={state.players.filter(p => p.presence === 'bot' || p.presence === 'human').length}
          openSeatsCount={isClubTable ? 0 : state.players.filter(p => p.presence === 'reserved').length}
          isClubTable={isClubTable}
          botsEnabled={tableSettings?.botsEnabled ?? true}
          declaration={me?.declaration ?? null}
          myHasActed={!!me?.declaration}
          heroStatus={me?.status ?? 'active'}
          heroFoldReason={me?.foldReason ?? null}
          onFold={handleFold}
          onCheck={handleCheck}
          onCall={handleCall}
          onRaise={handleRaise}
          onDraw={handleDraw}
          onStandPat={handleStandPat}
          onDeclare={handleDeclare}
          onAnte={handleAnte}
          onDeal={handleDeal}
          onRebuy={() => handleAction('rebuy', 1000)}
          actionLocked={actionLocked}
        />
      )}

      <ChatBox
        messages={state.chatMessages}
        myId={myId}
        onSendMessage={text => handleAction('chat', text)}
        open={chatOpen}
        onOpenChange={setChatOpen}
        seatToPlayerId={Object.fromEntries(state.players.filter(p => p.identityId).map(p => [p.id, p.identityId!]))}
        myProfileId={serverProfile?.profileId}
      />

      {showHowToPlay && <HowToPlay modeId="box_chevy" onClose={() => setShowHowToPlay(false)} />}
    </div>
  );
}

/* ── Export ──────────────────────────────────────────────────────────────── */
export default function BoxChevyGame() {
  if (!serverEnabled) {
    return (
      <div style={{
        height: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#0a1628', color: ACT, fontFamily: 'monospace', fontSize: 13,
        flexDirection: 'column', gap: 12,
      }}>
        <div style={{ fontSize: 22 }}>◈</div>
        <div>Box Chevy requires server mode.</div>
        <div style={{ fontSize: 11, opacity: 0.7 }}>Set BADUGI_ALPHA_ENABLED=true to enable.</div>
      </div>
    );
  }
  // P1 (2026-11-06): first-time entrants read the HOW IT WORKS sheet
  // BEFORE the table mounts — no dealt hand, no running clock under it.
  return (
    <ModeIntroGate modeId={MODE_ID}>
      <BoxChevyGameUI />
    </ModeIntroGate>
  );
}
