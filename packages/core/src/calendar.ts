/**
 * The unified calendar: every connected calendar (Google, Outlook, CalDAV,
 * ICS feeds, Cal.com bookings) in one timeline, plus meeting analytics.
 *
 *  - Visibility follows the connection: a calendar connected under an
 *    organization is visible to its members (calendar:read), one under a
 *    personal space only to its owner, a shared one to the people who manage
 *    it. AI clients can't read calendars.
 *  - Events keep their provider ids. Copies of the same meeting in several
 *    calendars (same iCalendar UID and start, or the same title and times)
 *    are shown once, listing every source.
 *  - Writing (create, change, cancel) goes to the provider first, through the
 *    connector, and only then into Command's mirror. People only.
 *  - Titles, descriptions, locations and attendee names are provider text.
 */
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Database, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { openConnectorContext } from "./connection-context";
import { getConnector } from "./connector-registry";
import { cleanMetadata, cleanText, cleanUrl, type CalendarEventInput, type DiscoveredCalendar, type DiscoveredEvent } from "./connectors";
import { CommandError, forbidden, notFound } from "./errors";
import { addDays, isValidTimeZone, startOfMonth, startOfWeek, startOfZonedDay, weekdayOf, zonedDay, zonedParts } from "./tz";

const DAY = 86_400_000;
export const CALENDAR_CATEGORIES = ["personal", "professional", "business"] as const;
export type CalendarCategory = (typeof CALENDAR_CATEGORIES)[number];

/* Applying a sync ------------------------------------------------------------------ */

const MAX_EVENTS_PER_CALENDAR = 5000;

function cleanEvent(e: DiscoveredEvent) {
  const attendees = (e.attendees ?? []).slice(0, 50).map((a) => ({
    ...(a.email ? { email: cleanText(a.email, 254)?.toLowerCase() } : {}),
    ...(a.name ? { name: cleanText(a.name, 120) } : {}),
    ...(a.response ? { response: cleanText(a.response, 20) } : {}),
    ...(a.self ? { self: true } : {}),
    ...(a.organizer ? { organizer: true } : {}),
  }));
  const ends = e.endsAt.getTime() >= e.startsAt.getTime() ? e.endsAt : e.startsAt;
  return {
    icalUid: cleanText(e.icalUid, 300)?.toLowerCase() ?? null,
    seriesId: cleanText(e.seriesId, 300) ?? null,
    source: e.source === "booking" ? "booking" : "event",
    title: cleanText(e.title, 300) ?? "(no title)",
    description: cleanText(e.description, 4000) ?? null,
    location: cleanText(e.location, 300) ?? null,
    htmlUrl: cleanUrl(e.htmlUrl) ?? null,
    meetingUrl: cleanUrl(e.meetingUrl) ?? null,
    status: ["confirmed", "tentative", "cancelled"].includes(e.status) ? e.status : "confirmed",
    startsAt: e.startsAt,
    endsAt: ends,
    allDay: !!e.allDay,
    startDate: e.allDay && e.startDate && /^\d{4}-\d{2}-\d{2}$/.test(e.startDate) ? e.startDate : null,
    endDate: e.allDay && e.endDate && /^\d{4}-\d{2}-\d{2}$/.test(e.endDate) ? e.endDate : null,
    timeZone: isValidTimeZone(e.timeZone) ? e.timeZone! : null,
    busy: e.busy ?? true,
    organizerEmail: cleanText(e.organizerEmail, 254)?.toLowerCase() ?? null,
    organizerName: cleanText(e.organizerName, 120) ?? null,
    attendees,
    attendeeCount: (e.attendees ?? []).length,
    selfResponse: cleanText(e.selfResponse, 20) ?? null,
    metadata: (cleanMetadata(e.metadata ?? {}) as Record<string, unknown>) ?? {},
    providerUpdatedAt: e.updatedAt && !Number.isNaN(e.updatedAt.getTime()) ? e.updatedAt : null,
  };
}

const ev = schema.calendarEvent;
const EXCLUDED_UPDATE = {
  icalUid: sql`excluded.ical_uid`,
  seriesId: sql`excluded.series_id`,
  source: sql`excluded.source`,
  title: sql`excluded.title`,
  description: sql`excluded.description`,
  location: sql`excluded.location`,
  htmlUrl: sql`excluded.html_url`,
  meetingUrl: sql`excluded.meeting_url`,
  status: sql`excluded.status`,
  startsAt: sql`excluded.starts_at`,
  endsAt: sql`excluded.ends_at`,
  allDay: sql`excluded.all_day`,
  startDate: sql`excluded.start_date`,
  endDate: sql`excluded.end_date`,
  timeZone: sql`excluded.time_zone`,
  busy: sql`excluded.busy`,
  organizerEmail: sql`excluded.organizer_email`,
  organizerName: sql`excluded.organizer_name`,
  attendees: sql`excluded.attendees`,
  attendeeCount: sql`excluded.attendee_count`,
  selfResponse: sql`excluded.self_response`,
  metadata: sql`excluded.metadata`,
  providerUpdatedAt: sql`excluded.provider_updated_at`,
  organizationId: sql`excluded.organization_id`,
  removedAt: sql`null`,
  lastSyncedAt: sql`excluded.last_synced_at`,
  updatedAt: sql`excluded.updated_at`,
};

async function upsertEvents(tx: Tx, calendarId: string, connection: { id: string; ownerOrganizationId: string | null }, events: DiscoveredEvent[], now: Date) {
  const rows = events.map((e) => ({
    id: newId("calendarEvent"),
    calendarId,
    connectionId: connection.id,
    organizationId: connection.ownerOrganizationId,
    externalId: cleanText(e.externalId, 400)!,
    ...cleanEvent(e),
    lastSyncedAt: now,
    updatedAt: now,
  })).filter((r) => r.externalId);
  for (let i = 0; i < rows.length; i += 200) {
    // People's tags (business, product, category) are never overwritten by a sync.
    await tx.insert(ev).values(rows.slice(i, i + 200)).onConflictDoUpdate({ target: [ev.calendarId, ev.externalId], set: EXCLUDED_UPDATE });
  }
  return rows.map((r) => r.externalId);
}

