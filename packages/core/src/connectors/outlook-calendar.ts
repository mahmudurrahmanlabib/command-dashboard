/**
 * Microsoft Outlook / Microsoft 365 calendars through Microsoft Graph, signed
 * in with OAuth (work, school or personal accounts). Reads every calendar of
 * the account through calendarView, which expands recurring meetings into
 * occurrences. Creates (with a transactionId, so retries don't duplicate),
 * changes and cancels events.
 */
import { z } from "zod";
import { findMeetingUrl } from "../calendar-ics";
import { ConnectorError, type CalendarEventInput, type ConnectorContext, type ConnectorDefinition, type DiscoveredEvent } from "../connectors";
import { oauthJson, oauthSecretSchema, type OAuthSecret } from "../oauth-tokens";
import { HttpError } from "../safe-fetch";

const GRAPH = "https://graph.microsoft.com/v1.0";
const DAY = 86_400_000;

const config = z.object({
  calendarIds: z.array(z.string().min(1).max(400)).max(50).default([]),
  pastDays: z.coerce.number().int().min(1).max(365).default(60),
  futureDays: z.coerce.number().int().min(7).max(730).default(180),
});
type Config = z.infer<typeof config>;

type MsTime = { dateTime?: string; timeZone?: string };
type MsEvent = {
  id: string;
  iCalUId?: string;
  subject?: string;
  bodyPreview?: string;
  start?: MsTime;
  end?: MsTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  location?: { displayName?: string };
  onlineMeeting?: { joinUrl?: string } | null;
  onlineMeetingUrl?: string | null;
  webLink?: string;
  organizer?: { emailAddress?: { name?: string; address?: string } };
  attendees?: { emailAddress?: { name?: string; address?: string }; status?: { response?: string } }[];
  seriesMasterId?: string | null;
  lastModifiedDateTime?: string;
  responseStatus?: { response?: string };
  isOrganizer?: boolean;
};
type MsCalendar = { id: string; name?: string; hexColor?: string; isDefaultCalendar?: boolean; canEdit?: boolean; owner?: { address?: string } };

type Ctx = ConnectorContext<Config, OAuthSecret>;
const call = <T>(ctx: Ctx, req: Parameters<typeof oauthJson>[2]) =>
  oauthJson<T>(ctx as ConnectorContext<unknown, OAuthSecret>, "microsoft", { ...req, headers: { prefer: 'outlook.timezone="UTC"', ...req.headers } });

const RESPONSE: Record<string, string> = { accepted: "accepted", organizer: "accepted", tentativelyAccepted: "tentative", declined: "declined", notResponded: "needsAction", none: "needsAction" };

/** Graph returns UTC times without a zone marker when asked for UTC. */
const utc = (t: MsTime | undefined) => (t?.dateTime ? new Date(/[zZ]|[+-]\d\d:\d\d$/.test(t.dateTime) ? t.dateTime : `${t.dateTime}Z`) : null);

