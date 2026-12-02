// ─── Batch 3 (Phase 2) — connection integrity: F9 watchdog + backoff, ───────
// F10 version baseline, F15 Lady Luck spectate reconnect.
//
// Unit coverage for the pure/shared pieces, at the level this node harness
// allows (no DOM renderer, no live server): the React hooks/pages that
// consume them are verified by typecheck, and live socket behavior against
// a real server is a Phase 3 staging item.
//
// (a) nextBackoffMs — the reconnect delay is a REAL exponential schedule
//     (the old code claimed "exponential back-off" in a comment while
//     computing a flat ~3–4 s), doubling per attempt, jittered, capped.
// (b) SocketLiveness — pings on its interval while the socket is healthy;
//     ANY inbound message resets the staleness clock; after STALE_AFTER_MS
//     of total silence it closes the socket exactly once (so the host's
//     existing onclose → reconnect path fires); it never touches a socket
//     that isn't OPEN and never fires twice for one death.
// (c) evaluateVersion — the baseline is the client's OWN build commit:
//     a client whose first-ever poll already finds a different server
//     commit is 'update' (the F10 regression: the old hook recorded the
//     first poll's server commit as its baseline, so an already-stale
//     client was never prompted). Dev/"unknown" on either side never flags.

import { describe, expect, it, vi } from 'vitest';
import {
  SocketLiveness,
  nextBackoffMs,
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  STALE_AFTER_MS,
  type LivenessSocket,
} from '@/lib/socketLiveness';
import { evaluateVersion } from '@/lib/versionBaseline';

// ─── (a) backoff ────────────────────────────────────────────────────────────

describe('nextBackoffMs', () => {
  it('doubles per attempt at the jitter floor', () => {
    const floor = () => 0;
    expect(nextBackoffMs(0, floor)).toBe(BACKOFF_BASE_MS / 2);
    expect(nextBackoffMs(1, floor)).toBe(BACKOFF_BASE_MS);
    expect(nextBackoffMs(2, floor)).toBe(BACKOFF_BASE_MS * 2);
    expect(nextBackoffMs(3, floor)).toBe(BACKOFF_BASE_MS * 4);
  });

  it('reaches the full exponential value at the jitter ceiling', () => {
    const ceil = () => 1;
    expect(nextBackoffMs(0, ceil)).toBe(BACKOFF_BASE_MS);
    expect(nextBackoffMs(2, ceil)).toBe(BACKOFF_BASE_MS * 4);
  });

  it('is capped at BACKOFF_MAX_MS no matter how many attempts', () => {
    for (const attempt of [10, 20, 100]) {
      const delay = nextBackoffMs(attempt, () => 1);
      expect(delay).toBe(BACKOFF_MAX_MS);
      expect(nextBackoffMs(attempt, () => 0)).toBe(BACKOFF_MAX_MS / 2);
    }
  });

  it('treats a negative attempt as attempt 0', () => {
    expect(nextBackoffMs(-3, () => 0)).toBe(BACKOFF_BASE_MS / 2);
  });

  it('always lands inside [exp/2, exp] for real randomness', () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
      for (let i = 0; i < 25; i++) {
        const delay = nextBackoffMs(attempt);
        expect(delay).toBeGreaterThanOrEqual(exp / 2);
        expect(delay).toBeLessThanOrEqual(exp);
      }
    }
  });
});

// ─── (b) watchdog ───────────────────────────────────────────────────────────

class FakeSocket implements LivenessSocket {
  readyState = 1; // OPEN
  sent: string[] = [];
  closeCalls = 0;
  send(data: string) { this.sent.push(data); }
  close() { this.closeCalls++; this.readyState = 3; }
}

function makeWatchdog(staleAfterMs = 1_000, pingIntervalMs = 100) {
  let now = 0;
  let intervalFn: (() => void) | null = null;
  const clearSpy = vi.fn();
  const onStale = vi.fn();
  const liveness = new SocketLiveness({
    staleAfterMs,
    pingIntervalMs,
    now: () => now,
    setIntervalFn: (fn) => { intervalFn = fn; return 1 as unknown as ReturnType<typeof setInterval>; },
    clearIntervalFn: clearSpy,
    onStale,
  });
  return {
    liveness,
    onStale,
    clearSpy,
    tick: () => intervalFn?.(),
    advance: (ms: number) => { now += ms; },
  };
}

