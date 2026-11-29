/**
 * iCalendar (RFC 5545) reading for CalDAV servers and ICS feeds, with no
 * dependency: unfolding, properties and parameters, time zones (IANA names,
 * and the Windows names Exchange uses), all-day dates, and recurrence
 * expansion (RRULE with FREQ DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, COUNT,
 * UNTIL, BYDAY, BYMONTHDAY, BYMONTH; EXDATE; RECURRENCE-ID overrides) inside
 * the synced window. Everything read here is provider text.
 */
import type { DiscoveredEvent } from "./connectors";
import { addDays, daysInMonth, normalizeTimeZone, parseDay, weekdayOf, zonedTimeToUtc } from "./tz";

type Prop = { name: string; params: Record<string, string>; value: string };
type Component = { type: string; props: Prop[]; children: Component[] };

/** Join folded lines (CRLF followed by a space or tab). */
function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter((l) => l.length > 0);
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=VALUE;PARAM="quoted:value":VALUE. The first colon outside quotes ends the parameters.
  let inQuotes = false;
  let split = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      split = i;
      break;
    }
  }
  if (split < 0) return null;
  const head = line.slice(0, split);
  const value = line.slice(split + 1);
  const parts: string[] = [];
  let cur = "";
  inQuotes = false;
  for (const ch of head) {
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === ";" && !inQuotes) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const [name, ...rest] = parts;
  const params: Record<string, string> = {};
  for (const p of rest) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: (name ?? "").toUpperCase(), params, value };
}

export function parseIcs(text: string): Component {
  const root: Component = { type: "ROOT", props: [], children: [] };
  const stack: Component[] = [root];
  for (const line of unfold(text)) {
    const prop = parseLine(line);
    if (!prop) continue;
    if (prop.name === "BEGIN") {
      const c: Component = { type: prop.value.toUpperCase(), props: [], children: [] };
      stack[stack.length - 1]!.children.push(c);
      stack.push(c);
    } else if (prop.name === "END") {
      if (stack.length > 1) stack.pop();
    } else {
      stack[stack.length - 1]!.props.push(prop);
    }
  }
  return root;
}

function unescapeText(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

const first = (c: Component, name: string) => c.props.find((p) => p.name === name);
const all = (c: Component, name: string) => c.props.filter((p) => p.name === name);

/* Dates ------------------------------------------------------------------------ */

type IcsTime =
  | { kind: "date"; day: string } // all-day
  | { kind: "utc"; date: Date }
  | { kind: "local"; tz: string; local: { year: number; month: number; day: number; hour: number; minute: number; second: number } };

function parseTime(prop: Prop | undefined, defaultTz: string): IcsTime | null {
  if (!prop) return null;
  const v = prop.value.trim();
  if (prop.params.VALUE === "DATE" || /^\d{8}$/.test(v)) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? { kind: "date", day: `${m[1]}-${m[2]}-${m[3]}` } : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!m) return null;
  const local = { year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]!, second: +(m[6] ?? 0) };
  if (m[7]) return { kind: "utc", date: new Date(Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second)) };
  return { kind: "local", tz: normalizeTimeZone(prop.params.TZID) ?? defaultTz, local };
}

function toInstant(t: IcsTime): Date {
  if (t.kind === "utc") return t.date;
  if (t.kind === "date") return new Date(`${t.day}T00:00:00.000Z`);
  return zonedTimeToUtc(t.local, t.tz);
}

/** "PT1H30M", "P1D", "-PT15M" → milliseconds. */
function parseDuration(v: string | undefined): number | null {
  if (!v) return null;
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86_400 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

/* Recurrence ------------------------------------------------------------------------ */

type Rule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: Date;
  byDay?: { weekday: number; n?: number }[];
  byMonthDay?: number[];
  byMonth?: number[];
};

