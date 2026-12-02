// Broke-rescue claim helpers shared by Bonus Center and Home (Phase 2 round 3).
// A refused claim shows the server's coded reason (SEATED, ON_COOLDOWN, …)
// instead of a generic failure.

export const RESCUE_SEATED_COPY = 'Leave your table to claim — chips in play still count as your bankroll';

export class RescueClaimError extends Error {
  constructor(readonly serverMessage: string | null) {
    super(serverMessage ?? 'rescue_claim_failed');
    this.name = 'RescueClaimError';
  }
}

export async function rescueClaimErrorFrom(res: Response): Promise<RescueClaimError> {
  const body = await res.json().catch(() => null) as { error?: string } | null;
  return new RescueClaimError(typeof body?.error === 'string' && body.error ? body.error : null);
}

export function rescueClaimErrorMessage(err: unknown): string {
  return err instanceof RescueClaimError && err.serverMessage
    ? err.serverMessage
    : 'Rescue claim failed — please try again.';
}