/**
 * Make Command's mirror match what a calendar connector found. Calendars not listed become
 * missing; events of a listed calendar inside the window that aren't listed are marked
 * removed (kept as cancelled, for history and analytics), never deleted.
 */
export async function applyCalendars(
  tx: Tx,
  connection: { id: string; ownerOrganizationId: string | null },
  set: { window: { from: Date; to: Date }; calendars: DiscoveredCalendar[] },
): Promise<{ calendars: number; events: number; removed: number }> {
  const now = new Date();
  const seenCalendars: string[] = [];
  let events = 0;
  let removed = 0;
  for (const c of set.calendars.slice(0, 200)) {
    const externalId = cleanText(c.externalId, 400);
    if (!externalId) continue;
    seenCalendars.push(externalId);
    const values = {
      organizationId: connection.ownerOrganizationId,
      kind: c.kind ?? "calendar",
      name: cleanText(c.name, 200) ?? externalId,
      description: cleanText(c.description, 1000) ?? null,
      color: c.color && /^#[0-9a-fA-F]{3,8}$/.test(c.color) ? c.color : null,
      timeZone: isValidTimeZone(c.timeZone) ? c.timeZone! : null,
      isPrimary: !!c.primary,
      accessRole: c.accessRole ?? "reader",
      status: "active",
      metadata: (cleanMetadata(c.metadata ?? {}) as Record<string, unknown>) ?? {},
      lastSyncedAt: now,
    };
    const [row] = await tx
      .insert(schema.calendar)
      .values({ id: newId("calendar"), connectionId: connection.id, externalId, included: !c.hiddenByDefault, ...values })
      .onConflictDoUpdate({ target: [schema.calendar.connectionId, schema.calendar.externalId], set: values })
      .returning({ id: schema.calendar.id });
    const calendarId = row!.id;
    const kept = await upsertEvents(tx, calendarId, connection, c.events.slice(0, MAX_EVENTS_PER_CALENDAR), now);
    events += kept.length;
    const gone = await tx
      .update(ev)
      .set({ removedAt: now, status: "cancelled", updatedAt: now })
      .where(
        and(
          eq(ev.calendarId, calendarId),
          isNull(ev.removedAt),
          gte(ev.startsAt, set.window.from),
          lt(ev.startsAt, set.window.to),
          kept.length ? notInArray(ev.externalId, kept) : undefined,
        ),
      )
      .returning({ id: ev.id });
    removed += gone.length;
  }
  await tx
    .update(schema.calendar)
    .set({ status: "missing" })
    .where(and(eq(schema.calendar.connectionId, connection.id), seenCalendars.length ? notInArray(schema.calendar.externalId, seenCalendars) : undefined));
  // A connection moved to another owner takes its calendars and events along.
  await tx
    .update(schema.calendar)
    .set({ organizationId: connection.ownerOrganizationId })
    .where(and(eq(schema.calendar.connectionId, connection.id), sql`${schema.calendar.organizationId} is distinct from ${connection.ownerOrganizationId}`));
  await tx
    .update(ev)
    .set({ organizationId: connection.ownerOrganizationId })
    .where(and(eq(ev.connectionId, connection.id), sql`${ev.organizationId} is distinct from ${connection.ownerOrganizationId}`));
  return { calendars: seenCalendars.length, events, removed };
}

/** Delete mirrored events that were removed more than `days` ago (default 90). */
export async function pruneCalendarEvents(db: Tx, days = 90) {
  await db.delete(ev).where(lt(ev.removedAt, new Date(Date.now() - days * DAY)));
}

/* Visibility ------------------------------------------------------------------------- */

export function visibleCalendarCondition(ctx: AuthContext): SQL {
  const c = schema.calendar;
  const orgs = ctx.orgIdsWith("calendar:read");
  const managed = ctx.principal.via === "mcp" ? [] : ctx.connectionIdsForUnassigned();
  const conditions: SQL[] = [];
  if (orgs.length) conditions.push(inArray(c.organizationId, orgs));
  if (managed.length) conditions.push(and(isNull(c.organizationId), inArray(c.connectionId, managed))!);
  return conditions.length ? or(...conditions)! : eq(c.id, "__none__");
}

function canWrite(ctx: AuthContext, cal: { organizationId: string | null; connectionId: string }) {
  if (ctx.principal.via === "mcp") return false;
  return cal.organizationId ? ctx.can("calendar:write", cal.organizationId) : ctx.canManageConnection(cal.connectionId);
}

/* Calendars ---------------------------------------------------------------------------- */

export type CalendarView = {
  id: string;
  connectionId: string;
  connectionName: string;
  provider: string;
  organizationId: string | null;
  name: string;
  kind: string;
  color: string;
  timeZone: string | null;
  isPrimary: boolean;
  accessRole: string;
  included: boolean;
  category: CalendarCategory | null;
  contextOrganizationId: string | null;
  contextProductId: string | null;
  lastSyncedAt: Date | null;
  connectionError: string | null;
  connectionEnabled: boolean;
  /** People can change its settings and tags. */
  canEdit: boolean;
  /** Events can be created here from Command. */
  canCreate: boolean;
};

const PALETTE = ["#ff9a3d", "#7ab4ff", "#4ade80", "#b79cff", "#5ed2c8", "#f5c84b", "#ff6b61", "#f472b6"];