export function mapOutlookEvent(e: MsEvent, selfEmail?: string): DiscoveredEvent | null {
  const startsAt = utc(e.start);
  const endsAt = utc(e.end);
  if (!startsAt || !endsAt || Number.isNaN(startsAt.getTime())) return null;
  const allDay = !!e.isAllDay;
  const self = selfEmail?.toLowerCase();
  const startDate = allDay ? e.start!.dateTime!.slice(0, 10) : undefined;
  const endDate = allDay ? e.end!.dateTime!.slice(0, 10) : undefined;
  return {
    externalId: e.id,
    icalUid: e.iCalUId,
    seriesId: e.seriesMasterId ?? undefined,
    title: e.subject || "(no title)",
    description: e.bodyPreview,
    location: e.location?.displayName || undefined,
    htmlUrl: e.webLink,
    meetingUrl: e.onlineMeeting?.joinUrl ?? e.onlineMeetingUrl ?? findMeetingUrl(e.location?.displayName, e.bodyPreview),
    status: e.isCancelled ? "cancelled" : e.showAs === "tentative" ? "tentative" : "confirmed",
    startsAt: allDay ? new Date(`${startDate}T00:00:00Z`) : startsAt,
    endsAt: allDay ? new Date(`${endDate}T00:00:00Z`) : endsAt,
    allDay,
    ...(allDay ? { startDate, endDate } : {}),
    busy: e.showAs !== "free" && e.showAs !== "workingElsewhere",
    organizerEmail: e.organizer?.emailAddress?.address,
    organizerName: e.organizer?.emailAddress?.name,
    attendees: (e.attendees ?? []).map((a) => ({
      email: a.emailAddress?.address,
      name: a.emailAddress?.name,
      response: RESPONSE[a.status?.response ?? ""],
      self: !!self && a.emailAddress?.address?.toLowerCase() === self,
      organizer: a.emailAddress?.address?.toLowerCase() === e.organizer?.emailAddress?.address?.toLowerCase(),
    })),
    selfResponse: RESPONSE[e.responseStatus?.response ?? ""],
    updatedAt: e.lastModifiedDateTime ? new Date(e.lastModifiedDateTime) : undefined,
  };
}

async function paged<T>(ctx: Ctx, url: string, max: number): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = url;
  while (next && out.length < max) {
    const page: { value?: T[]; "@odata.nextLink"?: string } = await call(ctx, { url: next, timeoutMs: 30_000 });
    out.push(...(page.value ?? []));
    next = page["@odata.nextLink"];
    // Only follow next links back to Graph itself.
    if (next && !next.startsWith(`${GRAPH}/`)) next = undefined;
  }
  return out;
}

function body(input: CalendarEventInput) {
  const fmt = (d: Date) => (input.allDay ? `${d.toISOString().slice(0, 10)}T00:00:00` : d.toISOString().replace("Z", ""));
  return {
    subject: input.title,
    ...(input.description !== undefined ? { body: { contentType: "text", content: input.description } } : {}),
    ...(input.location !== undefined ? { location: { displayName: input.location } } : {}),
    isAllDay: input.allDay,
    // All-day events start and end at midnight in the event's zone; timed ones are sent in UTC.
    start: { dateTime: fmt(input.startsAt), timeZone: input.allDay ? input.timeZone : "UTC" },
    end: { dateTime: fmt(input.endsAt), timeZone: input.allDay ? input.timeZone : "UTC" },
  };
}

