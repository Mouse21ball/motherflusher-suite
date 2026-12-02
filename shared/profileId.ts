// ─── profileId — which profile-id formats the server accepts, and for what ──
// Phase 2 round 2 (V3). Production player_profiles.id is TEXT and 216 legacy
// guest profiles have non-UUID ids. New profiles are ALWAYS created with a
// UUID; a legacy id is accepted only to LOOK UP a profile that already exists.

import { z } from "zod";

export const UUID_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Bounded, printable ASCII, no whitespace. Tighten to the real legacy shape
// once production query Q1 confirms it (e.g. /^guest_\d{13}_[a-z0-9]{6,}$/).
export const LEGACY_PROFILE_ID_PATTERN = /^[\x21-\x7e]{1,128}$/;

export function isUuidId(value: string): boolean {
  return UUID_ID_PATTERN.test(value);
}

export function isLookupableProfileId(value: string): boolean {
  return isUuidId(value) || LEGACY_PROFILE_ID_PATTERN.test(value);
}

/** For request bodies that LOOK UP an existing profile (guest-init, claim). */
export const lookupProfileIdSchema = z.string().refine(isLookupableProfileId, "Invalid profile id");

/** For anything that CREATES a profile. Unchanged rule: UUID only. */
export const createProfileIdSchema = z.string().uuid();

/** Error code returned when a non-UUID id has no profile behind it. */
export const LEGACY_ID_UNKNOWN = "LEGACY_ID_UNKNOWN";
