// ─── useServerMode ────────────────────────────────────────────────────────────
// Generic client-side hook for any server-authoritative game mode.
// Generic server mode hook for retained games other than Badugi.
// Protocol:
//   mount → WebSocket connect → send 'join' with session UUID + modeId
//   server → 'mode:init' { playerId, modeId, state, sessionStats } → hook stores assigned seat
//   server → 'mode:snapshot' { state, sessionStats } → subsequent updates
//   handleAction → send 'mode:action' → server processes

import { useState, useEffect, useRef, useCallback } from 'react';
import { reportTableConnection } from '../../tableConnectionHealth';
import { SocketLiveness, nextGameBackoffMs, onNetworkWake } from '../../socketLiveness';
import { noteServerNow } from '../../clockSync';
import type { GameState } from '@shared/gameTypes';
import { createInitialState } from './useGameEngine';
import { ensurePlayerIdentity } from '../../persistence';
import { registerTable, saveSessionResult } from '../../tableSession';
import { apiUrl, wsUrl } from '../../apiConfig';
import { apiFetch } from '../../session';
import { assertTableProtocolCapability } from './tableProtocol';
import { applyRebuyStack, readRebuyConfirmation } from './rebuyConfirmation';
import { useServerProfile } from '../../useServerProfile';
import { runSingleRebuyFlight } from './singleRebuyFlight';
import { useAuthoritativeCelebrations } from '@/components/celebrations/celebrationService';

const SESSION_KEY_PREFIX = 'cgp_session_';

function getOrCreateSessionId(modeId: string): string {
  const key = SESSION_KEY_PREFIX + modeId;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const id = Math.random().toString(36).slice(2, 18) + Math.random().toString(36).slice(2, 18);
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 18);
  }
}

function createLeaveRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type RebuyKind = 'free' | 'reserve' | 'borrow';
interface PendingRebuy {
  tableId: string;
  modeId: string;
  playerId: string;
  requestId: string;
  kind: RebuyKind;
  amount?: number;
  resolve: () => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

function sendPendingRebuy(ws: WebSocket, pending: PendingRebuy): void {
  ws.send(JSON.stringify({
    type: 'table:rebuy',
    tableId: pending.tableId,
    modeId: pending.modeId,
    playerId: pending.playerId,
    requestId: pending.requestId,
    kind: pending.kind,
    ...(pending.amount == null ? {} : { amount: pending.amount }),
  }));
}

function rejectPendingRebuys(pendingRebuys: Map<string, PendingRebuy>, message: string): void {
  for (const pending of pendingRebuys.values()) {
    clearTimeout(pending.timeout);
    pending.reject(new Error(message));
  }
  pendingRebuys.clear();
}

export interface SessionStats {
  startChips: number;
  currentChips: number;
  netProfit: number;
  handsPlayed: number;
  biggestPotWon: number;
  winStreak: number;
  lossStreak: number;
  sessionHighProfit: number;
  sessionLowProfit: number;
  isHeater: boolean;
  isCold: boolean;
  isNearEven: boolean;
  comebackActive: boolean;
  momentum: 'up' | 'down' | 'flat';
  bankrollTier: 'LOW' | 'MID' | 'HIGH';
  tableStakes: 'LOW' | 'MID' | 'HIGH';
  dangerZone: boolean;
  lastStand: boolean;
  protectingLead: boolean;
  peakDrop: number;
  shouldLeaveSignal: boolean;
  shouldContinueSignal: boolean;
}

const DEFAULT_SESSION_STATS: SessionStats = {
  startChips: 0,
  currentChips: 0,
  netProfit: 0,
  handsPlayed: 0,
  biggestPotWon: 0,
  winStreak: 0,
  lossStreak: 0,
  sessionHighProfit: 0,
  sessionLowProfit: 0,
  isHeater: false,
  isCold: false,
  isNearEven: false,
  comebackActive: false,
  momentum: 'flat',
  bankrollTier: 'MID',
  tableStakes: 'MID',
  dangerZone: false,
  lastStand: false,
  protectingLead: false,
  peakDrop: 0,
  shouldLeaveSignal: false,
  shouldContinueSignal: false,
};

export function useServerMode(tableId: string, modeId: string, buyinChips?: number) {
  const { applyWalletBalance } = useServerProfile();
  const [state, setState] = useState<GameState>(() => ({
    ...createInitialState(),
    tableId,
  }));
  const [sessionStats, setSessionStats] = useState<SessionStats>(DEFAULT_SESSION_STATS);
  const [lastWsAt, setLastWsAt] = useState<number | null>(null);
  // Detroit 2026-10-24: true only after a VALID authoritative server
  // snapshot (mode:init with a players array, or a mode:snapshot
  // carrying one) has been received AND applied to state. Pages gate
  // their first render on this — the seeded initial state is a local
  // fixture and must never be painted as a live table. A bare WS
  // message (lastWsAt) is NOT sufficient: control messages arrive
  // before any table state does.
  const [hasAuthoritativeState, setHasAuthoritativeState] = useState(false);
  // Connection lifecycle epoch (Detroit 2026-10-24, Safeguard B):
  // increments on EVERY accepted mode:init — the initial connect and
  // each reconnect. Animation systems use it to recognize a hydration
  // snapshot (fresh state after (re)connect) and baseline silently,
  // instead of replaying whatever changed while disconnected.
  const [initCount, setInitCount] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retiredMode, setRetiredMode] = useState<{
    modeId: string;
    modeName: string;
    message: string;
    storeUrls: { ios: string; android: string };
  } | null>(null);
  const [lastWsType, setLastWsType] = useState<string | null>(null);
  // Client-side invariant: total chips + pot should not silently change
  // mid-hand. We log when it does so desync is visible immediately.
  const lastTotalRef = useRef<number | null>(null);
  const lastPhaseRef = useRef<string | null>(null);