export const outlookCalendar: ConnectorDefinition<Config, OAuthSecret> = {
  provider: "outlook-calendar",
  displayName: "Outlook Calendar",
  description: "Microsoft 365 and Outlook.com calendars, through Microsoft Graph. Create, change and cancel events from Command.",
  category: "calendar",
  logo: "outlook",
  docsUrl: "https://learn.microsoft.com/graph/api/resources/calendar",
  auth: { kind: "oauth2", oauthProvider: "microsoft", scopes: ["openid", "email", "offline_access", "User.Read", "Calendars.ReadWrite"] },
  configFields: [
    { key: "calendarIds", label: "Only these calendars (optional)", kind: "list", help: "Graph calendar ids, separated by commas. Leave empty for all of them." },
    { key: "pastDays", label: "Days of history", kind: "number", placeholder: "60" },
    { key: "futureDays", label: "Days ahead", kind: "number", placeholder: "180" },
  ],
  credentialFields: [],
  configSchema: config,
  secretSchema: oauthSecretSchema,
  capabilities: ["calendar", "calendar_write"],
  requiredPermissions: ["Calendars.ReadWrite", "User.Read", "offline_access"],
  minSyncIntervalSeconds: 300,
  appUrl: () => "https://outlook.office.com/calendar/",
  async validate(ctx) {
    const cals = await paged<MsCalendar>(ctx, `${GRAPH}/me/calendars?$top=100`, 200);
    return { ok: true, detail: `${cals.length} calendar${cals.length === 1 ? "" : "s"}` };
  },
  async sync(ctx) {
    const from = new Date(ctx.now.getTime() - ctx.config.pastDays * DAY);
    const to = new Date(ctx.now.getTime() + ctx.config.futureDays * DAY);
    const all = await paged<MsCalendar>(ctx, `${GRAPH}/me/calendars?$top=100`, 200);
    const wanted = ctx.config.calendarIds.length ? all.filter((c) => ctx.config.calendarIds.includes(c.id)) : all;
    const self = ctx.secret.account;
    const calendars = [];
    for (const c of wanted.slice(0, 50)) {
      const qs = new URLSearchParams({
        startDateTime: from.toISOString(),
        endDateTime: to.toISOString(),
        $top: "500",
        $select: "id,iCalUId,subject,bodyPreview,start,end,isAllDay,isCancelled,showAs,location,onlineMeeting,onlineMeetingUrl,webLink,organizer,attendees,seriesMasterId,lastModifiedDateTime,responseStatus,isOrganizer",
      });
      const items = await paged<MsEvent>(ctx, `${GRAPH}/me/calendars/${encodeURIComponent(c.id)}/calendarView?${qs}`, 5000);
      calendars.push({
        externalId: c.id,
        name: c.name || "Calendar",
        color: c.hexColor || undefined,
        primary: !!c.isDefaultCalendar,
        accessRole: (c.canEdit ? ((c.owner?.address && self && c.owner.address.toLowerCase() === self.toLowerCase()) || c.isDefaultCalendar ? "owner" : "writer") : "reader") as "owner" | "writer" | "reader",
        events: items.map((e) => mapOutlookEvent(e, self)).filter((e): e is DiscoveredEvent => !!e),
      });
    }
    return { calendars: { window: { from, to }, calendars }, state: { account: self ?? null, calendars: calendars.length } };
  },
  calendarActions: {
    async create(ctx, calendarId, input) {
      const created = await call<MsEvent>(ctx, {
        url: `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events`,
        method: "POST",
        // transactionId makes a retried create return the first event instead of a second one.
        json: { ...body(input), ...(input.requestId ? { transactionId: input.requestId } : {}) },
      });
      const mapped = mapOutlookEvent(created, ctx.secret.account);
      if (!mapped) throw new ConnectorError("Microsoft returned an event Command can't read");
      return mapped;
    },
    async update(ctx, _calendarId, eventId, input) {
      const updated = await call<MsEvent>(ctx, { url: `${GRAPH}/me/events/${encodeURIComponent(eventId)}`, method: "PATCH", json: body(input) });
      const mapped = mapOutlookEvent(updated, ctx.secret.account);
      if (!mapped) throw new ConnectorError("Microsoft returned an event Command can't read");
      return mapped;
    },
    async cancel(ctx, _calendarId, eventId, reason) {
      const done = (e: unknown) => e instanceof HttpError && e.status !== null && e.status >= 200 && e.status < 300;
      try {
        // Organizers cancel (attendees are told); for anyone else Graph refuses, so remove it instead.
        await call<unknown>(ctx, { url: `${GRAPH}/me/events/${encodeURIComponent(eventId)}/cancel`, method: "POST", json: { comment: reason ?? "" } });
      } catch (e) {
        if (done(e)) return;
        if (e instanceof HttpError && (e.status === 400 || e.status === 403)) {
          try {
            await call<unknown>(ctx, { url: `${GRAPH}/me/events/${encodeURIComponent(eventId)}`, method: "DELETE" });
          } catch (e2) {
            if (!done(e2) && !(e2 instanceof HttpError && e2.status === 404)) throw e2;
          }
          return;
        }
        if (e instanceof HttpError && e.status === 404) return;
        throw e;
      }
    },
  },
};
