// ─── Weekly Yard Championship ────────────────────────────────────────────────
// Dot P1 retention: the competition leg of identity → chain → second mode →
// friend → crew → competition → trophy. Every week (Mon–Sun, Eastern) real
// play across all four modes earns championship points; the week's top
// player is Yard Champion until the next week crowns a new one. Identity
// only — title/badge, NO currency prizes (economy stays untouched).
//
// Points are win-weighted and daily-capped so volume alone can't trivially
// win: a hand is 1 point, a win adds 9 (10 total), and at most 300 points
// count per day. A 100-hand grind at a 35% win rate earns ~415 raw but caps
// at 300; showing up and winning across the week beats one marathon day.
//
// Week rollover is computed from the week key (the Monday's ET date), never
// from a cron: standings are rows keyed by week, last week's champion is
// simply the top row of last week's key. Pure math shared by server (award +
// standings) and client (countdown) so they can never disagree.

export const CHAMPIONSHIP_TIME_ZONE = "America/New_York";
export const CHAMPIONSHIP_POINTS_PER_HAND = 1;
export const CHAMPIONSHIP_WIN_BONUS = 9;
export const CHAMPIONSHIP_DAILY_CAP = 300;
export const CHAMPIONSHIP_STANDINGS_LIMIT = 25;

export interface ChampionshipStanding {
  rank: number;
  playerId: string;
  displayName: string;
  points: number;
  hands: number;
  wins: number;
  /** True when the account has no email/password linked (guest identity). */
  isGuest: boolean;
}

export interface ChampionshipMe {
  /** 1-based rank, or null when the viewer has no points this week. */
  rank: number | null;
  points: number;
  hands: number;
  wins: number;
  pointsToday: number;
  dailyCap: number;
  /** Viewer won last week and holds the title until this week ends. */
  isDefendingChampion: boolean;
}

export interface ChampionshipChampion {
  weekKey: string;
  playerId: string;
  displayName: string;
  points: number;
  hands: number;
  wins: number;
}

export interface ChampionshipResponse {
  /** Monday of the current championship week, ET date (YYYY-MM-DD). */
  weekKey: string;
  /** ISO instant the current week ends (next Monday 00:00 ET). */
  weekEndsAt: string;
  pointsPerHand: number;
  winBonus: number;
  dailyCap: number;
  standings: ChampionshipStanding[];
  me: ChampionshipMe;
  lastChampion: ChampionshipChampion | null;
}

export function championshipPointsForHand(won: boolean): number {
  return CHAMPIONSHIP_POINTS_PER_HAND + (won ? CHAMPIONSHIP_WIN_BONUS : 0);
}

/** Points that actually count after the daily cap. */
export function cappedDailyPoints(pointsAlreadyToday: number, earned: number): number {
  const already = Number.isFinite(pointsAlreadyToday) && pointsAlreadyToday > 0
    ? Math.floor(pointsAlreadyToday) : 0;
  const add = Number.isFinite(earned) && earned > 0 ? Math.floor(earned) : 0;
  return Math.min(CHAMPIONSHIP_DAILY_CAP, already + add);
}

interface EtDate { year: number; month: number; day: number }

const etDateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: CHAMPIONSHIP_TIME_ZONE,
  year: "numeric", month: "2-digit", day: "2-digit",
});

function etDateOf(instant: Date): EtDate {
  const parts = etDateFormat.formatToParts(instant);
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function formatKey({ year, month, day }: EtDate): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

function shiftDays(date: EtDate, days: number): EtDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** ET calendar date (YYYY-MM-DD) containing the instant. */
export function championshipDayKey(instant: Date = new Date()): string {
  return formatKey(etDateOf(instant));
}

/** Monday (ET) of the championship week containing the instant. */
export function championshipWeekKey(instant: Date = new Date()): string {
  const et = etDateOf(instant);
  const dow = new Date(Date.UTC(et.year, et.month - 1, et.day)).getUTCDay(); // 0=Sun
  const sinceMonday = (dow + 6) % 7;
  return formatKey(shiftDays(et, -sinceMonday));
}

/** Week key exactly one week before the given week key. */
export function previousChampionshipWeekKey(weekKey: string): string {
  const [year, month, day] = weekKey.split("-").map(Number);
  return formatKey(shiftDays({ year, month, day }, -7));
}

/**
 * UTC instant of 00:00 ET on the given ET date. Iterates the offset guess
 * twice so DST transition days resolve correctly.
 */
function etMidnightUtc(date: EtDate): Date {
  let guess = Date.UTC(date.year, date.month - 1, date.day, 5); // EST offset
  for (let i = 0; i < 2; i++) {
    const et = etDateOf(new Date(guess));
    const etAsUtc = Date.UTC(et.year, et.month - 1, et.day);
    const targetAsUtc = Date.UTC(date.year, date.month - 1, date.day);
    // Time-of-day in ET at the guess, from the difference between the
    // instant and ET-midnight-of-its-own-date expressed in UTC terms.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: CHAMPIONSHIP_TIME_ZONE, hour12: false,
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(guess));
    const get = (type: string) => Number(parts.find(p => p.type === type)?.value) % 24;
    const etTimeMs = ((get("hour") * 60 + get("minute")) * 60 + get("second")) * 1000;
    guess += (targetAsUtc - etAsUtc) - etTimeMs;
  }
  return new Date(guess);
}

/** ISO instant the week containing `instant` ends (next Monday 00:00 ET). */
export function championshipWeekEndsAt(instant: Date = new Date()): string {
  const [year, month, day] = championshipWeekKey(instant).split("-").map(Number);
  return etMidnightUtc(shiftDays({ year, month, day }, 7)).toISOString();
}

/**
 * Competition rank ("1224" style): 1 + number of players strictly ahead on
 * points. Ties share a rank; the standings order breaks ties by wins, then
 * fewer hands, but the rank number itself is points-only.
 */
export function championshipRank(points: number, allPoints: readonly number[]): number {
  return 1 + allPoints.filter(p => p > points).length;
}
