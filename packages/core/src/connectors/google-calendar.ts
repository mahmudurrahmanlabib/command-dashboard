/**
 * Google Calendar (Calendar API v3), signed in with OAuth. Reads every
 * calendar the account shows in Google Calendar (or the ones listed in its
 * settings), expanded to single events inside the sync window, cancelled
 * ones included so analytics can count them. Creates, changes and cancels
 * events in calendars the account can write to; a create uses an event id
 * derived from the form submission, so a retry never makes a second event.
 */
import { z } from "zod";
import { findMeetingUrl } from "../calendar-ics";
import { ConnectorError, type ConnectorDefinition, type ConnectorContext, type DiscoveredEvent, type CalendarEventInput } from "../connectors";
import { oauthJson, oauthSecretSchema, type OAuthSecret } from "../oauth-tokens";
import { HttpError } from "../safe-fetch";

const API = "https://www.googleapis.com/calendar/v3";
const DAY = 86_400_000;

export const googleCalendarConfig = z.object({
  /** Only these calendar ids. Empty: every calendar shown in Google Calendar. */
  calendarIds: z.array(z.string().min(1).max(300)).max(50).default([]),
  pastDays: z.coerce.number().int().min(1).max(365).default(60),
  futureDays: z.coerce.number().int().min(7).max(730).default(180),
});
type Config = z.infer<typeof googleCalendarConfig>;

type GCalendar = { id: string; summary?: string; summaryOverride?: string; description?: string; timeZone?: string; backgroundColor?: string; primary?: boolean; accessRole?: string; selected?: boolean; hidden?: boolean; deleted?: boolean };
type GTime = { date?: string; dateTime?: string; timeZone?: string };
type GEvent = {
  id: string;
  status?: string;
  htmlLink?: string;
  updated?: string;
  summary?: string;
  description?: string;
  location?: string;
  organizer?: { email?: string; displayName?: string; self?: boolean };
  start?: GTime;
  end?: GTime;
  recurringEventId?: string;
  transparency?: string;
  iCalUID?: string;
  eventType?: string;
  attendees?: { email?: string; displayName?: string; organizer?: boolean; self?: boolean; responseStatus?: string }[];
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
};

type Ctx = ConnectorContext<Config, OAuthSecret>;
const call = <T>(ctx: Ctx, req: Parameters<typeof oauthJson>[2]) => oauthJson<T>(ctx as ConnectorContext<unknown, OAuthSecret>, "google", req);

export function mapGoogleEvent(e: GEvent): DiscoveredEvent | null {
  if (!e.start || !e.end || (!e.start.date && !e.start.dateTime)) return null;
  if (e.eventType === "workingLocation") return null; // "Working from home" isn't time spent.
  const allDay = !!e.start.date;
  const startsAt = allDay ? new Date(`${e.start.date}T00:00:00Z`) : new Date(e.start.dateTime!);
  const endsAt = allDay ? new Date(`${e.end.date ?? e.start.date}T00:00:00Z`) : new Date(e.end.dateTime ?? e.start.dateTime!);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  const self = e.attendees?.find((a) => a.self);
  return {
    externalId: e.id,
    icalUid: e.iCalUID,
    seriesId: e.recurringEventId,
    title: e.summary || (e.eventType === "outOfOffice" ? "Out of office" : e.eventType === "focusTime" ? "Focus time" : "(no title)"),
    description: e.description,
    location: e.location,
    htmlUrl: e.htmlLink,
    meetingUrl: e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? findMeetingUrl(e.location, e.description),
    status: e.status === "cancelled" ? "cancelled" : e.status === "tentative" ? "tentative" : "confirmed",
    startsAt,
    endsAt,
    allDay,
    ...(allDay ? { startDate: e.start.date, endDate: e.end.date ?? e.start.date } : {}),
    timeZone: e.start.timeZone,
    busy: e.transparency !== "transparent",
    organizerEmail: e.organizer?.email,
    organizerName: e.organizer?.displayName,
    attendees: (e.attendees ?? []).map((a) => ({ email: a.email, name: a.displayName, response: a.responseStatus, self: a.self, organizer: a.organizer })),
    selfResponse: self?.responseStatus,
    updatedAt: e.updated ? new Date(e.updated) : undefined,
    metadata: { google: { eventType: e.eventType ?? "default" } },
  };
}

