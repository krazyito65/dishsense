/**
 * Strict UTC storage & local-timezone display utilities.
 *
 * INVARIANT: All timestamps persisted to Firestore, Cloud Storage metadata,
 * API payloads, and worker queues MUST be ISO-8601 UTC strings ending in 'Z'.
 * UI rendering and daily summary bucketing convert to the viewer's IANA timezone.
 */

export const UTC_ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

export function isUtcIso(value: string): boolean {
  if (!UTC_ISO_REGEX.test(value)) {
    return false;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

export function assertUtcIso(value: string, label = "timestamp"): string {
  if (!isUtcIso(value)) {
    throw new Error(`Invalid UTC ISO-8601 ${label}: "${value}". Must end with 'Z'.`);
  }
  return value;
}

export function nowUtcIso(): string {
  return new Date().toISOString();
}

export function toUtcIso(input: Date | number | string): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Cannot convert invalid date value to UTC ISO string: ${String(input)}`);
  }
  return date.toISOString();
}

export function getViewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/**
 * Maps a UTC ISO timestamp to its local calendar day key ("YYYY-MM-DD")
 * in the specified IANA timezone. Correctly handles midnight rollovers and DST.
 */
export function getLocalDayKey(utcIso: string, timeZone: string): string {
  assertUtcIso(utcIso, "utcIso");
  const date = new Date(utcIso);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error(`Failed to format local day key for ${utcIso} in ${timeZone}`);
  }
  return `${year}-${month}-${day}`;
}

export function todayLocalDayKey(timeZone: string = getViewerTimeZone()): string {
  return getLocalDayKey(nowUtcIso(), timeZone);
}

/**
 * Shifts a "YYYY-MM-DD" calendar day key by whole calendar days (DST-safe via UTC noon anchor).
 */
export function shiftDayKey(dayKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) {
    throw new Error(`Invalid day key "${dayKey}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const anchor = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  anchor.setUTCDate(anchor.getUTCDate() + deltaDays);
  return anchor.toISOString().slice(0, 10);
}

export function formatLocalTime(utcIso: string, timeZone: string): string {
  assertUtcIso(utcIso, "utcIso");
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(utcIso));
}

export function formatLocalDateTime(utcIso: string, timeZone: string): string {
  assertUtcIso(utcIso, "utcIso");
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(utcIso));
}

export function formatShortDay(dayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const anchor = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(anchor);
}

/**
 * Returns the local hour (0..23) for a UTC ISO timestamp in the specified IANA timezone.
 */
export function getLocalHour(utcIso: string, timeZone: string): number {
  assertUtcIso(utcIso, "utcIso");
  const date = new Date(utcIso);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  });
  const hourStr = formatter.formatToParts(date).find((p) => p.type === "hour")?.value ?? "0";
  const parsed = Number.parseInt(hourStr, 10);
  if (!Number.isFinite(parsed)) return 0;
  return parsed === 24 ? 0 : parsed;
}

/**
 * Returns true if the YYYY-MM-DD calendar day falls on Saturday or Sunday.
 */
export function isWeekendDayKey(dayKey: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) {
    throw new Error(`Invalid day key "${dayKey}". Expected YYYY-MM-DD.`);
  }
  const anchor = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  const dow = anchor.getUTCDay();
  return dow === 0 || dow === 6;
}

/**
 * Returns the inclusive number of calendar days between two YYYY-MM-DD keys (0 if toDay < fromDay).
 */
export function countCalendarDaysInclusive(fromDay: string, toDay: string): number {
  const mFrom = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDay);
  const mTo = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDay);
  if (!mFrom || !mTo) {
    throw new Error(`Invalid day range "${fromDay}".."${toDay}". Expected YYYY-MM-DD.`);
  }
  const startMs = Date.UTC(Number(mFrom[1]), Number(mFrom[2]) - 1, Number(mFrom[3]), 12, 0, 0);
  const endMs = Date.UTC(Number(mTo[1]), Number(mTo[2]) - 1, Number(mTo[3]), 12, 0, 0);
  if (endMs < startMs) return 0;
  return Math.round((endMs - startMs) / 86_400_000) + 1;
}

export interface CalendarDayCell {
  dayKey: string;
  dayOfMonth: number;
  inMonth: boolean;
}

/**
 * Validates a YYYY-MM-DD day key and returns its YYYY-MM month key.
 */
export function getMonthKey(dayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) {
    throw new Error(`Invalid day key "${dayKey}". Expected YYYY-MM-DD.`);
  }
  return dayKey.slice(0, 7);
}

/**
 * Shifts a YYYY-MM month key by whole calendar months (DST-safe via UTC noon anchor on the 15th).
 */
export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error(`Invalid month key "${monthKey}". Expected YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const anchor = new Date(Date.UTC(year, month - 1 + deltaMonths, 15, 12, 0, 0));
  return anchor.toISOString().slice(0, 7);
}

/**
 * Formats a YYYY-MM month key (e.g. "2026-12") into a localized heading (e.g. "December 2026").
 */
export function formatMonthHeading(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error(`Invalid month key "${monthKey}". Expected YYYY-MM.`);
  }
  const anchor = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15, 12, 0, 0));
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(anchor);
}

/**
 * Builds a Sunday-through-Saturday calendar grid (28, 35, or 42 cells) for a YYYY-MM month key.
 */
export function buildCalendarMonthGrid(monthKey: string): CalendarDayCell[] {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error(`Invalid month key "${monthKey}". Expected YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const firstDow = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0, 12, 0, 0)).getUTCDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
  const gridStart = shiftDayKey(`${monthKey}-01`, -firstDow);
  const monthPrefix = `${monthKey}-`;

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dayKey = shiftDayKey(gridStart, i);
    cells.push({
      dayKey,
      dayOfMonth: Number(dayKey.slice(8, 10)),
      inMonth: dayKey.startsWith(monthPrefix),
    });
  }
  return cells;
}

