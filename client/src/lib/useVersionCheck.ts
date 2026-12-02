import { useState, useEffect, useCallback } from 'react';
import { BUILD_COMMIT } from './buildInfo';
import { evaluateVersion } from './versionBaseline';
import { isNativeShell } from './nativeShell';

/**
 * useVersionCheck — polls /api/version and flags when the server is running
 * a different build than the one this client was built with.
 *
 * Detroit 2026-10-15: Phones cache aggressively. Even with no-cache on
 * index.html, a user mid-session won't pick up a deploy until they refresh.
 * This shows a "new version available" prompt so they know to reload.
 *
 * Batch 3 (F10): the baseline is the client's own BUILD_COMMIT, baked in at
 * build time — not the first poll's server commit. The old baseline meant
 * a client that loaded already-stale recorded the NEW server commit as its
 * own and was never prompted. Dev builds report "unknown" on the client
 * side and are never flagged (see versionBaseline).
 */

const POLL_MS = 60_000; // check every minute

export function useVersionCheck() {
  const [updateAvailable, setUpdateAvailable] = useState(false);

  const check = useCallback(async () => {
    // Native shells bundle the JS at app-build time (capacitor.config.ts has
    // no server.url), so BUILD_COMMIT can never match a redeployed server and
    // a reload cannot fix it — the store update is the native refresh path.
    if (isNativeShell()) return;
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (evaluateVersion(data?.commit, BUILD_COMMIT) === 'update') {
        setUpdateAvailable(true);
      }
    } catch {
      // Network hiccup — try again next poll, don't flag
    }
  }, []);

  useEffect(() => {
    check();
    const timer = setInterval(check, POLL_MS);

    // Also check when the user comes back to the tab — catches deploys
    // that happened while the phone was locked/asleep
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [check]);

  const refresh = useCallback(() => {
    window.location.reload();
  }, []);

  return { updateAvailable, refresh };
}
