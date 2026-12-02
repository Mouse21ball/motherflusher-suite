// ─── socketLiveness ─────────────────────────────────────────────────────────
// Shared liveness watchdog + reconnect backoff for the game's WebSocket
// paths (Batch 3, Phase 2 — finding F9).
//
// The failure this fixes: a half-open socket. When the server restarts
// (deploy) or the network silently drops, the TCP connection can die
// without the browser ever firing onclose — the socket sits in readyState
// OPEN forever, no messages arrive, the reconnect logic never runs, and
// the table freezes on the last frame. Every socket path in the app had
// this hole; none had a heartbeat.
//
// The server already answers an application-level {type:'ping'} with
// {type:'pong'} (server/rooms.ts). This module pings on an interval and
// treats ANY inbound message as proof of life. If nothing arrives for
// STALE_AFTER_MS the connection is presumed dead and the socket is
// closed — deliberately, so the host's EXISTING onclose → reconnect path
// (and the TableEscapeGuard's Connecting/Reconnecting overlay) runs
// exactly as it does for an ordinary drop. The watchdog never reconnects
// anything itself and never reports connection state.
//
// Backoff: nextBackoffMs is the real exponential schedule the reconnect
// comments always claimed existed (the code was a flat ~3–4 s). Equal
// jitter: delay ∈ [exp/2, exp], exp doubling per attempt, capped.

export const PING_INTERVAL_MS = 15_000;
/** Two full ping cycles plus slack: a live server answers a ping within
 *  milliseconds, so 35 s of total inbound silence means the pipe is dead,
 *  not quiet. A healthy-but-idle table still receives its own pongs. */
export const STALE_AFTER_MS = 35_000;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
/** Seated players must beat the server's reconnect window — game sockets
 *  never wait longer than this between attempts. */
export const GAME_BACKOFF_MAX_MS = 8_000;

/** Exponential backoff with equal jitter. attempt is 0-based and resets
 *  on each successful open. Pure — the random source is injectable. */
export function nextBackoffMs(attempt: number, random: () => number = Math.random, maxMs: number = BACKOFF_MAX_MS): number {
  const exp = Math.min(maxMs, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.round(exp / 2 + random() * (exp / 2));
}

/** Backoff for game sockets (Badugi, generic mode, table room, Lady Luck
 *  play). Spectate keeps nextBackoffMs's 30 s ceiling. */
export function nextGameBackoffMs(attempt: number, random: () => number = Math.random): number {
  return nextBackoffMs(attempt, random, GAME_BACKOFF_MAX_MS);
}

/** The slice of WebSocket the watchdog needs — structural so tests can
 *  drive it with a fake. Handler slots are optional so fakes may omit them. */
export interface LivenessSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen?: ((ev: any) => any) | null;
  onmessage?: ((ev: any) => any) | null;
  onerror?: ((ev: any) => any) | null;
  onclose?: ((ev: any) => any) | null;
}

/** Abandon a dead socket NOW. On a half-open connection close() waits for a
 *  closing handshake that never completes, so the browser's onclose can be
 *  tens of seconds late. Detach every handler (nothing from this socket can
 *  reach the host again) and invoke the host's own onclose once, with an
 *  abnormal-closure event, so its existing reconnect path runs immediately. */
export function abandonSocket(socket: LivenessSocket): void {
  const hostOnClose = socket.onclose;
  socket.onopen = null;
  socket.onmessage = null;
  socket.onerror = null;
  socket.onclose = null;
  try { socket.close(); } catch { /* already gone */ }
  if (typeof hostOnClose !== 'function') return;
  const ev = typeof CloseEvent === 'function'
    ? new CloseEvent('close', { code: 1006, reason: 'liveness_stale', wasClean: false })
    : { type: 'close', code: 1006, reason: 'liveness_stale', wasClean: false };
  try { hostOnClose.call(socket, ev); } catch (err) { console.error('[socketLiveness] host onclose threw', err); }
}

/** Fires cb when the network comes back or the page becomes visible —
 *  the moments a pending backoff should be skipped. Returns an unsubscribe. */
export function onNetworkWake(cb: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const onOnline = () => cb();
  const onVisible = () => { if (document.visibilityState === 'visible') cb(); };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

const WS_OPEN = 1; // WebSocket.OPEN — numeric so node tests need no DOM global.

export interface SocketLivenessOptions {
  pingIntervalMs?: number;
  staleAfterMs?: number;
  now?: () => number;
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
  /** Fired once, just before the watchdog closes a stale socket. */
  onStale?: () => void;
}

export class SocketLiveness {
  private readonly pingIntervalMs: number;
  private readonly staleAfterMs: number;
  private readonly now: () => number;
  private readonly setIntervalFn: NonNullable<SocketLivenessOptions['setIntervalFn']>;
  private readonly clearIntervalFn: NonNullable<SocketLivenessOptions['clearIntervalFn']>;
  private readonly onStale?: () => void;

  private socket: LivenessSocket | null = null;
  private lastActivityAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private staleDeclared = false;
  private readonly onVisibility = () => {
    // Timers are throttled/suspended in background tabs, so a socket can
    // go stale while hidden with no tick ever firing. Re-check the moment
    // the player comes back — this is the deploy-while-phone-locked case.
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.checkNow();
    }
  };

  constructor(options: SocketLivenessOptions = {}) {
    this.pingIntervalMs = options.pingIntervalMs ?? PING_INTERVAL_MS;
    this.staleAfterMs = options.staleAfterMs ?? STALE_AFTER_MS;
    this.now = options.now ?? Date.now;
    this.setIntervalFn = options.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms));
    this.clearIntervalFn = options.clearIntervalFn ?? ((id) => clearInterval(id));
    this.onStale = options.onStale;
  }

  /** Bind to a (new) socket. Call on every connect; resets the clock so a
   *  fresh socket gets a full stale window to complete its handshake. */
  attach(socket: LivenessSocket): void {
    this.socket = socket;
    this.staleDeclared = false;
    this.lastActivityAt = this.now();
  }

  /** Any inbound message — game frame or pong — proves the pipe is alive. */
  noteActivity(): void {
    this.lastActivityAt = this.now();
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = this.setIntervalFn(() => this.tick(), this.pingIntervalMs);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  stop(): void {
    if (this.timer !== null) {
      this.clearIntervalFn(this.timer);
      this.timer = null;
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.socket = null;
  }

  /** One watchdog pass. Returns true iff this pass declared the socket
   *  stale and closed it. Exposed for the visibility re-check and tests. */
  checkNow(): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== WS_OPEN || this.staleDeclared) return false;
    if (this.now() - this.lastActivityAt < this.staleAfterMs) return false;
    this.staleDeclared = true;
    this.onStale?.();
    abandonSocket(socket); // host's onclose → reconnect runs now, not when the browser gets round to it
    return true;
  }

  private tick(): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WS_OPEN) return;
    if (this.checkNow()) return; // stale — closed; the host's onclose reconnects
    try {
      socket.send(JSON.stringify({ type: 'ping' }));
    } catch {
      // A send on a dying socket can throw — treat it as a failed probe
      // and let the stale check close the socket on the next tick.
    }
  }
}
