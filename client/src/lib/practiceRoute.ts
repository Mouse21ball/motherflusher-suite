// Practice routes: /practice/<mode>. Client-local, bots or simulation only, no
// account data (D-01: no currency, missions, championship or mastery credit).
// A mode is listed here only once its practice page exists.
// Ids match the Home mode cards exactly (flushedup, box_chevy).
export const PRACTICE_MODES = ["badugi", "ladyluck", "flushedup", "box_chevy"] as const;
export type PracticeModeId = (typeof PRACTICE_MODES)[number];

function normalize(pathname: string): string {
  return pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
}

export function practiceModeFromPath(pathname: string): PracticeModeId | null {
  const match = /^\/practice\/([a-z_]+)$/.exec(normalize(pathname));
  if (!match) return null;
  return (PRACTICE_MODES as readonly string[]).includes(match[1]) ? (match[1] as PracticeModeId) : null;
}

export function isPracticeModeId(id: string): id is PracticeModeId {
  return (PRACTICE_MODES as readonly string[]).includes(id);
}

export function practicePath(mode: PracticeModeId): string {
  return `/practice/${mode}`;
}

export function isPracticeBadugiPath(pathname: string): boolean {
  return practiceModeFromPath(pathname) === "badugi";
}

export function isPracticeBadugiRoute(): boolean {
  return typeof window !== "undefined" && isPracticeBadugiPath(window.location.pathname);
}