function colorFor(id: string, color: string | null, override: string | null) {
  if (override) return override;
  if (color) return color;
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

export async function listCalendars(db: Tx, ctx: AuthContext, opts: { includeMissing?: boolean } = {}): Promise<CalendarView[]> {
  const c = schema.calendar;
  const rows = await db
    .select({
      cal: c,
      connectionName: schema.connection.name,
      provider: schema.connection.provider,
      connectionError: schema.connection.lastError,
      connectionEnabled: schema.connection.enabled,
    })
    .from(c)
    .innerJoin(schema.connection, eq(schema.connection.id, c.connectionId))
    .where(and(visibleCalendarCondition(ctx), opts.includeMissing ? undefined : eq(c.status, "active")))
    .orderBy(asc(schema.connection.name), sql`${c.isPrimary} desc`, asc(c.name));
  return rows.map(({ cal, connectionName, provider, connectionError, connectionEnabled }) => {
    const writable = canWrite(ctx, cal);
    const def = getConnector(provider);
    return {
      id: cal.id,
      connectionId: cal.connectionId,
      connectionName,
      provider,
      organizationId: cal.organizationId,
      name: cal.name,
      kind: cal.kind,
      color: colorFor(cal.id, cal.color, cal.colorOverride),
      timeZone: cal.timeZone,
      isPrimary: cal.isPrimary,
      accessRole: cal.accessRole,
      included: cal.included,
      category: (CALENDAR_CATEGORIES as readonly string[]).includes(cal.category ?? "") ? (cal.category as CalendarCategory) : null,
      contextOrganizationId: cal.contextOrganizationId,
      contextProductId: cal.contextProductId,
      lastSyncedAt: cal.lastSyncedAt,
      connectionError,
      connectionEnabled,
      canEdit: writable,
      canCreate: writable && (cal.accessRole === "owner" || cal.accessRole === "writer") && !!def?.calendarActions?.create && cal.kind === "calendar",
    };
  });
}

/* The unified timeline ------------------------------------------------------------------ */

export type EventSource = { eventId: string; calendarId: string; calendarName: string; provider: string; connectionName: string; htmlUrl: string | null; source: string };

export type UnifiedEvent = {
  key: string;
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  htmlUrl: string | null;
  meetingUrl: string | null;
  status: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  startDate: string | null;
  endDate: string | null;
  timeZone: string | null;
  busy: boolean;
  organizerEmail: string | null;
  organizerName: string | null;
  attendeeCount: number;
  attendees: { email?: string; name?: string; response?: string; self?: boolean; organizer?: boolean }[];
  selfResponse: string | null;
  source: string;
  isMeeting: boolean;
  calendarId: string;
  calendarName: string;
  color: string;
  provider: string;
  connectionId: string;
  organizationId: string | null;
  /** Which business, product and category it's about: the event's own tags, else its calendar's. */
  context: { organizationId: string | null; productId: string | null; category: CalendarCategory | null };
  /** Every copy of this meeting across connected calendars. */
  sources: EventSource[];
  conflict: boolean;
  canEdit: boolean;
  removed: boolean;
};

export type EventFilters = {
  from: Date;
  to: Date;
  calendarIds?: string[];
  providers?: string[];
  /** Events about this business: on its calendars or tagged with it. */
  organizationId?: string;
  productId?: string;
  category?: CalendarCategory | "unclassified";
  includeCancelled?: boolean;
  /** Include calendars switched off in settings. */
  includeHidden?: boolean;
  limit?: number;
};

const BOOKING_FIRST: Record<string, number> = { booking: 0, event: 1 };

/** The key that groups copies of one meeting: its iCalendar UID and start, else its title and times. */
export function dedupeKey(e: { icalUid: string | null; title: string; startsAt: Date; endsAt: Date; allDay: boolean; startDate: string | null }): string {
  const start = e.allDay && e.startDate ? e.startDate : e.startsAt.toISOString();
  if (e.icalUid) return `uid:${e.icalUid.replace(/@google\.com$/, "")}|${start}`;
  return `t:${e.title.trim().toLowerCase().replace(/\s+/g, " ")}|${start}|${e.allDay ? "" : e.endsAt.toISOString()}`;
}

function meetingLike(e: { allDay: boolean; status: string; busy: boolean; selfResponse: string | null; attendees: { self?: boolean }[]; meetingUrl: string | null; source: string; startsAt: Date; endsAt: Date }) {
  const minutes = (e.endsAt.getTime() - e.startsAt.getTime()) / 60_000;
  if (e.allDay || e.status === "cancelled" || !e.busy || e.selfResponse === "declined" || minutes < 5 || minutes > 12 * 60) return false;
  return e.source === "booking" || !!e.meetingUrl || e.attendees.some((a) => !a.self);
}

/**
 * Events in [from, to) across the viewer's calendars, one entry per meeting (copies merged),
 * sorted by start. Overlapping meetings are flagged as conflicts.
 */
export async function getUnifiedEvents(db: Tx, ctx: AuthContext, filters: EventFilters): Promise<{ events: UnifiedEvent[]; calendars: CalendarView[]; truncated: boolean }> {
  const calendars = await listCalendars(db, ctx);
  const shown = calendars.filter(
    (c) =>
      (filters.includeHidden || c.included || filters.calendarIds?.includes(c.id)) &&
      (!filters.calendarIds?.length || filters.calendarIds.includes(c.id)) &&
      (!filters.providers?.length || filters.providers.includes(c.provider)),
  );
  if (!shown.length) return { events: [], calendars, truncated: false };
  const byCalendar = new Map(shown.map((c) => [c.id, c]));
  const limit = Math.min(10_000, filters.limit ?? 4000);
  const rows = await db
    .select()
    .from(ev)
    .where(
      and(
        inArray(ev.calendarId, shown.map((c) => c.id)),
        lt(ev.startsAt, filters.to),
        gt(ev.endsAt, filters.from),
        filters.includeCancelled ? undefined : and(isNull(ev.removedAt), ne(ev.status, "cancelled")),
      ),
    )
    .orderBy(asc(ev.startsAt))
    .limit(limit + 1);
  const truncated = rows.length > limit;

  const groups = new Map<string, (typeof rows)[number][]>();
  for (const r of rows.slice(0, limit)) {
    const k = dedupeKey(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  // A Cal.com booking and the copy Cal.com wrote into a connected calendar don't always share
  // an iCalendar UID. Merge a booking's group with a group of the same title and times.
  const byShape = new Map<string, string>();
  const shape = (r: (typeof rows)[number]) => dedupeKey({ ...r, icalUid: null });
  for (const [k, copies] of groups) if (copies.some((c) => c.source === "booking")) byShape.set(shape(copies[0]!), k);
  for (const [k, copies] of [...groups]) {
    if (copies.some((c) => c.source === "booking")) continue;
    const target = byShape.get(shape(copies[0]!));
    if (target && target !== k && groups.has(target)) {
      groups.set(target, [...groups.get(target)!, ...copies]);
      groups.delete(k);
    }
  }

  const events: UnifiedEvent[] = [];
  for (const [key, copies] of groups) {
    // The booking carries the most context; then the copy in a calendar the account owns.
    copies.sort((a, b) => (BOOKING_FIRST[a.source] ?? 1) - (BOOKING_FIRST[b.source] ?? 1) || Number(byCalendar.get(b.calendarId)?.accessRole === "owner") - Number(byCalendar.get(a.calendarId)?.accessRole === "owner"));
    const p = copies[0]!;
    const cal = byCalendar.get(p.calendarId)!;
    const tagged = copies.find((c) => c.contextOrganizationId || c.contextProductId || c.category);
    const calTag = copies.map((c) => byCalendar.get(c.calendarId)!).find((c) => c.contextOrganizationId || c.contextProductId || c.category);
    const context = {
      organizationId: tagged?.contextOrganizationId ?? calTag?.contextOrganizationId ?? null,
      productId: tagged?.contextProductId ?? calTag?.contextProductId ?? null,
      category: (tagged?.category ?? calTag?.category ?? null) as CalendarCategory | null,
    };
    events.push({
      key,
      id: p.id,
      title: p.title,
      description: p.description,
      location: p.location,
      htmlUrl: p.htmlUrl,
      meetingUrl: copies.find((c) => c.meetingUrl)?.meetingUrl ?? null,
      status: p.removedAt ? "cancelled" : p.status,
      startsAt: p.startsAt.toISOString(),
      endsAt: p.endsAt.toISOString(),
      allDay: p.allDay,
      startDate: p.startDate,
      endDate: p.endDate,
      timeZone: p.timeZone,
      busy: copies.some((c) => c.busy),
      organizerEmail: p.organizerEmail,
      organizerName: p.organizerName,
      attendeeCount: Math.max(...copies.map((c) => c.attendeeCount)),
      attendees: p.attendees.slice(0, 20),
      selfResponse: p.selfResponse,
      source: p.source,
      isMeeting: copies.some((c) => meetingLike(c)),
      calendarId: p.calendarId,
      calendarName: cal.name,
      color: cal.color,
      provider: cal.provider,
      connectionId: p.connectionId,
      organizationId: p.organizationId,
      context,
      sources: copies.map((c) => {
        const cc = byCalendar.get(c.calendarId)!;
        return { eventId: c.id, calendarId: c.calendarId, calendarName: cc.name, provider: cc.provider, connectionName: cc.connectionName, htmlUrl: c.htmlUrl, source: c.source };
      }),
      conflict: false,
      canEdit: cal.canCreate && p.source === "event" && !p.removedAt,
      removed: !!p.removedAt,
    });
  }

  let filtered = events;
  if (filters.organizationId) filtered = filtered.filter((e) => e.context.organizationId === filters.organizationId || (!e.context.organizationId && e.organizationId === filters.organizationId));
  if (filters.productId) filtered = filtered.filter((e) => e.context.productId === filters.productId);
  if (filters.category) filtered = filtered.filter((e) => (filters.category === "unclassified" ? !e.context.category : e.context.category === filters.category));
  filtered.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.endsAt.localeCompare(b.endsAt));
  markConflicts(filtered);
  return { events: filtered, calendars, truncated };
}

/** Flag timed, busy, accepted meetings that overlap another one. */
export function markConflicts(events: UnifiedEvent[]): { a: UnifiedEvent; b: UnifiedEvent }[] {
  const timed = events.filter((e) => !e.allDay && e.busy && e.status !== "cancelled" && e.selfResponse !== "declined");
  const pairs: { a: UnifiedEvent; b: UnifiedEvent }[] = [];
  let active: UnifiedEvent[] = [];
  for (const e of timed) {
    active = active.filter((x) => x.endsAt > e.startsAt);
    for (const other of active) {
      other.conflict = true;
      e.conflict = true;
      if (pairs.length < 50) pairs.push({ a: other, b: e });
    }
    active.push(e);
  }
  return pairs;
}

/* Meeting analytics ------------------------------------------------------------------- */

export type MeetingAnalytics = {
  timeZone: string;
  generatedAt: string;
  workingHours: { start: number; end: number };
  today: { day: string; meetings: number; hours: number; upcoming: number; completed: number; conflicts: number; busyHours: number; freeHours: number; next: UnifiedEvent | null; agenda: UnifiedEvent[] };
  week: { start: string; meetings: number; hours: number; avgMinutes: number | null; cancelled: number; conflicts: number; busyHours: number; freeHours: number; days: { day: string; meetings: number; hours: number }[] };
  month: { start: string; meetings: number; hours: number; avgMinutes: number | null; cancelled: number; completed: number; upcoming: number };
  byProvider: { provider: string; meetings: number; hours: number; pct: number }[];
  byCalendar: { calendarId: string; name: string; color: string; provider: string; meetings: number; hours: number }[];
  byBusiness: { organizationId: string | null; meetings: number; hours: number }[];
  byCategory: { category: CalendarCategory | "unclassified"; meetings: number; hours: number }[];
  weekdays: { weekday: number; meetings: number; hours: number }[];
  weekly: { weekStart: string; meetings: number; hours: number }[];
  monthly: { month: string; meetings: number; hours: number }[];
  conflicts: { a: UnifiedEvent; b: UnifiedEvent }[];
  calendars: number;
  failingSources: number;
};

const hoursOf = (e: { startsAt: string; endsAt: string }) => (new Date(e.endsAt).getTime() - new Date(e.startsAt).getTime()) / 3_600_000;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Busy hours inside working hours on one local day: the union of meeting intervals, clipped. */
function busyWithin(events: UnifiedEvent[], windowStart: number, windowEnd: number): number {
  const intervals = events
    .filter((e) => !e.allDay && e.busy && e.status !== "cancelled" && e.selfResponse !== "declined")
    .map((e) => [Math.max(windowStart, new Date(e.startsAt).getTime()), Math.min(windowEnd, new Date(e.endsAt).getTime())] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of intervals) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0];
  return total / 3_600_000;
}

/**
 * How time is spent: meetings today, this week and this month, hours, free and busy time in
 * working hours, conflicts, and splits by provider, calendar, business and category. All in
 * the viewer's time zone. Counts come only from connected calendars.
 */
export async function getMeetingAnalytics(
  db: Tx,
  ctx: AuthContext,
  opts: { timeZone: string; now?: Date; workdayStart?: number; workdayEnd?: number; organizationId?: string; productId?: string; calendarIds?: string[]; providers?: string[] },
): Promise<MeetingAnalytics> {
  const tz = isValidTimeZone(opts.timeZone) ? opts.timeZone : "UTC";
  const now = opts.now ?? new Date();
  const ws = Math.max(0, Math.min(23, opts.workdayStart ?? 9));
  const we = Math.max(ws + 1, Math.min(24, opts.workdayEnd ?? 18));
  const today = zonedDay(now, tz);
  const weekStart = startOfWeek(today);
  const monthStart = startOfMonth(today);
  const twelveWeeksAgo = addDays(weekStart, -7 * 11);
  const sixMonthsAgo = (() => {
    const [y, m] = monthStart.split("-").map(Number) as [number, number];
    const t = y * 12 + (m - 1) - 5;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
  })();
  const rangeStartDay = [twelveWeeksAgo, sixMonthsAgo].sort()[0]!;
  const nextMonth = (() => {
    const [y, m] = monthStart.split("-").map(Number) as [number, number];
    return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  })();
  const rangeEndDay = [addDays(weekStart, 7), nextMonth, addDays(today, 15)].sort().reverse()[0]!;
  const from = startOfZonedDay(rangeStartDay, tz);
  const to = startOfZonedDay(rangeEndDay, tz);
  const [{ events: all, calendars }, cancelledRes] = await Promise.all([
    getUnifiedEvents(db, ctx, { from, to, organizationId: opts.organizationId, productId: opts.productId, calendarIds: opts.calendarIds, providers: opts.providers, limit: 10_000 }),
    getUnifiedEvents(db, ctx, { from: startOfZonedDay(monthStart, tz), to: startOfZonedDay(nextMonth, tz), organizationId: opts.organizationId, productId: opts.productId, calendarIds: opts.calendarIds, providers: opts.providers, includeCancelled: true, limit: 10_000 }),
  ]);
  const meetings = all.filter((e) => e.isMeeting);
  const dayOf = (e: UnifiedEvent) => (e.allDay && e.startDate ? e.startDate : zonedDay(new Date(e.startsAt), tz));
  const inDays = (e: UnifiedEvent, a: string, b: string) => {
    const d = dayOf(e);
    return d >= a && d < b;
  };
  const nowIso = now.toISOString();

  const todays = meetings.filter((e) => dayOf(e) === today);
  const todayAgenda = all.filter((e) => dayOf(e) === today || (e.allDay && e.startDate && e.endDate && e.startDate <= today && e.endDate > today)).slice(0, 40);
  const workWindow = (day: string) => {
    const start = startOfZonedDay(day, tz).getTime();
    const p = zonedParts(new Date(start), tz);
    return [start + (ws - p.hour) * 3_600_000, start + (we - p.hour) * 3_600_000] as const;
  };
  const busyOn = (day: string) => {
    const [a, b] = workWindow(day);
    return busyWithin(all.filter((e) => dayOf(e) === day), a, b);
  };
  const isWorkday = (day: string) => {
    const w = weekdayOf(day);
    return w >= 1 && w <= 5;
  };

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const weekMeetings = meetings.filter((e) => inDays(e, weekStart, addDays(weekStart, 7)));
  const weekBusy = weekDays.filter(isWorkday).reduce((n, d) => n + busyOn(d), 0);
  const workHoursPerDay = we - ws;
  const monthMeetings = meetings.filter((e) => inDays(e, monthStart, nextMonth));
  const cancelledMonth = cancelledRes.events.filter((e) => e.status === "cancelled" && (e.source === "booking" || e.attendeeCount > 1) && inDays(e, monthStart, nextMonth));
  const cancelledWeek = cancelledMonth.filter((e) => inDays(e, weekStart, addDays(weekStart, 7)));
  const sumHours = (list: UnifiedEvent[]) => round1(list.reduce((n, e) => n + hoursOf(e), 0));
  const avgMinutes = (list: UnifiedEvent[]) => (list.length ? Math.round((list.reduce((n, e) => n + hoursOf(e), 0) * 60) / list.length) : null);

  const group = <K extends string | null>(list: UnifiedEvent[], keyOf: (e: UnifiedEvent) => K) => {
    const map = new Map<K, { meetings: number; hours: number }>();
    for (const e of list) {
      const k = keyOf(e);
      const g = map.get(k) ?? { meetings: 0, hours: 0 };
      g.meetings++;
      g.hours += hoursOf(e);
      map.set(k, g);
    }
    return [...map].map(([k, g]) => ({ key: k, meetings: g.meetings, hours: round1(g.hours) })).sort((a, b) => b.meetings - a.meetings);
  };
  const providerGroups = group(monthMeetings, (e) => e.provider);
  const conflictPairs = markConflicts(meetings.filter((e) => e.endsAt > nowIso && inDays(e, today, addDays(today, 15))).map((e) => ({ ...e, conflict: false })));

  const weekly = Array.from({ length: 12 }, (_, i) => {
    const start = addDays(twelveWeeksAgo, i * 7);
    const list = meetings.filter((e) => inDays(e, start, addDays(start, 7)));
    return { weekStart: start, meetings: list.length, hours: sumHours(list) };
  });
  const monthly = Array.from({ length: 6 }, (_, i) => {
    const [y, m] = sixMonthsAgo.split("-").map(Number) as [number, number];
    const t = y * 12 + (m - 1) + i;
    const start = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
    const t2 = t + 1;
    const end = `${Math.floor(t2 / 12)}-${String((t2 % 12) + 1).padStart(2, "0")}-01`;
    const list = meetings.filter((e) => inDays(e, start, end));
    return { month: start.slice(0, 7), meetings: list.length, hours: sumHours(list) };
  });
  const lastEightWeeks = meetings.filter((e) => inDays(e, addDays(weekStart, -7 * 7), addDays(weekStart, 7)));
  const weekdays = Array.from({ length: 7 }, (_, w) => {
    const list = lastEightWeeks.filter((e) => weekdayOf(dayOf(e)) === w);
    return { weekday: w, meetings: list.length, hours: sumHours(list) };
  });
  const todayBusy = isWorkday(today) ? busyOn(today) : 0;

  return {
    timeZone: tz,
    generatedAt: now.toISOString(),
    workingHours: { start: ws, end: we },
    today: {
      day: today,
      meetings: todays.length,
      hours: sumHours(todays),
      upcoming: todays.filter((e) => e.startsAt > nowIso).length,
      completed: todays.filter((e) => e.endsAt <= nowIso).length,
      conflicts: todays.filter((e) => e.conflict).length,
      busyHours: round1(todayBusy),
      freeHours: isWorkday(today) ? round1(Math.max(0, workHoursPerDay - todayBusy)) : 0,
      next: meetings.find((e) => e.startsAt > nowIso) ?? null,
      agenda: todayAgenda,
    },
    week: {
      start: weekStart,
      meetings: weekMeetings.length,
      hours: sumHours(weekMeetings),
      avgMinutes: avgMinutes(weekMeetings),
      cancelled: cancelledWeek.length,
      conflicts: weekMeetings.filter((e) => e.conflict).length,
      busyHours: round1(weekBusy),
      freeHours: round1(Math.max(0, weekDays.filter(isWorkday).length * workHoursPerDay - weekBusy)),
      days: weekDays.map((d) => {
        const list = meetings.filter((e) => dayOf(e) === d);
        return { day: d, meetings: list.length, hours: sumHours(list) };
      }),
    },
    month: {
      start: monthStart,
      meetings: monthMeetings.length,
      hours: sumHours(monthMeetings),
      avgMinutes: avgMinutes(monthMeetings),
      cancelled: cancelledMonth.length,
      completed: monthMeetings.filter((e) => e.endsAt <= nowIso).length,
      upcoming: monthMeetings.filter((e) => e.startsAt > nowIso).length,
    },
    byProvider: providerGroups.map((g) => ({ provider: g.key, meetings: g.meetings, hours: g.hours, pct: monthMeetings.length ? Math.round((g.meetings / monthMeetings.length) * 100) : 0 })),
    byCalendar: group(monthMeetings, (e) => e.calendarId).map((g) => {
      const c = calendars.find((x) => x.id === g.key);
      return { calendarId: g.key, name: c?.name ?? "Calendar", color: c?.color ?? "#888", provider: c?.provider ?? "", meetings: g.meetings, hours: g.hours };
    }),
    byBusiness: group(monthMeetings, (e) => e.context.organizationId ?? e.organizationId).map((g) => ({ organizationId: g.key, meetings: g.meetings, hours: g.hours })),
    byCategory: group(monthMeetings, (e) => (e.context.category ?? "unclassified") as CalendarCategory | "unclassified").map((g) => ({ category: g.key, meetings: g.meetings, hours: g.hours })),
    weekdays,
    weekly,
    monthly,
    conflicts: conflictPairs,
    calendars: calendars.length,
    failingSources: new Set(calendars.filter((c) => c.connectionEnabled && c.connectionError).map((c) => c.connectionId)).size,
  };
}

/* Settings and tags --------------------------------------------------------------------- */

const contextSchema = z.object({
  contextOrganizationId: z.string().nullish(),
  contextProductId: z.string().startsWith("prd_").nullish(),
  category: z.enum(CALENDAR_CATEGORIES).nullish(),
});

async function checkContext(db: Tx, ctx: AuthContext, input: z.infer<typeof contextSchema>) {
  if (input.contextOrganizationId && !ctx.can("org:read", input.contextOrganizationId)) throw notFound("Organization");
  if (input.contextProductId) {
    const [p] = await db.select({ organizationId: schema.product.organizationId }).from(schema.product).where(eq(schema.product.id, input.contextProductId));
    if (!p || !ctx.can("resource:read", p.organizationId)) throw notFound("Product");
    if (input.contextOrganizationId && p.organizationId !== input.contextOrganizationId) throw new CommandError("invalid", "That product belongs to another organization");
    return p.organizationId;
  }
  return input.contextOrganizationId ?? null;
}

async function loadCalendar(db: Tx, ctx: AuthContext, calendarId: string) {
  const [cal] = await db.select().from(schema.calendar).where(and(eq(schema.calendar.id, calendarId), visibleCalendarCondition(ctx)));
  if (!cal) throw notFound("Calendar");
  return cal;
}

export const calendarSettingsSchema = contextSchema.extend({
  included: z.boolean().optional(),
  colorOverride: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a color like #ff9a3d")
    .nullish(),
});

/** A calendar's defaults: shown or not, its color, and the business, product and category its events are about. */
export async function updateCalendarSettings(db: Tx, ctx: AuthContext, calendarId: string, input: z.input<typeof calendarSettingsSchema>) {
  const data = calendarSettingsSchema.parse(input);
  const cal = await loadCalendar(db, ctx, calendarId);
  if (!canWrite(ctx, cal)) throw forbidden("You can't change this calendar's settings");
  const orgId = await checkContext(db, ctx, data);
  await db
    .update(schema.calendar)
    .set({
      ...(data.included !== undefined ? { included: data.included } : {}),
      ...(data.colorOverride !== undefined ? { colorOverride: data.colorOverride ?? null } : {}),
      ...(data.category !== undefined ? { category: data.category ?? null } : {}),
      ...(data.contextOrganizationId !== undefined || data.contextProductId !== undefined ? { contextOrganizationId: orgId, contextProductId: data.contextProductId ?? null } : {}),
    })
    .where(eq(schema.calendar.id, cal.id));
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: cal.organizationId,
    action: "calendar.settings_changed",
    targetType: "calendar",
    targetId: cal.id,
    result: "success",
    details: { fields: Object.keys(data) },
  });
}

