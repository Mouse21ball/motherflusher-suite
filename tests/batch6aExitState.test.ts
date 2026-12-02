// ─── Batch 6A (Phase 2) — designed table-exit state ─────────────────────────
// Unit coverage for the pure-logic piece of E3a, at the level this node
// harness allows (no DOM renderer is installed, so the Home exit card itself
// is verified by typecheck + headless screenshots):
//
// returnToLobby now also persists the table URL it bounced from
// (cgp_table_exit_target = pathname + search) so the lobby exit card can
// offer a one-tap RETRY to the same table. The target round-trips through
// getTableExitTarget(); a reason-less exit clears a stale exit MESSAGE but
// keeps the target (the retry stays valid). The redirect URL format is
// unchanged (Batch 1 pins /?tableExit=unavailable|timeout).

import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('Batch 6A — table exit target plumbing', () => {
  beforeEach(() => {
    vi.resetModules();
    const sessionStore = new Map<string, string>();
    (globalThis as any).sessionStorage = {
      getItem: (k: string) => (sessionStore.has(k) ? sessionStore.get(k)! : null),
      setItem: (k: string, v: string) => { sessionStore.set(k, String(v)); },
      removeItem: (k: string) => { sessionStore.delete(k); },
    };
    (globalThis as any).window = {
      location: { pathname: '/box-chevy', search: '?t=ABC123&qp=1', replace: vi.fn() },
      dispatchEvent: () => true,
    };
    if (typeof (globalThis as any).CustomEvent === 'undefined') {
      (globalThis as any).CustomEvent = class { type: string; detail: any; constructor(type: string, init: any) { this.type = type; this.detail = init?.detail; } };
    }
  });

  it('exit target round-trips through returnToLobby (pathname + search)', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    m.returnToLobby('unavailable', 'Already seated at another table. Please leave that table first.');
    expect((globalThis as any).window.location.replace).toHaveBeenCalledWith('/?tableExit=unavailable');
    expect(m.getTableExitTarget()).toBe('/box-chevy?t=ABC123&qp=1');
    expect(m.getTableExitMessage()).toBe('Already seated at another table. Please leave that table first.');
  });

  it('a reason-less exit clears a stale message but keeps the target', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    m.returnToLobby('unavailable', 'Already seated at another table. Please leave that table first.');
    expect(m.getTableExitMessage()).toBe('Already seated at another table. Please leave that table first.');
    expect(m.getTableExitTarget()).toBe('/box-chevy?t=ABC123&qp=1');

    m.returnToLobby('timeout');
    expect((globalThis as any).window.location.replace).toHaveBeenCalledWith('/?tableExit=timeout');
    expect(m.getTableExitMessage()).toBeNull();
    expect(m.getTableExitTarget()).toBe('/box-chevy?t=ABC123&qp=1');
  });

  it('target tracks the latest exit when the player bounces from another table', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    m.returnToLobby('unavailable', 'Already seated at another table. Please leave that table first.');
    (globalThis as any).window.location.pathname = '/badugi';
    (globalThis as any).window.location.search = '?t=ZZZ999';
    m.returnToLobby('timeout');
    expect(m.getTableExitTarget()).toBe('/badugi?t=ZZZ999');
  });

  it('no target is stored before any exit', async () => {
    const m = await import('../client/src/lib/tableConnectionHealth');
    expect(m.getTableExitTarget()).toBeNull();
  });
});
