/**
 * Time-zone arithmetic with Intl only (no dependency): which local day an
 * instant falls on, and which instant a local wall-clock time is, across DST.
 * Calendar views and meeting analytics count days in the viewer's time zone.
 */

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    formatters.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall-clock parts of an instant in a time zone. weekday: 0 = Sunday. */
export function zonedParts(date: Date, tz: string): ZonedParts {
  const parts = Object.fromEntries(formatter(tz).formatToParts(date).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS[parts.weekday ?? "Sun"] ?? 0,
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** "2026-11-29": the local date of an instant. */
export function zonedDay(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Offset of the time zone from UTC at an instant, in milliseconds (positive east of UTC). */
export function tzOffsetMs(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The instant a local wall-clock time happens in a time zone. A time skipped by a DST jump
 * moves forward; an ambiguous time takes the first occurrence.
 */
export function zonedTimeToUtc(local: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number }, tz: string): Date {
  const guess = Date.UTC(local.year, local.month - 1, local.day, local.hour ?? 0, local.minute ?? 0, local.second ?? 0);
  let t = guess - tzOffsetMs(new Date(guess), tz);
  // Two passes settle the offset across a DST change.
  t = guess - tzOffsetMs(new Date(t), tz);
  return new Date(t);
}

export function parseDay(day: string): { year: number; month: number; day: number } {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return { year: y, month: m, day: d };
}

/** The instant a local day starts in a time zone. */
export function startOfZonedDay(day: string, tz: string): Date {
  return zonedTimeToUtc({ ...parseDay(day), hour: 0, minute: 0, second: 0 }, tz);
}

/** Calendar arithmetic on "YYYY-MM-DD" strings, time-zone free. */
export function addDays(day: string, n: number): string {
  const { year, month, day: d } = parseDay(day);
  return new Date(Date.UTC(year, month - 1, d + n)).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD" date. */
export function weekdayOf(day: string): number {
  const { year, month, day: d } = parseDay(day);
  return new Date(Date.UTC(year, month - 1, d)).getUTCDay();
}

/** Monday of the week a date falls in. */
export function startOfWeek(day: string): string {
  return addDays(day, -((weekdayOf(day) + 6) % 7));
}

export function startOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addMonths(day: string, n: number): string {
  const { year, month, day: d } = parseDay(day);
  const total = year * 12 + (month - 1) + n;
  const y = Math.floor(total / 12);
  const mo = (total % 12) + 1;
  return `${pad(y, 4)}-${pad(mo)}-${pad(Math.min(d, daysInMonth(y, mo)))}`;
}

/** Whole days from a to b ("YYYY-MM-DD"). */
export function diffDays(a: string, b: string): number {
  const pa = parseDay(a);
  const pb = parseDay(b);
  return Math.round((Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day)) / 86_400_000);
}

/** Windows time-zone names some Outlook and Exchange feeds use, mapped to IANA names. */
export const WINDOWS_TIME_ZONES: Record<string, string> = {
  "UTC": "UTC",
  "Coordinated Universal Time": "UTC",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Turkey Standard Time": "Europe/Istanbul",
  "Israel Standard Time": "Asia/Jerusalem",
  "Arabian Standard Time": "Asia/Dubai",
  "Pakistan Standard Time": "Asia/Karachi",
  "India Standard Time": "Asia/Kolkata",
  "Bangladesh Standard Time": "Asia/Dhaka",
  "SE Asia Standard Time": "Asia/Bangkok",
  "Singapore Standard Time": "Asia/Singapore",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "New Zealand Standard Time": "Pacific/Auckland",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Atlantic Standard Time": "America/Halifax",
  "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Argentina/Buenos_Aires",
  "South Africa Standard Time": "Africa/Johannesburg",
  "Egypt Standard Time": "Africa/Cairo",
};

/** An IANA zone for a name that may be IANA or Windows, or undefined. */
export function normalizeTimeZone(name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  const trimmed = name.trim().replace(/^"|"$/g, "");
  if (isValidTimeZone(trimmed)) return trimmed;
  const mapped = WINDOWS_TIME_ZONES[trimmed];
  return mapped && isValidTimeZone(mapped) ? mapped : undefined;
}
