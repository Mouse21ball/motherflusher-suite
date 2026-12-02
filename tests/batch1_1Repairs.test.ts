// ─── Batch 1.1 (Phase 2) — follow-up repairs to the Batch 1 fixes ───────────
// (1) persistence.ensurePlayerIdentity: a stored identity is NEVER rewritten
//     client-side, UUID or not (round 3, V3 — production has non-UUID TEXT
//     profile ids). Only a server LEGACY_ID_UNKNOWN answer retires an id, via
//     replaceUnknownLegacyIdentity (compare-and-swap, every other field kept).
// (2) YardPlayerHeader STRIPES: Batch 1 gave CHIPS a FAILED TO LOAD state
//     when the profile failed to load, but STRIPES still rendered ?? 0 in
//     that state — the same false-zero disease. STRIPES now mirrors CHIPS.
//     The header is a React component and this node harness has no DOM
//     renderer (same limit Batch 1 hit), so the component change is covered
//     by source pins in the repo's established *.pins style, plus typecheck.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';

function stubLocalStorage(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    _store: store,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTITY_KEY = 'poker_table_identity';

describe('Round 3 — stored identities are never rewritten client-side', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const legacy = {
    id: 'analytics-device-12345',
    name: 'Tammy',
    avatarSeed: 'analytic',
    createdAt: 1730000000000,
    avatarId: 'fox',
    guestSecret: 'guest-secret-xyz',
  };

  it('returns a stored non-UUID identity byte-identical (only the server may retire an id)', async () => {
    const raw = JSON.stringify(legacy);
    const ls = stubLocalStorage({ [IDENTITY_KEY]: raw });
    (globalThis as any).localStorage = ls;
    const persistence = await import('../client/src/lib/persistence');

    expect(persistence.ensurePlayerIdentity()).toEqual(legacy);
    expect(ls._store.get(IDENTITY_KEY)).toBe(raw);
  });

  it('replaceUnknownLegacyIdentity swaps only the id the server named, keeping every other field', async () => {
    const ls = stubLocalStorage({ [IDENTITY_KEY]: JSON.stringify(legacy) });
    (globalThis as any).localStorage = ls;
    const persistence = await import('../client/src/lib/persistence');

    expect(persistence.replaceUnknownLegacyIdentity('some-other-id')).toBe(false);
    expect(JSON.parse(ls._store.get(IDENTITY_KEY)!).id).toBe(legacy.id);

    expect(persistence.replaceUnknownLegacyIdentity(legacy.id)).toBe(true);
    const stored = JSON.parse(ls._store.get(IDENTITY_KEY)!);
    expect(UUID_RE.test(stored.id)).toBe(true);
    expect({ ...stored, id: legacy.id }).toEqual(legacy);
    expect(persistence.ensurePlayerIdentity().id).toBe(stored.id);
    // A UUID is never replaced, even when named.
    expect(persistence.replaceUnknownLegacyIdentity(stored.id)).toBe(false);
  });

  it('returns a stored UUID identity untouched (no rewrite of storage)', async () => {
    const good = {
      id: '3f6b8f2e-9c1a-4e5d-8a7b-2c4d6e8f0a1b',
      name: 'ReturningPlayer',
      avatarSeed: '3f6b8f2e',
      createdAt: 1730000000000,
      avatarId: null,
      guestSecret: null,
    };
    const raw = JSON.stringify(good);
    const ls = stubLocalStorage({ [IDENTITY_KEY]: raw });
    (globalThis as any).localStorage = ls;
    const persistence = await import('../client/src/lib/persistence');

    expect(persistence.ensurePlayerIdentity()).toEqual(good);
    expect(ls._store.get(IDENTITY_KEY)).toBe(raw);
  });

  it('adopts a non-UUID legacy analytics id verbatim when no identity is stored', async () => {
    const ls = stubLocalStorage({ poker_table_analytics_id: 'analytics-device-12345' });
    (globalThis as any).localStorage = ls;
    const persistence = await import('../client/src/lib/persistence');

    expect(persistence.ensurePlayerIdentity().id).toBe('analytics-device-12345');
  });
});

describe('Batch 1.1 — YardPlayerHeader STRIPES error state (source pins)', () => {
  const header = readFileSync('client/src/components/YardPlayerHeader.tsx', 'utf8');
  const stripesStart = header.indexOf('data-yard-balance="stripes"');
  const stripesBlock = header.slice(stripesStart, header.indexOf('</div>', stripesStart));

  it('the STRIPES block exists and is located', () => {
    expect(stripesStart).toBeGreaterThan(-1);
    expect(stripesBlock.length).toBeGreaterThan(0);
  });

  it('STRIPES shows the unavailable indicator when the profile failed to load', () => {
    expect(stripesBlock).toContain('!profile && loadError');
    expect(stripesBlock).toContain('data-testid="text-stripes-unavailable"');
    expect(stripesBlock).toContain('FAILED TO LOAD');
  });

  it('STRIPES still renders the real balance (including a true 0) when there is no load error', () => {
    expect(stripesBlock).toContain('(profile?.stripes ?? 0).toLocaleString()');
  });

  it('the CHIPS unavailable indicator from Batch 1 is still in place', () => {
    expect(header).toContain('data-testid="text-bankroll-unavailable"');
  });
});