const DAY_CODES: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseRule(value: string, defaultTz: string): Rule | null {
  const parts = Object.fromEntries(value.split(";").map((p) => p.split("=") as [string, string]).map(([k, v]) => [k.toUpperCase(), v]));
  const freq = parts.FREQ as Rule["freq"];
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  const rule: Rule = { freq, interval: Math.max(1, Number(parts.INTERVAL ?? 1) || 1) };
  if (parts.COUNT) rule.count = Math.max(1, Math.min(5000, Number(parts.COUNT) || 1));
  if (parts.UNTIL) {
    const t = parseTime({ name: "UNTIL", params: {}, value: parts.UNTIL }, defaultTz);
    if (t) rule.until = t.kind === "date" ? new Date(`${t.day}T23:59:59.999Z`) : toInstant(t);
  }
  if (parts.BYDAY) {
    rule.byDay = parts.BYDAY.split(",").flatMap((d) => {
      const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim().toUpperCase());
      return m ? [{ weekday: DAY_CODES[m[2]!]!, ...(m[1] ? { n: Number(m[1]) } : {}) }] : [];
    });
  }
  if (parts.BYMONTHDAY) rule.byMonthDay = parts.BYMONTHDAY.split(",").map(Number).filter((n) => n !== 0 && Math.abs(n) <= 31);
  if (parts.BYMONTH) rule.byMonth = parts.BYMONTH.split(",").map(Number).filter((n) => n >= 1 && n <= 12);
  return rule;
}

/** Days of one month matching BYDAY like "2TU" or "-1FR" or plain "MO". */
function monthDaysByWeekday(year: number, month: number, byDay: { weekday: number; n?: number }[]): number[] {
  const dim = daysInMonth(year, month);
  const out = new Set<number>();
  for (const { weekday, n } of byDay) {
    const matches: number[] = [];
    for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === weekday) matches.push(d);
    if (n === undefined) matches.forEach((d) => out.add(d));
    else {
      const pick = n > 0 ? matches[n - 1] : matches[matches.length + n];
      if (pick) out.add(pick);
    }
  }
  return [...out].sort((a, b) => a - b);
}

const pad = (n: number) => String(n).padStart(2, "0");
const dayStr = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/**
 * Local start dates ("YYYY-MM-DD") of a rule's occurrences, in order, from the first
 * occurrence's date, up to `maxDate` and the rule's own COUNT. The time of day is the first
 * occurrence's.
 */
function expandDates(rule: Rule, startDay: string, maxDay: string, limit: number): string[] {
  const out: string[] = [];
  const start = parseDay(startDay);
  const push = (d: string) => {
    if (d < startDay || d > maxDay) return d > maxDay;
    out.push(d);
    return out.length >= limit || (rule.count !== undefined && out.length >= rule.count);
  };
  if (rule.freq === "DAILY") {
    for (let i = 0; ; i += rule.interval) {
      const d = addDays(startDay, i);
      if (d > maxDay) break;
      if (rule.byDay && !rule.byDay.some((b) => b.weekday === weekdayOf(d))) continue;
      if (rule.byMonth && !rule.byMonth.includes(parseDay(d).month)) continue;
      if (push(d)) break;
    }
  } else if (rule.freq === "WEEKLY") {
    const days = (rule.byDay?.map((b) => b.weekday) ?? [weekdayOf(startDay)]).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    // Weeks start on Monday (WKST default).
    const weekStart = addDays(startDay, -((weekdayOf(startDay) + 6) % 7));
    outer: for (let w = 0; ; w += rule.interval) {
      const ws = addDays(weekStart, w * 7);
      if (ws > maxDay) break;
      for (const wd of days) {
        const d = addDays(ws, (wd + 6) % 7);
        if (d < startDay) continue;
        if (push(d)) break outer;
        if (d > maxDay) break outer;
      }
    }
  } else if (rule.freq === "MONTHLY") {
    outer: for (let i = 0; ; i += rule.interval) {
      const total = start.year * 12 + (start.month - 1) + i;
      const y = Math.floor(total / 12);
      const mo = (total % 12) + 1;
      if (dayStr(y, mo, 1) > maxDay) break;
      const dim = daysInMonth(y, mo);
      let days: number[];
      if (rule.byDay) days = monthDaysByWeekday(y, mo, rule.byDay);
      else if (rule.byMonthDay) days = rule.byMonthDay.map((n) => (n > 0 ? n : dim + n + 1)).filter((n) => n >= 1 && n <= dim).sort((a, b) => a - b);
      else days = start.day <= dim ? [start.day] : [];
      for (const dd of days) if (push(dayStr(y, mo, dd))) break outer;
    }
  } else {
    outer: for (let i = 0; ; i += rule.interval) {
      const y = start.year + i;
      if (dayStr(y, 1, 1) > maxDay) break;
      const months = rule.byMonth ?? [start.month];
      for (const mo of months) {
        const dim = daysInMonth(y, mo);
        const days = rule.byDay ? monthDaysByWeekday(y, mo, rule.byDay) : rule.byMonthDay ? rule.byMonthDay.map((n) => (n > 0 ? n : dim + n + 1)).filter((n) => n >= 1 && n <= dim) : start.day <= dim ? [start.day] : [];
        for (const dd of days) if (push(dayStr(y, mo, dd))) break outer;
      }
    }
  }
  return out;
}

