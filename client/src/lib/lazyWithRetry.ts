// ─── lazyWithRetry — survive deploys that delete old hashed chunks ──────────
// Phase 2 round 2 (B2). A player on build N navigates after build N+1 ships;
// N's chunk files are gone, the dynamic import fails, and React.lazy would
// throw. On a chunk-load failure we reload the page ONCE (sessionStorage
// guard, 60s) so the browser picks up the new index.html and its chunks.

import { lazy, type ComponentType } from 'react';

const RELOAD_KEY = 'cgp_chunk_reload_at';
const RELOAD_GUARD_MS = 60_000;

const CHUNK_ERROR =
  /ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|is not a valid JavaScript MIME type/i;

export function isChunkLoadError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return CHUNK_ERROR.test(text);
}

/** Reload once per RELOAD_GUARD_MS. Returns true iff a reload was started. */
export function reloadOnce(now: number = Date.now()): boolean {
  let last = 0;
  try { last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0) || 0; } catch { return false; }
  if (now - last < RELOAD_GUARD_MS) return false;
  try { sessionStorage.setItem(RELOAD_KEY, String(now)); } catch { return false; }
  window.location.reload();
  return true;
}

export function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      // Never resolve while the page reloads, so Suspense keeps its fallback.
      if (isChunkLoadError(err) && reloadOnce()) return new Promise<never>(() => {});
      throw err; // second failure inside the guard → RouteErrorBoundary
    }
  });
}