async function listCalendars(ctx: Ctx): Promise<GCalendar[]> {
  const out: GCalendar[] = [];
  let pageToken: string | undefined;
  do {
    const page = await call<{ items?: GCalendar[]; nextPageToken?: string }>(ctx, {
      url: `${API}/users/me/calendarList?minAccessRole=freeBusyReader&maxResults=250${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
    });
    out.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && out.length < 500);
  return out.filter((c) => !c.deleted);
}

async function listEvents(ctx: Ctx, calendarId: string, from: Date, to: Date): Promise<DiscoveredEvent[]> {
  const events: DiscoveredEvent[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const qs = new URLSearchParams({
      singleEvents: "true",
      showDeleted: "true",
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      maxResults: "2500",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await call<{ items?: GEvent[]; nextPageToken?: string }>(ctx, { url: `${API}/calendars/${encodeURIComponent(calendarId)}/events?${qs}`, timeoutMs: 30_000 });
    for (const item of page.items ?? []) {
      const e = mapGoogleEvent(item);
      if (e) events.push(e);
    }
    pageToken = page.nextPageToken;
  } while (pageToken && ++pages < 10);
  return events;
}

const ACCESS: Record<string, "owner" | "writer" | "reader" | "freeBusyReader"> = { owner: "owner", writer: "writer", reader: "reader", freeBusyReader: "freeBusyReader" };

function eventBody(input: CalendarEventInput) {
  const time = (d: Date) => (input.allDay ? { date: d.toISOString().slice(0, 10) } : { dateTime: d.toISOString(), timeZone: input.timeZone });
  return {
    summary: input.title,
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.location !== undefined ? { location: input.location } : {}),
    start: time(input.startsAt),
    end: time(input.endsAt),
  };
}

export const googleCalendar: ConnectorDefinition<Config, OAuthSecret> = {
  provider: "google-calendar",
  displayName: "Google Calendar",
  description: "Every calendar of a Google account, in the unified calendar. Create, change and cancel events from Command.",
  category: "calendar",
  logo: "google-calendar",
  docsUrl: "https://developers.google.com/calendar/api/guides/overview",
  auth: {
    kind: "oauth2",
    oauthProvider: "google",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"],
  },
  configFields: [
    { key: "calendarIds", label: "Only these calendars (optional)", kind: "list", help: "Calendar ids, separated by commas. Leave empty for every calendar shown in Google Calendar." },
    { key: "pastDays", label: "Days of history", kind: "number", placeholder: "60" },
    { key: "futureDays", label: "Days ahead", kind: "number", placeholder: "180" },
  ],
  credentialFields: [],
  configSchema: googleCalendarConfig,
  secretSchema: oauthSecretSchema,
  capabilities: ["calendar", "calendar_write"],
  requiredPermissions: ["See your calendars", "View and edit events on all your calendars"],
  minSyncIntervalSeconds: 300,
  appUrl: () => "https://calendar.google.com/",
  async validate(ctx) {
    const calendars = await listCalendars(ctx);
    return { ok: true, detail: `${calendars.length} calendar${calendars.length === 1 ? "" : "s"}` };
  },
  async sync(ctx) {
    const from = new Date(ctx.now.getTime() - ctx.config.pastDays * DAY);
    const to = new Date(ctx.now.getTime() + ctx.config.futureDays * DAY);
    const all = await listCalendars(ctx);
    const wanted = ctx.config.calendarIds.length ? all.filter((c) => ctx.config.calendarIds.includes(c.id)) : all.filter((c) => c.selected !== false && !c.hidden);
    const calendars = [];
    for (const c of wanted.slice(0, 50)) {
      const isHolidays = /#holiday@group\.v\.calendar\.google\.com$|#contacts@group\.v\.calendar\.google\.com$/.test(c.id);
      calendars.push({
        externalId: c.id,
        name: c.summaryOverride || c.summary || c.id,
        description: c.description,
        color: c.backgroundColor,
        timeZone: c.timeZone,
        primary: !!c.primary,
        accessRole: ACCESS[c.accessRole ?? ""] ?? "reader",
        hiddenByDefault: isHolidays,
        // A free/busy-only calendar has no details to list; it still shows up as a calendar.
        events: c.accessRole === "freeBusyReader" ? [] : await listEvents(ctx, c.id, from, to),
      });
    }
    return {
      calendars: { window: { from, to }, calendars },
      state: { account: ctx.secret.account ?? null, calendars: calendars.length, windowDays: { past: ctx.config.pastDays, ahead: ctx.config.futureDays } },
    };
  },
  calendarActions: {
    async create(ctx, calendarId, input) {
      const body = { ...eventBody(input), ...(input.requestId ? { id: `cmd${input.requestId}`.slice(0, 1024) } : {}) };
      try {
        const created = await call<GEvent>(ctx, { url: `${API}/calendars/${encodeURIComponent(calendarId)}/events`, method: "POST", json: body });
        return mapGoogleEvent(created) ?? Promise.reject(new ConnectorError("Google returned an event Command can't read"));
      } catch (e) {
        // Same submission again: the event already exists. Return it instead of creating another.
        if (e instanceof HttpError && e.status === 409 && body.id) {
          const existing = await call<GEvent>(ctx, { url: `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(body.id)}` });
          const mapped = mapGoogleEvent(existing);
          if (mapped) return mapped;
        }
        throw e;
      }
    },
    async update(ctx, calendarId, eventId, input) {
      const updated = await call<GEvent>(ctx, {
        url: `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`,
        method: "PATCH",
        json: eventBody(input),
      });
      const mapped = mapGoogleEvent(updated);
      if (!mapped) throw new ConnectorError("Google returned an event Command can't read");
      return mapped;
    },
    async cancel(ctx, calendarId, eventId) {
      try {
        await call<unknown>(ctx, { url: `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`, method: "DELETE" });
      } catch (e) {
        // Already gone (410) or an empty 204 body that isn't JSON: both mean it's cancelled.
        if (e instanceof HttpError && (e.status === 410 || e.status === 204 || (e.status !== null && e.status >= 200 && e.status < 300))) return;
        throw e;
      }
    },
  },
};
