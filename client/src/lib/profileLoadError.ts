// Typed profile-load failure (Phase 2 round 2, SF7). The loader throws this
// for every non-OK HTTP response, so classification reads the status and the
// server's error code, not the localStorage guest_locked side channel (a
// leftover flag used to mask real failures and bring back the $0 render).

export class ProfileLoadError extends Error {
  constructor(
    readonly status: number | null,
    readonly code: string | null,
    message: string,
    /** The profile id the failing request was made with (guest-init). */
    readonly requestedId: string | null = null,
  ) {
    super(message);
    this.name = 'ProfileLoadError';
  }
}

export type ProfileLoadFailureKind = 'guest_locked' | 'signed_out' | 'legacy_unknown' | 'error';

export function classifyProfileLoadFailure(err: unknown): ProfileLoadFailureKind {
  if (err instanceof Error && err.message === 'just_logged_out') return 'signed_out';
  if (err instanceof ProfileLoadError) {
    if (err.status === 403) return 'guest_locked';
    if (err.status === 404 && err.code === 'LEGACY_ID_UNKNOWN') return 'legacy_unknown';
  }
  return 'error'; // network failure, 400, 404, 5xx — recoverable, must be shown
}

/** Build a ProfileLoadError from a non-OK response. message stays the bare
 *  status ("500"), as before, so the loadError surface reads the same. */
export async function profileLoadErrorFrom(res: Response, requestedId: string | null): Promise<ProfileLoadError> {
  const body = await res.json().catch(() => null) as { code?: string } | null;
  return new ProfileLoadError(res.status, typeof body?.code === 'string' ? body.code : null, `${res.status}`, requestedId);
}
