// ─── Yard Hours ───────────────────────────────────────────────────────────────
// Daily prime-time window, 8:00–10:00 PM Eastern: one coordination signal so
// the thin player base concentrates into real PvP tables instead of colliding
// with bots at random hours. No prizes, no currency — identity and honest
// live counts only. Pure math shared by client (banner, matchmaking) and
// server (bot-fill delay) so both sides always agree on the window.
// ET handling mirrors shared/championship.ts (Intl parts + offset iteration),
// so DST transition days resolve correctly.

export const YARD_HOURS_TIME_ZONE = "America/New_York";
export const YARD_HOURS_START_HOUR_ET = 20; // 8:00 PM ET
export const YARD_HOURS_END_HOUR_ET = 22; // 10:00 PM ET

/** First-bot seat delay: longer during Yard Hours so humans can arrive. */
export const BOT_FIRST_SEAT_DELAY_MS = 8_000;
export const BOT_FIRST_SEAT_DELAY_YARD_HOURS_MS = 20_000;

interface EtParts {
  year: number; month: number; day: number;
  hour: number; minute: number; second: number;
}

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: YARD_HOURS_TIME_ZONE,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hour12: false,
});

function etPartsOf(instant: Date): EtParts {
  const parts = etFormat.formatToParts(instant);
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return {
    year: get("year"), month: get("month"), day: get("day"),
    hour: get("hour") % 24, minute: get("minute"), second: get("second"),
  };
}

/**
 * UTC instant of `hour`:00 ET on the given ET date. Iterates the offset
 * guess twice so DST transition days resolve correctly (same approach as
 * championship's etMidnightUtc).
 */
function etWallUtc(year: number, month: number, day: number, hour: number): Date {
  let guess = Date.UTC(year, month - 1, day, hour + 5); // EST offset guess
  for (let i = 0; i < 2; i++) {
    const et = etPartsOf(new Date(guess));
    const etAsUtc = Date.UTC(et.year, et.month - 1, et.day, et.hour, et.minute, et.second);
    const targetAsUtc = Date.UTC(year, month - 1, day, hour);
    guess += targetAsUtc - etAsUtc;
  }
  return new Date(guess);
}

function shiftEtDate(year: number, month: number, day: number, days: number) {
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export interface YardHoursWindow {
  /** True while the window is open (20:00 ≤ ET < 22:00). */
  live: boolean;
  /** Start of the current window when live, otherwise the next window's start. */
  startsAt: Date;
  /** End of the current window when live, otherwise the next window's end. */
  endsAt: Date;
  /** Milliseconds until the window opens; 0 while live. */
  msUntilStart: number;
  /** Milliseconds until the window closes; 0 while not live. */
  msUntilEnd: number;
}

/** The Yard Hours window containing `now`, or the next one if not live. */
export function yardHoursWindow(now: Date = new Date()): YardHoursWindow {
  const et = etPartsOf(now);
  const todayStart = etWallUtc(et.year, et.month, et.day, YARD_HOURS_START_HOUR_ET);
  const todayEnd = etWallUtc(et.year, et.month, et.day, YARD_HOURS_END_HOUR_ET);
  const t = now.getTime();

  if (t >= todayStart.getTime() && t < todayEnd.getTime()) {
    return {
      live: true,
      startsAt: todayStart,
      endsAt: todayEnd,
      msUntilStart: 0,
      msUntilEnd: todayEnd.getTime() - t,
    };
  }
  if (t < todayStart.getTime()) {
    return {
      live: false,
      startsAt: todayStart,
      endsAt: todayEnd,
      msUntilStart: todayStart.getTime() - t,
      msUntilEnd: 0,
    };
  }
  const tomorrow = shiftEtDate(et.year, et.month, et.day, 1);
  const startsAt = etWallUtc(tomorrow.year, tomorrow.month, tomorrow.day, YARD_HOURS_START_HOUR_ET);
  const endsAt = etWallUtc(tomorrow.year, tomorrow.month, tomorrow.day, YARD_HOURS_END_HOUR_ET);
  return {
    live: false,
    startsAt,
    endsAt,
    msUntilStart: startsAt.getTime() - t,
    msUntilEnd: 0,
  };
}

/** True during Yard Hours (8:00–10:00 PM ET). */
export function isYardHours(now: Date = new Date()): boolean {
  return yardHoursWindow(now).live;
}

/**
 * Delay before the first bot seats at a fresh table. During Yard Hours
 * humans get 20s to arrive before bots start filling; otherwise 8s.
 * `baseMs` lets engines with a different house delay (Flushed Up: 10s)
 * keep it outside the window.
 */
export function botFirstSeatDelayMs(now: Date = new Date(), baseMs: number = BOT_FIRST_SEAT_DELAY_MS): number {
  return isYardHours(now) ? BOT_FIRST_SEAT_DELAY_YARD_HOURS_MS : baseMs;
}

/** Human countdown label: "2h 14m", "45m", "under a minute". */
export function yardHoursCountdownLabel(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return "under a minute";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}