/** Tag one event (every copy of it the viewer can change) with a business, product and category. */
export async function setEventContext(db: Tx, ctx: AuthContext, eventId: string, input: z.input<typeof contextSchema>) {
  const data = contextSchema.parse(input);
  const [row] = await db
    .select({ event: ev, cal: schema.calendar })
    .from(ev)
    .innerJoin(schema.calendar, eq(schema.calendar.id, ev.calendarId))
    .where(and(eq(ev.id, eventId), visibleCalendarCondition(ctx)));
  if (!row) throw notFound("Event");
  if (!canWrite(ctx, row.cal)) throw forbidden("You can't tag events in this calendar");
  const orgId = await checkContext(db, ctx, data);
  await db
    .update(ev)
    .set({ contextOrganizationId: orgId, contextProductId: data.contextProductId ?? null, category: data.category ?? null, updatedAt: new Date() })
    .where(eq(ev.id, row.event.id));
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: row.cal.organizationId,
    action: "calendar.event_tagged",
    targetType: "calendar_event",
    targetId: row.event.id,
    result: "success",
    details: { contextOrganizationId: orgId, contextProductId: data.contextProductId ?? null, category: data.category ?? null },
  });
}

/* Writing to providers ------------------------------------------------------------------- */

export const eventInputSchema = z
  .object({
    title: z.string().trim().min(1, "Give it a title").max(300),
    description: z.string().trim().max(4000).optional(),
    location: z.string().trim().max(300).optional(),
    allDay: z.boolean().default(false),
    /** ISO instants for timed events; YYYY-MM-DD for all-day events (end exclusive). */
    start: z.string().min(10).max(40),
    end: z.string().min(10).max(40),
    timeZone: z.string().refine(isValidTimeZone, "Unknown time zone"),
    /** One per form submission, so a double click never creates two events. */
    requestId: z.string().regex(/^[a-f0-9]{16,64}$/).optional(),
  })
  .superRefine((v, c) => {
    const parse = (s: string) => (v.allDay ? (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null) : new Date(s));
    const a = parse(v.start);
    const b = parse(v.end);
    if (!a || Number.isNaN(a.getTime())) c.addIssue({ code: "custom", path: ["start"], message: "Invalid start" });
    else if (!b || Number.isNaN(b.getTime())) c.addIssue({ code: "custom", path: ["end"], message: "Invalid end" });
    else if (b.getTime() <= a.getTime()) c.addIssue({ code: "custom", path: ["end"], message: "End must be after the start" });
    else if (b.getTime() - a.getTime() > 366 * DAY) c.addIssue({ code: "custom", path: ["end"], message: "Events can be up to a year long" });
  });

