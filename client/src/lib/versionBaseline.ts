// ─── versionBaseline ────────────────────────────────────────────────────────
// Pure decision behind useVersionCheck (Batch 3, Phase 2 — finding F10).
//
// The baseline for "is an update available" is the commit THIS client was
// built with (BUILD_COMMIT, baked in at build time), never the first poll's
// server commit: a client that loads already-stale must be flagged on its
// very first check, which the old first-poll baseline could never do — it
// recorded whatever the server was running as "what I loaded with".
//
// 'unknown' covers every case where no honest comparison exists — dev
// builds (both sides report "unknown"), a missing field, a failed shape —
// and never produces a banner.

export type VersionVerdict = 'current' | 'update' | 'unknown';

export function evaluateVersion(serverCommit: unknown, clientCommit: string): VersionVerdict {
  if (typeof serverCommit !== 'string' || serverCommit === '' || serverCommit === 'unknown') {
    return 'unknown';
  }
  if (!clientCommit || clientCommit === 'unknown') return 'unknown';
  return serverCommit === clientCommit ? 'current' : 'update';
}
