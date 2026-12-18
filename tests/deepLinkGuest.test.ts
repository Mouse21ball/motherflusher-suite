import { describe, it, expect } from 'vitest';
import {
  parsePlayMode, hasInvalidPlayParam, normalizeRefCode, captureRefCode,
  getRefCode, REF_CODE_KEY, PLAY_MODE_PATH,
} from '../client/src/lib/deepLink';
import { readFileSync } from 'node:fs';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    map,
  };
}

describe('parsePlayMode', () => {
  it('maps canonical + alias mode ids', () => {
    expect(parsePlayMode('?play=badugi')).toBe('badugi');
    expect(parsePlayMode('?play=flushed-up')).toBe('flushed_up');
    expect(parsePlayMode('?play=flushed')).toBe('flushed_up');
    expect(parsePlayMode('?play=flushedup')).toBe('flushed_up');
    expect(parsePlayMode('?play=box-chevy')).toBe('box_chevy');
    expect(parsePlayMode('?play=boxchevy')).toBe('box_chevy');
    expect(parsePlayMode('?play=lady-luck')).toBe('lady_luck');
    expect(parsePlayMode('?play=ladyluck')).toBe('lady_luck');
    expect(parsePlayMode('?play=BADUGI')).toBe('badugi');
  });
  it('rejects missing/invalid modes (normal Home)', () => {
    expect(parsePlayMode('')).toBeNull();
    expect(parsePlayMode('?ref=webgames')).toBeNull();
    expect(parsePlayMode('?play=holdem')).toBeNull();
    expect(parsePlayMode('?play=')).toBeNull();
    expect(hasInvalidPlayParam('?play=holdem')).toBe(true);
    expect(hasInvalidPlayParam('?play=badugi')).toBe(false);
    expect(hasInvalidPlayParam('')).toBe(false);
  });
  it('paths match the real routes', () => {
    expect(PLAY_MODE_PATH).toEqual({
      badugi: '/badugi', flushed_up: '/flushedup',
      box_chevy: '/box-chevy', lady_luck: '/ladyluck',
    });
  });
});

describe('ref capture', () => {
  it('normalizes ambassador slugs, rejects junk', () => {
    expect(normalizeRefCode('WebGames')).toBe('webgames');
    expect(normalizeRefCode(' cookout-spades ')).toBe('cookout-spades');
    expect(normalizeRefCode('a')).toBeNull();
    expect(normalizeRefCode('-bad')).toBeNull();
    expect(normalizeRefCode('has space')).toBeNull();
    expect(normalizeRefCode('x'.repeat(33))).toBeNull();
    expect(normalizeRefCode(null)).toBeNull();
  });
  it('captures on first load and persists', () => {
    const s = fakeStorage();
    expect(captureRefCode('?play=badugi&ref=WebGames', s)).toBe('webgames');
    expect(s.map.get(REF_CODE_KEY)).toBe('webgames');
    expect(getRefCode(s)).toBe('webgames');
  });
  it('first-touch wins: later refs never overwrite', () => {
    const s = fakeStorage({ [REF_CODE_KEY]: 'first-ambassador' });
    expect(captureRefCode('?ref=second', s)).toBe('first-ambassador');
    expect(getRefCode(s)).toBe('first-ambassador');
  });
  it('no ref param = nothing stored', () => {
    const s = fakeStorage();
    expect(captureRefCode('?play=badugi', s)).toBeNull();
    expect(s.map.size).toBe(0);
  });
});

describe('wiring', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  it('main captures ref, bootstrap sends it, server records on create', () => {
    expect(read('client/src/main.tsx')).toContain('captureRefCode()');
    expect(read('client/src/lib/useServerProfile.ts')).toContain('refCode: getRefCode()');
    const routes = read('server/routes.ts');
    expect(routes).toContain('refCode && decision.action === "create"');
    expect(routes).toContain('ref_code: refCode');
  });
  it('age gate still precedes the deep-link bypass; Home seats via matchmaking', () => {
    const gate = read('client/src/components/WelcomeGate.tsx');
    expect(gate.indexOf('if (!ageOk')).toBeLessThan(gate.indexOf('peekPlayMode()'));
    const home = read('client/src/pages/Home.tsx');
    expect(home).toContain('consumePlayMode()');
    expect(home).toContain('navigateToMode(mode, PLAY_MODE_PATH[mode])');
  });
});