function toInput(data: z.output<typeof eventInputSchema>): CalendarEventInput & { requestId?: string } {
  return {
    title: data.title,
    description: data.description || undefined,
    location: data.location || undefined,
    allDay: data.allDay,
    startsAt: data.allDay ? new Date(`${data.start}T00:00:00Z`) : new Date(data.start),
    endsAt: data.allDay ? new Date(`${data.end}T00:00:00Z`) : new Date(data.end),
    timeZone: data.timeZone,
    requestId: data.requestId,
  };
}

async function writableCalendar(db: Database, ctx: AuthContext, calendarId: string) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't change calendars");
  const cal = await loadCalendar(db, ctx, calendarId);
  if (!canWrite(ctx, cal)) throw forbidden("You can't change events in this calendar");
  if (cal.accessRole !== "owner" && cal.accessRole !== "writer") throw new CommandError("forbidden", "The connected account can only read this calendar");
  const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.id, cal.connectionId));
  if (!conn || !conn.enabled) throw new CommandError("invalid", "This calendar's connection is turned off");
  const def = getConnector(conn.provider);
  if (!def?.calendarActions) throw new CommandError("invalid", "Command can't write to this kind of calendar. Open it in its own app instead");
  return { cal, conn, def };
}

async function storeEvent(db: Tx, cal: typeof schema.calendar.$inferSelect, conn: { id: string; ownerOrganizationId: string | null }, e: DiscoveredEvent) {
  const [externalId] = await upsertEvents(db, cal.id, conn, [e], new Date());
  const [row] = await db.select({ id: ev.id }).from(ev).where(and(eq(ev.calendarId, cal.id), eq(ev.externalId, externalId!)));
  return row!.id;
}