/**
 * Collects all local YYYY-MM-DD day keys that have at least one food entry or water log.
 */
export function collectDaysWithData(
  entries: readonly { loggedAtUtc: string }[],
  waterLogs: readonly { loggedAtUtc: string }[],
  timeZone: string,
): Set<string> {
  const days = new Set<string>();
  for (const entry of entries) {
    if (isUtcIso(entry.loggedAtUtc)) {
      days.add(getLocalDayKey(entry.loggedAtUtc, timeZone));
    }
  }
  for (const log of waterLogs) {
    if (isUtcIso(log.loggedAtUtc)) {
      days.add(getLocalDayKey(log.loggedAtUtc, timeZone));
    }
  }
  return days;
}

export interface CalendarYearCell {
  year: number;
  inDecade: boolean;
}

export interface CalendarDecadeGrid {
  decadeStart: number;
  decadeEnd: number;
  years: CalendarYearCell[];
}

/**
 * Builds a YYYY-MM month key from a year and 1-indexed month (1..12).
 */
export function makeMonthKey(year: number, month1To12: number): string {
  if (!Number.isInteger(month1To12) || month1To12 < 1 || month1To12 > 12) {
    throw new Error(`Invalid month "${month1To12}". Expected integer 1..12.`);
  }
  return `${String(year).padStart(4, "0")}-${String(month1To12).padStart(2, "0")}`;
}

/**
 * Formats a 1-indexed month (1..12) into its short localized name (e.g. "Dec").
 */
export function formatShortMonth(month1To12: number): string {
  if (!Number.isInteger(month1To12) || month1To12 < 1 || month1To12 > 12) {
    throw new Error(`Invalid month "${month1To12}". Expected integer 1..12.`);
  }
  const anchor = new Date(Date.UTC(2026, month1To12 - 1, 15, 12, 0, 0));
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "short",
  }).format(anchor);
}

/**
 * Builds a 12-cell decade year grid (decadeStart - 1 through decadeStart + 10).
 */
export function buildDecadeYearGrid(anchorYear: number): CalendarDecadeGrid {
  const decadeStart = Math.floor(anchorYear / 10) * 10;
  const decadeEnd = decadeStart + 9;
  const years: CalendarYearCell[] = [];
  for (let y = decadeStart - 1; y <= decadeStart + 10; y++) {
    years.push({
      year: y,
      inDecade: y >= decadeStart && y <= decadeEnd,
    });
  }
  return { decadeStart, decadeEnd, years };
}

/**
 * Extracts distinct YYYY-MM month keys from a set of YYYY-MM-DD day keys.
 */
export function collectMonthsWithData(daysWithData: ReadonlySet<string>): Set<string> {
  const months = new Set<string>();
  for (const dayKey of daysWithData) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      months.add(dayKey.slice(0, 7));
    }
  }
  return months;
}

/**
 * Extracts distinct numeric years from a set of YYYY-MM-DD day keys.
 */
export function collectYearsWithData(daysWithData: ReadonlySet<string>): Set<number> {
  const years = new Set<number>();
  for (const dayKey of daysWithData) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      years.add(Number(dayKey.slice(0, 4)));
    }
  }
  return years;
}

/**
 * Resolves a UTC ISO timestamp (`...Z`) for a target local calendar day (`YYYY-MM-DD`).
 * Keeps `nowUtc` verbatim when `dayKey` matches today's local day in `timeZone`;
 * otherwise anchors to local noon (`12:00`) in `timeZone` (DST-safe).
 */
export function resolveLoggedAtUtcForDay(
  dayKey: string,
  timeZone: string,
  nowUtc: string = nowUtcIso(),
): string {
  assertUtcIso(nowUtc, "nowUtc");
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) {
    throw new Error(`Invalid day key "${dayKey}". Expected YYYY-MM-DD.`);
  }
  if (getLocalDayKey(nowUtc, timeZone) === dayKey) {
    return nowUtc;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcNoonMs = Date.UTC(year, month - 1, day, 12, 0, 0);

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(new Date(utcNoonMs));
  const partVal = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const rawHour = partVal("hour");
  const localAsUtcMs = Date.UTC(
    partVal("year"),
    partVal("month") - 1,
    partVal("day"),
    rawHour === 24 ? 0 : rawHour,
    partVal("minute"),
    partVal("second"),
  );
  const offsetMs = localAsUtcMs - utcNoonMs;
  const candidateIso = new Date(utcNoonMs - offsetMs).toISOString();
  if (getLocalDayKey(candidateIso, timeZone) === dayKey) {
    return candidateIso;
  }

  for (const shiftHours of [-6, 6, -12, 12]) {
    const fallbackIso = new Date(utcNoonMs + shiftHours * 3_600_000).toISOString();
    if (getLocalDayKey(fallbackIso, timeZone) === dayKey) {
      return fallbackIso;
    }
  }
  return candidateIso;
}