describe('SocketLiveness', () => {
  it('pings on each tick while the socket is fresh', () => {
    const { liveness, tick, advance } = makeWatchdog();
    const socket = new FakeSocket();
    liveness.attach(socket);
    liveness.start();
    tick();
    advance(100);
    tick();
    expect(socket.sent).toEqual(['{"type":"ping"}', '{"type":"ping"}']);
    expect(socket.closeCalls).toBe(0);
    liveness.stop();
  });

  it('closes the socket exactly once after STALE_AFTER of silence', () => {
    const { liveness, tick, advance, onStale } = makeWatchdog(1_000);
    const socket = new FakeSocket();
    liveness.attach(socket);
    liveness.start();
    advance(999);
    tick(); // still inside the window — ping, no close
    expect(socket.closeCalls).toBe(0);
    advance(1); // exactly at the stale threshold, no activity since attach
    // (the ping at 999 does not count as activity — only inbound does)
    expect(liveness.checkNow()).toBe(true);
    expect(socket.closeCalls).toBe(1);
    expect(onStale).toHaveBeenCalledTimes(1);
    // A second pass must not re-fire: one death, one close, one reconnect.
    expect(liveness.checkNow()).toBe(false);
    tick();
    expect(socket.closeCalls).toBe(1);
    liveness.stop();
  });

  it('any inbound message resets the staleness clock', () => {
    const { liveness, tick, advance } = makeWatchdog(1_000);
    const socket = new FakeSocket();
    liveness.attach(socket);
    liveness.start();
    advance(900);
    liveness.noteActivity(); // a game frame (or pong) arrived
    advance(900); // 1800 ms since attach, only 900 since last activity
    tick();
    expect(socket.closeCalls).toBe(0);
    advance(101); // now 1001 ms since last activity
    expect(liveness.checkNow()).toBe(true);
    liveness.stop();
  });

  it('never pings or closes a socket that is not OPEN', () => {
    const { liveness, tick, advance } = makeWatchdog(100);
    const socket = new FakeSocket();
    socket.readyState = 0; // CONNECTING
    liveness.attach(socket);
    liveness.start();
    advance(10_000);
    tick();
    expect(socket.sent).toEqual([]);
    expect(socket.closeCalls).toBe(0);
    expect(liveness.checkNow()).toBe(false);
    liveness.stop();
  });

  it('attach resets the window for a fresh socket', () => {
    const { liveness, advance } = makeWatchdog(1_000);
    const first = new FakeSocket();
    liveness.attach(first);
    liveness.start();
    advance(5_000);
    expect(liveness.checkNow()).toBe(true); // first socket died of silence

    const second = new FakeSocket();
    liveness.attach(second); // reconnect produced a new socket
    expect(liveness.checkNow()).toBe(false); // fresh window, not stale
    advance(999);
    expect(liveness.checkNow()).toBe(false);
    advance(1);
    expect(liveness.checkNow()).toBe(true);
    expect(second.closeCalls).toBe(1);
    liveness.stop();
  });

  it('stop clears the interval and detaches', () => {
    const { liveness, tick, clearSpy } = makeWatchdog();
    const socket = new FakeSocket();
    liveness.attach(socket);
    liveness.start();
    liveness.stop();
    expect(clearSpy).toHaveBeenCalledTimes(1);
    tick(); // a stray captured tick after stop must do nothing
    expect(socket.sent).toEqual([]);
  });

  it('uses the shipped defaults (35 s stale window)', () => {
    expect(STALE_AFTER_MS).toBe(35_000);
  });
});

// ─── (c) version baseline ───────────────────────────────────────────────────

describe('evaluateVersion', () => {
  it('same commit on both sides is current', () => {
    expect(evaluateVersion('abc123', 'abc123')).toBe('current');
  });

  it('a different server commit is an update — including on the first poll (F10)', () => {
    // The client was BUILT at 'old'; the server already runs 'new' when the
    // client first loads. The old hook recorded 'new' as its baseline and
    // never flagged this; the baseline must be the client commit.
    expect(evaluateVersion('new', 'old')).toBe('update');
  });

  it('dev builds never flag: client commit unknown', () => {
    expect(evaluateVersion('abc123', 'unknown')).toBe('unknown');
    expect(evaluateVersion('abc123', '')).toBe('unknown');
  });

  it('an unknown/missing server commit never flags', () => {
    expect(evaluateVersion('unknown', 'abc123')).toBe('unknown');
    expect(evaluateVersion('', 'abc123')).toBe('unknown');
    expect(evaluateVersion(undefined, 'abc123')).toBe('unknown');
    expect(evaluateVersion(null, 'abc123')).toBe('unknown');
    expect(evaluateVersion(42, 'abc123')).toBe('unknown');
  });
});