/** Create an event in a connected calendar, then mirror it. */
export async function createCalendarEvent(db: Database, ctx: AuthContext, calendarId: string, input: z.input<typeof eventInputSchema>) {
  const data = eventInputSchema.parse(input);
  const { cal, conn, def } = await writableCalendar(db, ctx, calendarId);
  if (!def.calendarActions?.create || cal.kind !== "calendar") throw new CommandError("invalid", "This calendar doesn't take new events from Command");
  const connector = openConnectorContext(db, conn, def, { signal: AbortSignal.timeout(30_000) });
  const created = await def.calendarActions.create(connector, cal.externalId, toInput(data));
  const id = await storeEvent(db, cal, conn, created);
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: cal.organizationId,
    action: "calendar.event_created",
    targetType: "calendar_event",
    targetId: id,
    result: "success",
    details: { calendarId: cal.id, provider: conn.provider, allDay: data.allDay },
  });
  return { id };
}

async function loadEventForWrite(db: Database, ctx: AuthContext, eventId: string) {
  const [row] = await db.select().from(ev).where(eq(ev.id, eventId));
  if (!row) throw notFound("Event");
  const target = await writableCalendar(db, ctx, row.calendarId).catch((e) => {
    // An event in a calendar the viewer can't see reads as not found.
    if (e instanceof CommandError && e.code === "not_found") throw notFound("Event");
    throw e;
  });
  if (row.source === "booking") throw new CommandError("invalid", "Bookings are changed in Cal.com. Cancel them from there, or with Cancel booking");
  return { row, ...target };
}

