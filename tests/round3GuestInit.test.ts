// ─── Round 3 (Phase 2) — guest-init id formats (V3) ─────────────────────────
// Bots never resolve; legacy-format ids are lookup-only and need real proof;
// the UUID path is unchanged.

import { describe, expect, it } from 'vitest';
import {
  classifyGuestInitId, decideGuestInit, LEGACY_ID_CLAIM_SUNSET, type GuestFacts,
} from '../server/guestTrust';
import { lookupProfileIdSchema } from '../shared/profileId';

const UUID = '3f2b8c1e-9d4a-4b7e-8f21-0c6d5e4a3b2c';
const beforeSunset = new Date(LEGACY_ID_CLAIM_SUNSET.getTime() - 60_000);
const guest = (id: string, over: Partial<GuestFacts> = {}): GuestFacts => ({
  id, hasCredentials: false, guestSecretHash: null, stripes: 0, hasPurchases: false, ...over,
});

describe('classifyGuestInitId', () => {
  it('splits uuid / bot / legacy', () => {
    expect(classifyGuestInitId(UUID)).toBe('uuid');
    expect(classifyGuestInitId(`bot_${UUID}`)).toBe('bot');
    expect(classifyGuestInitId(`BOT_${UUID}`)).toBe('bot');
    expect(classifyGuestInitId('analytics-device-12345')).toBe('legacy');
  });
});

describe('lookupProfileIdSchema', () => {
  it('accepts UUID and bounded printable legacy ids, rejects junk', () => {
    expect(lookupProfileIdSchema.safeParse(UUID).success).toBe(true);
    expect(lookupProfileIdSchema.safeParse('analytics-device-12345').success).toBe(true);
    expect(lookupProfileIdSchema.safeParse('').success).toBe(false);
    expect(lookupProfileIdSchema.safeParse('has space').success).toBe(false);
    expect(lookupProfileIdSchema.safeParse('x'.repeat(129)).success).toBe(false);
  });
});

describe('decideGuestInit — legacy-format ids (lookup only)', () => {
  const id = '__legacy_placeholder';

  it('no profile (incl. every bot — the route passes null) → 404 LEGACY_ID_UNKNOWN, never create', () => {
    expect(decideGuestInit({ profile: null, idFormat: 'legacy', now: beforeSunset }))
      .toMatchObject({ action: 'refuse', status: 404, code: 'LEGACY_ID_UNKNOWN' });
  });
  it('existing, no proof, before sunset → 403: the bare id never claims a non-UUID profile', () => {
    expect(decideGuestInit({ profile: guest(id), idFormat: 'legacy', now: beforeSunset }))
      .toMatchObject({ action: 'refuse', status: 403, code: 'GUEST_PROOF_REQUIRED' });
  });
  it('existing + live session → claim via session', () => {
    expect(decideGuestInit({ profile: guest(id), sessionPlayerId: id, idFormat: 'legacy', now: beforeSunset }))
      .toEqual({ action: 'claim', via: 'session' });
  });
  it('existing + installation binding → claim via installation', () => {
    expect(decideGuestInit({ profile: guest(id), installationOwnerId: id, idFormat: 'legacy', now: beforeSunset }))
      .toEqual({ action: 'claim', via: 'installation' });
  });
  it('credentials and protected rules still apply first', () => {
    expect(decideGuestInit({ profile: guest(id, { hasCredentials: true }), idFormat: 'legacy' }))
      .toMatchObject({ code: 'HAS_CREDENTIALS' });
    expect(decideGuestInit({ profile: guest(id, { stripes: 5 }), idFormat: 'legacy', now: beforeSunset }))
      .toMatchObject({ code: 'RECOVERY_REQUIRED' });
  });
});

describe('decideGuestInit — UUID path unchanged', () => {
  it('no profile → create; omitted idFormat means uuid', () => {
    expect(decideGuestInit({ profile: null })).toEqual({ action: 'create' });
    expect(decideGuestInit({ profile: null, idFormat: 'uuid' })).toEqual({ action: 'create' });
  });
  it('legacy UUID guest before sunset may still claim with the bare id', () => {
    expect(decideGuestInit({ profile: guest(UUID), now: beforeSunset }))
      .toEqual({ action: 'claim', via: 'legacy-id' });
  });
});
