export type TableConnectionStatus = 'connecting' | 'ready' | 'failed';
export const TABLE_CONNECTION_EVENT = 'cgp:table-connection';
export const TABLE_JOIN_TIMEOUT_MS = 15_000;
export interface TableConnectionHealth {
  status: TableConnectionStatus;
  path: string;
  updatedAt: number;
  /** True once this path has reached 'ready' at least once this
   *  session. Distinguishes a FIRST connection ("Connecting…") from an
   *  actual re-connection ("Reconnecting…") — Detroit 2026-10-24: the
   *  guard previously called every initial connect a reconnect. */
  hasConnectedBefore: boolean;
  /** Server-supplied reason for a 'failed' status (e.g. the seat guard's
   *  "Already seated at another table…"). Carried through returnToLobby so
   *  the lobby can show the player WHY they were bounced instead of one
   *  fixed sentence. Absent when the server gave no reason. */
  failureReason?: string;
}
let latest: TableConnectionHealth | null = null;
const readyPaths = new Set<string>();
const TABLE_EXIT_MESSAGE_KEY = 'cgp_table_exit_message';
const TABLE_EXIT_TARGET_KEY = 'cgp_table_exit_target';
export function returnToLobby(reason = 'local', message?: string) {
  try {
    sessionStorage.setItem('cgp_skip_welcome_back_once', '1');
    // One-shot exit message: set when the server gave a reason, cleared on
    // any exit that has none so a stale reason never outlives its exit.
    if (message) sessionStorage.setItem(TABLE_EXIT_MESSAGE_KEY, message);
    else sessionStorage.removeItem(TABLE_EXIT_MESSAGE_KEY);
    // Remember the table URL we bounced from so the lobby's exit card can
    // offer a one-tap RETRY back to the same table. Unlike the message, the
    // target is kept even on a reason-less exit — the retry is still valid.
    const target = `${window.location.pathname}${window.location.search ?? ''}`;
    if (target && target !== '/') sessionStorage.setItem(TABLE_EXIT_TARGET_KEY, target);
  } catch {}
  window.location.replace(`/?tableExit=${encodeURIComponent(reason)}`);
}
/** The server-supplied reason stored by returnToLobby for the lobby banner. */
export function getTableExitMessage(): string | null {
  try { return sessionStorage.getItem(TABLE_EXIT_MESSAGE_KEY); } catch { return null; }
}
/** The table URL stored by returnToLobby, for the exit card's RETRY button. */
export function getTableExitTarget(): string | null {
  try { return sessionStorage.getItem(TABLE_EXIT_TARGET_KEY); } catch { return null; }
}
export function getTableConnectionHealth() { return latest; }
export function reportTableConnection(status: TableConnectionStatus, failureReason?: string) {
  if (typeof window === 'undefined') return;
  const path = window.location.pathname;
  if (status === 'ready') readyPaths.add(path);
  latest = {
    status,
    path,
    updatedAt: Date.now(),
    hasConnectedBefore: readyPaths.has(path),
    ...(status === 'failed' && failureReason ? { failureReason } : {}),
  };
  window.dispatchEvent(new CustomEvent(TABLE_CONNECTION_EVENT, { detail: latest }));
}
export function isTablePath(path: string): boolean {
  return /^\/(?:badugi|flushedup|box-chevy|ladyluck(?:\/spectate)?|join\/[^/]+)\/?$/.test(path);
}
