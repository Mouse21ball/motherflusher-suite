/**
 * Post-game continuation (Dot P0 WS5 remainder): after settlement the
 * player chooses PLAY AGAIN / FIND ANOTHER / CHANGE GAME instead of the
 * hand silently auto-continuing with leaving buried in the header.
 *
 * FIND ANOTHER reuses the Home quick-play selection rules exactly
 * (most-populated WAITING public table for the mode, else a fresh
 * qp=1 table) — no new matchmaking. The current table is excluded so
 * "another" never re-seats the player where they already are.
 */
import { apiUrl } from './apiConfig';
import { generateTableCode } from './tableSession';

export type PostGameMode = 'badugi' | 'flushed_up' | 'box_chevy' | 'ladyluck';

export const POST_GAME_MODE_PATH: Record<PostGameMode, string> = {
  badugi: '/badugi',
  flushed_up: '/flushedup',
  box_chevy: '/box-chevy',
  ladyluck: '/ladyluck',
};

export interface LiveTableEntryLike {
  tableId: string;
  modeId: string;
  phase: string;
  humanCount: number;
  botCount?: number;
  maxPlayers?: number;
  isInviteOnly?: boolean;
}

/**
 * Best other table for the mode, mirroring Home navigateToMode:
 * WAITING, at least one human, a seat open, not invite-only,
 * most humans first. Returns null when nothing joinable exists.
 */
export function pickAnotherTable<T extends LiveTableEntryLike>(
  tables: readonly T[],
  mode: PostGameMode,
  currentTableId: string | null | undefined,
): T | null {
  const joinable = tables
    .filter(t =>
      t.modeId === mode &&
      t.tableId !== currentTableId &&
      t.phase === 'WAITING' &&
      t.humanCount > 0 &&
      t.humanCount < (t.maxPlayers ?? 5) &&
      !t.isInviteOnly)
    .sort((a, b) => b.humanCount - a.humanCount);
  return joinable[0] ?? null;
}

export interface FindAnotherResult {
  url: string;
  tableId: string;
  /** True when seated at an existing table, false for a fresh qp table. */
  matched: boolean;
  humanCount: number;
  botCount: number;
}

export async function findAnotherTableUrl(
  mode: PostGameMode,
  currentTableId: string | null | undefined,
  fetchTables: () => Promise<LiveTableEntryLike[]> = async () => {
    const res = await fetch(apiUrl('/api/tables'));
    if (!res.ok) throw new Error(`tables ${res.status}`);
    return res.json() as Promise<LiveTableEntryLike[]>;
  },
  newCode: () => string = generateTableCode,
): Promise<FindAnotherResult> {
  const path = POST_GAME_MODE_PATH[mode];
  try {
    const pick = pickAnotherTable(await fetchTables(), mode, currentTableId);
    if (pick) {
      return {
        url: `${path}?t=${pick.tableId}`,
        tableId: pick.tableId,
        matched: true,
        humanCount: pick.humanCount,
        botCount: pick.botCount ?? 0,
      };
    }
  } catch { /* fall through to a fresh table, same as Home quick play */ }
  const code = newCode();
  return { url: `${path}?t=${code}&qp=1`, tableId: code, matched: false, humanCount: 0, botCount: 0 };
}

/**
 * Row visibility: shown during the settlement phase for a hand/race the
 * player has not already answered. PLAY AGAIN records the hand key as
 * dismissed; the next hand has a new key, and any phase change away
 * from settlement hides the row regardless.
 */
export function shouldShowPostGame(
  settlementPhase: boolean,
  handKey: string | number | null | undefined,
  dismissedHandKey: string | number | null | undefined,
): boolean {
  if (!settlementPhase) return false;
  if (handKey == null) return true;
  return handKey !== dismissedHandKey;
}