  const [myId, setMyId] = useState<string>('p1');
  const watchRequested = new URLSearchParams(window.location.search).get('watch') === '1';
  const [role, setRole] = useState<'player' | 'spectator'>(watchRequested ? 'spectator' : 'player');
  const roleRef = useRef(role);
  roleRef.current = role;
  const myIdRef    = useRef<string>('p1');

  // Host authority state
  const [hostId, setHostId] = useState<string | null>(null);
  const [tableSettings, setTableSettings] = useState<{ maxPlayers: number; botsEnabled: boolean; isInviteOnly: boolean }>({ maxPlayers: 5, botsEnabled: true, isInviteOnly: false });
  const isClubTableRef = useRef(false);
  const [isClubTable, setIsClubTable] = useState(false);
  const [kickedByHost, setKickedByHost] = useState(false);
  const wsRef      = useRef<WebSocket | null>(null);
  const mountedRef = useRef(true);
  const reconnRef  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const livenessRef = useRef<SocketLiveness | null>(null);
  const backoffAttemptRef = useRef(0);
  const pendingLeaveRef = useRef<{ promise: Promise<void>; resolve: () => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout> } | null>(null);
  const leaveStartRef = useRef<Promise<void> | null>(null);
  const pendingRebuysRef = useRef<Map<string, PendingRebuy>>(new Map());
  const rebuyFlightRef = useRef<Promise<void> | null>(null);
  const leaveCompletedRef = useRef(false);
  const tableIdRef      = useRef<string>(tableId);
  const modeIdRef       = useRef<string>(modeId);
  const sessionId       = useRef<string>(getOrCreateSessionId(modeId));
  const leaveRequestId  = useRef<string>(createLeaveRequestId());
  const sessionStatsRef = useRef<SessionStats>(DEFAULT_SESSION_STATS);