/** Change an event in its provider, then refresh the mirror. */
export async function updateCalendarEvent(db: Database, ctx: AuthContext, eventId: string, input: z.input<typeof eventInputSchema>) {
  const data = eventInputSchema.parse(input);
  const { row, cal, conn, def } = await loadEventForWrite(db, ctx, eventId);
  if (!def.calendarActions?.update) throw new CommandError("invalid", "Change this event in its own app");
  const connector = openConnectorContext(db, conn, def, { signal: AbortSignal.timeout(30_000) });
  const updated = await def.calendarActions.update(connector, cal.externalId, row.externalId, toInput(data));
  await storeEvent(db, cal, conn, { ...updated, externalId: row.externalId });
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: cal.organizationId,
    action: "calendar.event_updated",
    targetType: "calendar_event",
    targetId: row.id,
    result: "success",
    details: { calendarId: cal.id, provider: conn.provider },
  });
}

/** Cancel (delete) an event in its provider, or cancel a Cal.com booking, then mark the mirror. */
export async function cancelCalendarEvent(db: Database, ctx: AuthContext, eventId: string, reason?: string) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't change calendars");
  const [row] = await db.select().from(ev).where(eq(ev.id, eventId));
  if (!row) throw notFound("Event");
  const cal = await loadCalendar(db, ctx, row.calendarId).catch(() => {
    throw notFound("Event");
  });
  if (!canWrite(ctx, cal)) throw forbidden("You can't cancel events in this calendar");
  const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.id, cal.connectionId));
  const def = conn ? getConnector(conn.provider) : undefined;
  if (!conn || !conn.enabled || !def?.calendarActions?.cancel) throw new CommandError("invalid", "Cancel this event in its own app");
  if (row.source !== "booking" && cal.accessRole !== "owner" && cal.accessRole !== "writer") throw new CommandError("forbidden", "The connected account can only read this calendar");
  const connector = openConnectorContext(db, conn, def, { signal: AbortSignal.timeout(30_000) });
  await def.calendarActions.cancel(connector, cal.externalId, row.externalId, cleanText(reason, 300));
  await db.update(ev).set({ status: "cancelled", updatedAt: new Date() }).where(eq(ev.id, row.id));
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: cal.organizationId,
    action: row.source === "booking" ? "calendar.booking_canceled" : "calendar.event_canceled",
    targetType: "calendar_event",
    targetId: row.id,
    result: "success",
    details: { calendarId: cal.id, provider: conn.provider },
  });
}

/** One event the viewer can see, with all its copies, for the detail panel. */
export async function getCalendarEvent(db: Tx, ctx: AuthContext, eventId: string): Promise<UnifiedEvent> {
  const [row] = await db
    .select({ startsAt: ev.startsAt, endsAt: ev.endsAt })
    .from(ev)
    .innerJoin(schema.calendar, eq(schema.calendar.id, ev.calendarId))
    .where(and(eq(ev.id, eventId), visibleCalendarCondition(ctx)));
  if (!row) throw notFound("Event");
  const { events } = await getUnifiedEvents(db, ctx, { from: new Date(row.startsAt.getTime() - 1000), to: new Date(row.endsAt.getTime() + 1000), includeCancelled: true, includeHidden: true });
  const found = events.find((e) => e.sources.some((s) => s.eventId === eventId));
  if (!found) throw notFound("Event");
  return found;
}