/* Events ------------------------------------------------------------------------ */

function mailto(v: string): string | undefined {
  const m = /^mailto:(.+)$/i.exec(v.trim());
  return m ? m[1]!.trim().toLowerCase() : undefined;
}

const MEETING_LINK = /https:\/\/(?:[a-z0-9-]+\.)*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|whereby\.com|meet\.jit\.si|webex\.com|cal\.com\/video|app\.cal\.com\/video)\/[^\s"<>]*/i;

/** A video-call link in a location or description, if there is one. */
export function findMeetingUrl(...texts: (string | undefined)[]): string | undefined {
  for (const t of texts) {
    const m = t ? MEETING_LINK.exec(t) : null;
    if (m) return m[0];
  }
  return undefined;
}

const PARTSTAT: Record<string, string> = { ACCEPTED: "accepted", DECLINED: "declined", TENTATIVE: "tentative", "NEEDS-ACTION": "needsAction" };

export type IcsCalendarInfo = { name?: string; timeZone?: string; color?: string; description?: string };

/** The calendar's own name, zone and color (X-WR-CALNAME, X-WR-TIMEZONE, X-APPLE-CALENDAR-COLOR). */
export function icsCalendarInfo(root: Component): IcsCalendarInfo {
  const cal = root.children.find((c) => c.type === "VCALENDAR") ?? root;
  return {
    name: first(cal, "X-WR-CALNAME")?.value ? unescapeText(first(cal, "X-WR-CALNAME")!.value) : undefined,
    timeZone: normalizeTimeZone(first(cal, "X-WR-TIMEZONE")?.value),
    color: first(cal, "X-APPLE-CALENDAR-COLOR")?.value,
    description: first(cal, "X-WR-CALDESC")?.value ? unescapeText(first(cal, "X-WR-CALDESC")!.value) : undefined,
  };
}

/**
 * Every event occurrence inside [from, to) in one or more iCalendar documents. `selfEmail`
 * marks the connected account among attendees. At most `maxEvents` occurrences.
 */
export function eventsFromIcs(
  docs: string[],
  opts: {
    from: Date;
    to: Date;
    defaultTimeZone?: string;
    selfEmail?: string;
    maxEvents?: number;
    urlFor?: (uid: string) => string | undefined;
    /** The id events get (occurrences add "::<start>"). Default: the UID. CalDAV uses the resource path. */
    idFor?: (uid: string) => string;
  },
): DiscoveredEvent[] {
  const max = opts.maxEvents ?? 5000;
  const self = opts.selfEmail?.toLowerCase();
  const masters = new Map<string, Component>();
  const overrides = new Map<string, Component[]>();
  let defaultTz = opts.defaultTimeZone ?? "UTC";
  for (const text of docs) {
    const root = parseIcs(text);
    const info = icsCalendarInfo(root);
    if (info.timeZone && !opts.defaultTimeZone) defaultTz = info.timeZone;
    const cal = root.children.find((c) => c.type === "VCALENDAR") ?? root;
    for (const ev of cal.children.filter((c) => c.type === "VEVENT")) {
      const uid = first(ev, "UID")?.value.trim();
      if (!uid) continue;
      if (first(ev, "RECURRENCE-ID")) overrides.set(uid, [...(overrides.get(uid) ?? []), ev]);
      else masters.set(uid, ev);
    }
  }

  const out: DiscoveredEvent[] = [];
  const fromMs = opts.from.getTime();
  const toMs = opts.to.getTime();

  const build = (ev: Component, uid: string, start: IcsTime, durationMs: number, externalId: string, seriesId?: string): DiscoveredEvent | null => {
    const allDay = start.kind === "date";
    const startsAt = toInstant(start);
    const endsAt = new Date(startsAt.getTime() + Math.max(0, durationMs));
    if (endsAt.getTime() <= fromMs && startsAt.getTime() < fromMs) return null;
    if (startsAt.getTime() >= toMs) return null;
    const summary = first(ev, "SUMMARY")?.value;
    const description = first(ev, "DESCRIPTION")?.value;
    const location = first(ev, "LOCATION")?.value;
    const status = (first(ev, "STATUS")?.value ?? "CONFIRMED").toUpperCase();
    const organizer = first(ev, "ORGANIZER");
    const attendees = all(ev, "ATTENDEE")
      .slice(0, 50)
      .map((a) => {
        const email = mailto(a.value);
        return {
          email,
          name: a.params.CN ? unescapeText(a.params.CN) : undefined,
          response: PARTSTAT[(a.params.PARTSTAT ?? "").toUpperCase()],
          self: !!self && email === self,
          organizer: !!organizer && email === mailto(organizer.value),
        };
      });
    const mine = attendees.find((a) => a.self);
    const desc = description ? unescapeText(description) : undefined;
    const loc = location ? unescapeText(location) : undefined;
    const url = first(ev, "URL")?.value;
    const lastModified = parseTime(first(ev, "LAST-MODIFIED"), "UTC");
    return {
      externalId,
      icalUid: uid,
      seriesId,
      title: summary ? unescapeText(summary) : "(no title)",
      description: desc,
      location: loc,
      htmlUrl: (url && /^https?:\/\//i.test(url) ? url : undefined) ?? opts.urlFor?.(uid),
      meetingUrl: findMeetingUrl(first(ev, "X-GOOGLE-CONFERENCE")?.value, first(ev, "X-MICROSOFT-SKYPETEAMSMEETINGURL")?.value, loc, desc),
      status: status === "CANCELLED" ? "cancelled" : status === "TENTATIVE" ? "tentative" : "confirmed",
      startsAt,
      endsAt,
      allDay,
      ...(allDay ? { startDate: (start as { day: string }).day, endDate: addDays((start as { day: string }).day, Math.max(1, Math.round(durationMs / 86_400_000))) } : {}),
      timeZone: start.kind === "local" ? start.tz : undefined,
      busy: (first(ev, "TRANSP")?.value ?? "OPAQUE").toUpperCase() !== "TRANSPARENT",
      organizerEmail: organizer ? mailto(organizer.value) : undefined,
      organizerName: organizer?.params.CN ? unescapeText(organizer.params.CN) : undefined,
      attendees,
      selfResponse: mine?.response,
      updatedAt: lastModified ? toInstant(lastModified) : undefined,
    };
  };

  for (const [uid, ev] of masters) {
    if (out.length >= max) break;
    const start = parseTime(first(ev, "DTSTART"), defaultTz);
    if (!start) continue;
    const startMs = toInstant(start).getTime();
    const end = parseTime(first(ev, "DTEND"), defaultTz);
    const durationMs = end ? toInstant(end).getTime() - startMs : (parseDuration(first(ev, "DURATION")?.value) ?? (start.kind === "date" ? 86_400_000 : 0));
    const rrule = first(ev, "RRULE");
    const rule = rrule ? parseRule(rrule.value, start.kind === "local" ? start.tz : defaultTz) : null;
    const baseId = opts.idFor?.(uid) ?? uid;
    if (!rule) {
      const e = build(ev, uid, start, durationMs, baseId);
      if (e) out.push(e);
      continue;
    }
    // Overrides for single occurrences, keyed by their original start.
    const byOriginal = new Map<number, Component>();
    for (const o of overrides.get(uid) ?? []) {
      const rid = parseTime(first(o, "RECURRENCE-ID"), start.kind === "local" ? start.tz : defaultTz);
      if (rid) byOriginal.set(toInstant(rid).getTime(), o);
    }
    const exdates = new Set<number>();
    for (const ex of all(ev, "EXDATE")) {
      for (const v of ex.value.split(",")) {
        const t = parseTime({ ...ex, value: v }, start.kind === "local" ? start.tz : defaultTz);
        if (t) exdates.add(toInstant(t).getTime());
      }
    }
    const startDay = start.kind === "date" ? start.day : start.kind === "local" ? dayStr(start.local.year, start.local.month, start.local.day) : start.date.toISOString().slice(0, 10);
    const untilMs = Math.min(toMs, rule.until?.getTime() ?? Infinity);
    const maxDay = new Date(Math.min(untilMs, toMs) + 86_400_000).toISOString().slice(0, 10);
    for (const d of expandDates(rule, startDay, maxDay, 3000)) {
      const p = parseDay(d);
      const occ: IcsTime =
        start.kind === "date"
          ? { kind: "date", day: d }
          : start.kind === "local"
            ? { kind: "local", tz: start.tz, local: { ...start.local, year: p.year, month: p.month, day: p.day } }
            : { kind: "utc", date: new Date(Date.UTC(p.year, p.month - 1, p.day, start.date.getUTCHours(), start.date.getUTCMinutes(), start.date.getUTCSeconds())) };
      const occMs = toInstant(occ).getTime();
      if (rule.until && occMs > rule.until.getTime()) break;
      if (occMs >= toMs) break;
      if (exdates.has(occMs)) continue;
      const override = byOriginal.get(occMs);
      const externalId = `${baseId}::${new Date(occMs).toISOString()}`;
      if (override) {
        const os = parseTime(first(override, "DTSTART"), defaultTz) ?? occ;
        const oe = parseTime(first(override, "DTEND"), defaultTz);
        const e = build(override, uid, os, oe ? toInstant(oe).getTime() - toInstant(os).getTime() : durationMs, externalId, uid);
        if (e) out.push(e);
      } else {
        const e = build(ev, uid, occ, durationMs, externalId, uid);
        if (e) out.push(e);
      }
      if (out.length >= max) break;
    }
  }
  return out;
}

/* Writing (CalDAV PUT) ---------------------------------------------------------- */

function escapeText(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
}

function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

const icsUtc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** One VEVENT as an iCalendar document, for creating or replacing an event over CalDAV. */
export function buildIcsEvent(input: { uid: string; title: string; description?: string; location?: string; allDay: boolean; startsAt: Date; endsAt: Date }): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Command//Unified calendar//EN", "BEGIN:VEVENT", `UID:${input.uid}`, `DTSTAMP:${icsUtc(new Date())}`];
  if (input.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${input.startsAt.toISOString().slice(0, 10).replace(/-/g, "")}`);
    lines.push(`DTEND;VALUE=DATE:${input.endsAt.toISOString().slice(0, 10).replace(/-/g, "")}`);
  } else {
    lines.push(`DTSTART:${icsUtc(input.startsAt)}`, `DTEND:${icsUtc(input.endsAt)}`);
  }
  lines.push(`SUMMARY:${escapeText(input.title)}`);
  if (input.description) lines.push(`DESCRIPTION:${escapeText(input.description)}`);
  if (input.location) lines.push(`LOCATION:${escapeText(input.location)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