  useEffect(() => {
    // Only register when this player created the table (no ?t= in URL).
    // Joiners arriving via an invite link must not re-register — the creator's
    // registration is already in place, and a duplicate POST causes a 409 that
    // could overwrite the creator record if the server restarted.
    const params = new URLSearchParams(window.location.search);
    if (params.get('t')) return;
    const identity = ensurePlayerIdentity();
    registerTable({ tableId, modeId, createdAt: Date.now(), createdBy: identity.id });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once isClubTable has been set to true via the ref it must never revert.
  useEffect(() => {
    if (isClubTableRef.current && !isClubTable) {
      setIsClubTable(true);
    }
  }, [isClubTable]);

  // Eagerly detect club table from the REST API before the WebSocket connects.
  // GET /api/tables/:tableId returns crewId regardless of humanCount.
  useEffect(() => {
    const tid = tableIdRef.current.toUpperCase();
    fetch(apiUrl(`/api/tables/${tid}`))
      .then(r => r.ok ? r.json() : null)
      .then((data: { crewId?: string | null } | null) => {
        if (data?.crewId) {
          isClubTableRef.current = true;
          setIsClubTable(true);
        }
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let lifecycleActive = true;
    let initialized = false;
    reportTableConnection('connecting');
    // F9: half-open sockets never fire onclose, so without a watchdog the
    // reconnect below never runs and the table freezes. The watchdog pings
    // and closes a silent socket, which lands in the same onclose path.
    const liveness = new SocketLiveness();
    livenessRef.current = liveness;
    liveness.start();

    // One connect at a time: the onclose timer and wake events (online /
    // visibility) can all ask for a reconnect; a concurrent second connect()
    // would open a duplicate socket and send a duplicate join.
    let connectInFlight: Promise<void> | null = null;
    function connectOnce(): Promise<void> {
      if (!connectInFlight) connectInFlight = connect().finally(() => { connectInFlight = null; });
      return connectInFlight;
    }

    async function connect() {
      if (!mountedRef.current || !lifecycleActive) return;
      const identity = ensurePlayerIdentity();
      // Fetch a short-lived WS ticket — session token stays out of the upgrade URL.
      let ticket: string | null = null;
      try {
        const ticketRes = await apiFetch(apiUrl('/api/auth/ws-ticket'));
        if (ticketRes.ok) { const j = await ticketRes.json(); ticket = j.ticket ?? null; }
      } catch {}
      if (!mountedRef.current || !lifecycleActive) return;
      const url = wsUrl(ticket);
      let ws: WebSocket;
      try { ws = new WebSocket(url); } catch { reportTableConnection('failed'); return; }
      wsRef.current = ws;
      liveness.attach(ws);

      ws.onopen = async () => {
        if (!mountedRef.current || !lifecycleActive) { ws.close(); return; }
        backoffAttemptRef.current = 0;
        liveness.noteActivity();
        const _params = new URLSearchParams(window.location.search);
        const _quickPlay = _params.get('qp') === '1';
        const _isPrivate = _params.get('private') === '1';

        // ── Real-player priority join ─────────────────────────────────────────
        // If not joining via an invite link (?t=) and not a private/quick-play
        // table, check for an existing public table that already has human players.
        // This prevents each player from landing on an isolated table.
        if (!_params.get('t') && !_isPrivate && !_quickPlay) {
          try {
            const res = await fetch(apiUrl(`/api/tables/mode/${modeIdRef.current}/join`));
            const data = await res.json() as { tableId: string | null };
            if (data.tableId && data.tableId !== tableIdRef.current) {
              tableIdRef.current = data.tableId;
            }
          } catch {}
        }

        if (!mountedRef.current || !lifecycleActive || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({
          type: 'join',
          ...((watchRequested || roleRef.current === 'spectator') ? { spectateOnly: true } : {}),
          tableId: tableIdRef.current,
          modeId: modeIdRef.current,
          playerId: sessionId.current,
          identityId: identity.id,
          name: identity.name,
          seatId: sessionId.current,
          ...(_quickPlay ? { quickPlay: true } : {}),
          ...(_isPrivate ? { isPrivate: true } : {}),
          ...(buyinChips != null ? { buyinChips } : {}),
        }));
      };

      ws.onmessage = (event: MessageEvent) => {
        liveness.noteActivity();
        try {
          const msg = JSON.parse(event.data as string);
          noteServerNow((msg as { serverNow?: unknown }).serverNow);
          if (msg.type === 'leave:complete') {
            const pending = pendingLeaveRef.current;
            if (pending) {
              clearTimeout(pending.timeout);
              pendingLeaveRef.current = null;
              leaveCompletedRef.current = true;
              pending.resolve();
            }
            return;
          }
          if (msg.type === 'leave:failed') {
            const pending = pendingLeaveRef.current;
            if (pending) {
              clearTimeout(pending.timeout);
              pendingLeaveRef.current = null;
              pending.reject(new Error(msg.message || 'Could not save your table balance.'));
            }
            return;
          }
          if (msg.type === 'rebuy:complete' || msg.type === 'rebuy:failed') {
            const pending = pendingRebuysRef.current.get(msg.requestId as string);
            if (pending) {
              clearTimeout(pending.timeout);
              pendingRebuysRef.current.delete(pending.requestId);
              if (msg.type === 'rebuy:complete') {
                try {
                  const balances = readRebuyConfirmation(msg, pending.tableId);
                  setState(current => applyRebuyStack(current, pending.playerId, balances.chips));
                  applyWalletBalance(balances.walletBalance);
                  setActionError(null);
                  pending.resolve();
                } catch (error) {
                  pending.reject(error instanceof Error ? error : new Error('Your updated balance was not confirmed.'));
                }
              }
              else pending.reject(new Error((msg.error as string) || 'The rebuy was not completed.'));
            }
            return;
          }
          // ── WS IN audit (every message, regardless of payload shape) ──
          setLastWsAt(Date.now());
          setLastWsType(msg.type ?? '?');
          if (!msg.state) {
            console.log('[WS IN]', msg.type ?? '?', '(no state)', msg.reason ?? '');
          }
          // ── WS IN with state: invariant check ──────────────────────────
          if (msg.state) {
            const s = msg.state as GameState;
            const totalChips = s.players?.reduce((acc: number, p) => acc + (p.chips ?? 0), 0) ?? 0;
            const total = totalChips + (s.pot ?? 0) + (s.players?.reduce((acc: number, p) => acc + (p.bet ?? 0), 0) ?? 0);
            console.log('[WS IN]', msg.type, 'phase=', s.phase, 'pot=', s.pot, 'players=', s.players?.length, 'total(chips+pot+bets)=', total);
            // Phase reset → expect total to stay equal to prev hand's total.
            const phaseChanged = lastPhaseRef.current !== s.phase;
            if (lastTotalRef.current != null && total !== lastTotalRef.current) {
              const delta = total - lastTotalRef.current;
              // Allow legitimate changes only when humans buy in via 'rebuy'
              // (handled separately) — otherwise warn.
              console.warn('[CGP][client] chip+pot invariant changed', {
                prev: lastTotalRef.current, now: total, delta, phase: s.phase, prevPhase: lastPhaseRef.current,
              });
            }
            lastTotalRef.current = total;
            lastPhaseRef.current = s.phase;
            // Hand-start sanity: at ANTE/WAITING the pot should be 0.
            if ((s.phase === 'WAITING' || s.phase === 'ANTE') && (s.pot ?? 0) !== 0 && phaseChanged) {
              console.warn('[CGP][client] pot expected 0 at hand-start', { phase: s.phase, pot: s.pot });
            }
            // NOTE: invariant warning may legitimately fire on rebuy/reseat
            // (chips appear from outside the hand). Tolerated — diagnostic only.
          }

          if (msg.type === 'mode:init') {
            if (!msg.state || !Array.isArray((msg.state as GameState).players)) {
              reportTableConnection('failed'); ws.close(); return;
            }
            initialized = true;
            reportTableConnection('ready');
            const pid = msg.playerId as string;
            myIdRef.current = pid;
            setMyId(pid);
            for (const pending of pendingRebuysRef.current.values()) {
              if (pending.tableId === tableIdRef.current && pending.modeId === modeIdRef.current &&
                  pending.playerId === pid && ws.readyState === WebSocket.OPEN) {
                try { sendPendingRebuy(ws, pending); } catch {}
              }
            }
            if (msg.role === 'spectator' || pid === '__spectator__') {
              roleRef.current = 'spectator';
              setRole('spectator');
            } else {
              roleRef.current = 'player';
              setRole('player');
            }
            // FULL replace — no merge.
            setState(msg.state as GameState);
            setHasAuthoritativeState(true);
            setInitCount(c => c + 1);
            if (msg.sessionStats) {
              const ss = msg.sessionStats as SessionStats;
              sessionStatsRef.current = ss;
              setSessionStats(ss);
            }
            if (msg.crewId) { isClubTableRef.current = true; setIsClubTable(true); }
            return;
          }
          if (msg.type === 'mode:snapshot') {
            // Accept only a well-formed table snapshot (same bar as
            // mode:init): a players array must be present.
            if (!msg.state || !Array.isArray((msg.state as GameState).players)) return;
            // FULL replace — no merge.
            setState(msg.state as GameState);
            setHasAuthoritativeState(true);
            if (msg.sessionStats) {
              const ss = msg.sessionStats as SessionStats;
              sessionStatsRef.current = ss;
              setSessionStats(ss);
            }
            return;
          }
          if (msg.type === 'mode:error') {
            if (!initialized) reportTableConnection('failed', typeof msg.reason === 'string' && msg.reason ? msg.reason : undefined);
            console.error('[CGP] Server rejected mode connection:', msg.reason, 'modeId=', modeIdRef.current);
            return;
          }
          if (msg.type === 'mode:retired') {
            // A 9→4-cut retired mode. Show the plain-language message (never an
            // error code) and expose the store links so the UI can render a
            // one-tap Update button. Same failure reporting as mode:error so
            // the table doesn't hang on a spinner.
            if (!initialized) reportTableConnection('failed');
            const payload = msg as {
              modeId: string; modeName: string; message: string;
              storeUrls: { ios: string; android: string };
            };
            setRetiredMode({
              modeId: String(payload.modeId ?? ''),
              modeName: String(payload.modeName ?? 'This game'),
              message: String(payload.message ?? 'This game has been retired. Update the app to play the new lineup.'),
              storeUrls: payload.storeUrls ?? { ios: '', android: '' },
            });
            setActionError(String(payload.message ?? 'This game has been retired. Update the app to play the new lineup.'));
            console.info('[CGP] Retired mode:', payload.modeId);
            return;
          }
          if (msg.type === 'error') {
            if (!initialized) {
              // Pre-init errors (e.g. the cross-table seat guard) used to be
              // discarded here, so the player bounced to the lobby with no
              // explanation. Carry the server's message through so the
              // lobby banner can show it.
              reportTableConnection('failed', String(msg.message ?? '') || undefined);
              ws.close();
              return;
            }
            setActionError(String(msg.message ?? 'Action rejected.'));
            return;
          }

          // host_update: host identity or settings changed
          if (msg.type === 'host_update') {
            setHostId((msg.hostId as string | null) ?? null);
            if (msg.tableSettings) {
              setTableSettings(msg.tableSettings as { maxPlayers: number; botsEnabled: boolean; isInviteOnly: boolean });
            }
            if (msg.crewId) { isClubTableRef.current = true; setIsClubTable(true); }
            return;
          }

          // host_kicked: this player was removed by the host
          if (msg.type === 'host_kicked') {
            setKickedByHost(true);
            return;
          }

          // session_expired: server closed the connection because the session token expired.
          // Stop reconnecting — the user must re-authenticate.
          if (msg.type === 'session_expired') {
            reportTableConnection('failed');
            mountedRef.current = false;
            ws.close();
            return;
          }

          // Unhandled types — log so we can spot missing handlers.
          console.warn('[WS IN] unhandled message type', msg.type);
        } catch (err) {
          console.error('[WS IN] parse failed', err);
        }
      };

      ws.onclose = () => {
        rejectPendingRebuys(pendingRebuysRef.current, 'Table connection closed before the rebuy was confirmed.');
        if (!mountedRef.current) return;
        if (!lifecycleActive) return;
        reportTableConnection('connecting');
        reconnRef.current = setTimeout(connectOnce, nextGameBackoffMs(backoffAttemptRef.current++));
      };

      ws.onerror = () => {
        rejectPendingRebuys(pendingRebuysRef.current, 'Table connection failed before the rebuy was confirmed.');
        ws.close();
      };
    }

    // iOS Safari kills WebSocket connections when the tab is backgrounded.
    // On visibility restored, force an immediate reconnect instead of waiting
    // for the onclose → 3-8 s delay to fire (which may never fire while hidden).
    // Wake = page visible again (iOS kills background sockets) or network back.
    // The backoff restarts from zero and a dead/closing socket reconnects now
    // instead of sitting out the rest of its delay.
    const offWake = onNetworkWake(() => {
      backoffAttemptRef.current = 0;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnRef.current) { clearTimeout(reconnRef.current); reconnRef.current = null; }
        void connectOnce();
      }
    });

    void connectOnce();

    return () => {
      lifecycleActive = false;
      mountedRef.current = false;
      liveness.stop();
      if (livenessRef.current === liveness) livenessRef.current = null;
      offWake();
      if (reconnRef.current) { clearTimeout(reconnRef.current); reconnRef.current = null; }
      const ss = sessionStatsRef.current;
      if (ss.handsPlayed > 0) {
        saveSessionResult(ss.netProfit, ss.handsPlayed, ss.startChips);
      }
      const ws = wsRef.current;
      if (ws) {
        if (!leaveCompletedRef.current && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({
              type: 'leave',
              tableId: tableIdRef.current,
              playerId: sessionId.current,
              leaveId: leaveRequestId.current,
            }));
          } catch {}
        }
        ws.close();
        wsRef.current = null;
      }
      if (pendingLeaveRef.current) {
        clearTimeout(pendingLeaveRef.current.timeout);
        pendingLeaveRef.current.reject(new Error('Table connection closed before the balance was confirmed.'));
        pendingLeaveRef.current = null;
      }
      for (const pending of pendingRebuysRef.current.values()) {
        clearTimeout(pending.timeout);
        pending.reject(new Error('Table connection closed before the rebuy was confirmed.'));
      }
      pendingRebuysRef.current.clear();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaveAndSettle = useCallback((): Promise<void> => {
    if (pendingLeaveRef.current) return pendingLeaveRef.current.promise;
    if (leaveCompletedRef.current) return Promise.resolve();
    if (leaveStartRef.current) return leaveStartRef.current;

    let starting!: Promise<void>;
    starting = (async () => {
      try {
        await assertTableProtocolCapability('leave');
        if (pendingLeaveRef.current) return await pendingLeaveRef.current.promise;
        if (leaveCompletedRef.current) return;

        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          throw new Error('Table connection is unavailable. Your balance was not confirmed.');
        }

        let resolve!: () => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
        const timeout = setTimeout(() => {
          pendingLeaveRef.current = null;
          reject(new Error('Timed out saving your table balance. Please try again.'));
        }, 30000);
        pendingLeaveRef.current = { promise, resolve, reject, timeout };
        try {
          ws.send(JSON.stringify({
            type: 'leave',
            tableId: tableIdRef.current,
            playerId: sessionId.current,
            leaveId: leaveRequestId.current,
          }));
        } catch {
          clearTimeout(timeout);
          pendingLeaveRef.current = null;
          reject(new Error('Could not send the table-leave request. Your balance was not confirmed.'));
        }
        await promise;
      } finally {
        if (leaveStartRef.current === starting) leaveStartRef.current = null;
      }
    })();
    leaveStartRef.current = starting;
    return starting;
  }, []);

  const requestRebuy = useCallback((kind: RebuyKind, amount?: number): Promise<void> =>
    runSingleRebuyFlight(rebuyFlightRef, async () => {
    if (roleRef.current === 'spectator') throw new Error('Watching only — get chips and rejoin to play.');
    await assertTableProtocolCapability(kind === 'borrow' ? 'borrow' : 'rebuy');
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !myIdRef.current) {
      return Promise.reject(new Error('Table connection is unavailable. Your rebuy was not confirmed.'));
    }
    const requestId = createLeaveRequestId();
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingRebuysRef.current.delete(requestId);
        reject(new Error('Timed out waiting for the server to confirm your rebuy. Please check your stack before retrying.'));
      }, 30_000);
      const pending: PendingRebuy = {
        tableId: tableIdRef.current,
        modeId: modeIdRef.current,
        playerId: myIdRef.current,
        requestId,
        kind,
        amount,
        resolve,
        reject,
        timeout,
      };
      pendingRebuysRef.current.set(requestId, pending);
      try {
        sendPendingRebuy(ws, pending);
      } catch {
        clearTimeout(timeout);
        pendingRebuysRef.current.delete(requestId);
        reject(new Error('Could not send the rebuy request. Your stack was not confirmed.'));
      }
    });
  }), []);

  const handleAction = useCallback((action: string, payload?: unknown) => {
    if (roleRef.current === 'spectator') return;
    if (action === 'rebuy') {
      const amount = typeof payload === 'number' ? payload :
        payload && typeof payload === 'object' && 'amount' in payload && typeof payload.amount === 'number'
          ? payload.amount : undefined;
      setActionError(null);
      return requestRebuy('reserve', amount).catch(error => {
        setActionError(error instanceof Error ? error.message : 'The rebuy was not completed.');
      });
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      console.warn('[CGP][client] mode:action DROPPED — ws not open', { action, readyState: ws?.readyState });
      return;
    }
    const outgoing = {
      type: 'mode:action' as const,
      tableId: tableIdRef.current,
      modeId: modeIdRef.current,
      playerId: myIdRef.current,
      action,
      payload: payload ?? null,
    };
    console.log('[CGP][client] → mode:action', outgoing);
    setActionError(null);
    ws.send(JSON.stringify(outgoing));
  }, [requestRebuy]);

  const sendHostAction = useCallback((
    type: 'host:kick' | 'host:settings',
    payload: Record<string, unknown>
  ) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type, tableId: tableIdRef.current, playerId: myIdRef.current, ...payload }));
  }, []);

  useAuthoritativeCelebrations(state, modeId, lastWsType);
  return { state, handleAction, actionError, retiredMode, myId, role, sessionStats, lastWsAt, lastWsType, hasAuthoritativeState, initCount, hostId, tableSettings, isClubTable, sendHostAction, kickedByHost, leaveAndSettle, requestRebuy };
}
