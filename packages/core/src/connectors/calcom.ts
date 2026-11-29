/**
 * Cal.com bookings (API v2), from Cal.com Cloud or a self-hosted instance.
 * Each event type becomes a calendar in the unified calendar, so a person can
 * say once which business or product an event type's bookings belong to.
 * Bookings can be cancelled from Command; everything else happens in Cal.com.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredCalendar, type DiscoveredEvent } from "../connectors";
import { HttpError } from "../safe-fetch";

const DAY = 86_400_000;
const BOOKINGS_VERSION = "2024-08-13";
const EVENT_TYPES_VERSION = "2024-06-14";

const config = z.object({
  /** The API address. Cal.com Cloud: https://api.cal.com. Self-hosted: your API v2 address. */
  apiUrl: z.string().url().default("https://api.cal.com"),
  /** Where bookings open: https://app.cal.com, or your own address. */
  appUrl: z.string().url().default("https://app.cal.com"),
  pastDays: z.coerce.number().int().min(1).max(365).default(60),
  futureDays: z.coerce.number().int().min(7).max(730).default(180),
});
const secret = z.object({ apiKey: z.string().min(10) });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

type Person = { name?: string; email?: string; displayEmail?: string; absent?: boolean };
type Booking = {
  id?: number;
  uid: string;
  title?: string;
  description?: string;
  status?: string;
  start?: string;
  end?: string;
  eventTypeId?: number;
  eventType?: { id?: number; slug?: string };
  meetingUrl?: string;
  location?: string;
  hosts?: Person[];
  attendees?: Person[];
  icsUid?: string;
  recurringBookingUid?: string;
  updatedAt?: string | null;
  createdAt?: string;
};
type EventType = { id: number; title?: string; slug?: string; lengthInMinutes?: number; length?: number; hidden?: boolean };

const base = (ctx: Ctx) => ctx.config.apiUrl.replace(/\/+$/, "");

async function api<T>(ctx: Ctx, path: string, version: string | null, init: { method?: "GET" | "POST"; json?: unknown } = {}): Promise<T> {
  try {
    return await ctx.http.json<T>({
      url: `${base(ctx)}${path}`,
      method: init.method,
      json: init.json,
      headers: { authorization: `Bearer ${ctx.secret.apiKey}`, ...(version ? { "cal-api-version": version } : {}) },
      timeoutMs: 30_000,
      signal: ctx.signal,
    });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new ConnectorError("Cal.com rejected the API key. Create a new one in Cal.com → Settings → Developer → API keys");
    throw e;
  }
}

function unwrap<T>(body: unknown, key: string): T[] {
  const data = (body as { data?: unknown })?.data;
  if (Array.isArray(data)) return data as T[];
  const nested = (data as Record<string, unknown> | undefined)?.[key];
  return Array.isArray(nested) ? (nested as T[]) : [];
}

const isUrl = (v: string | undefined) => !!v && /^https?:\/\//i.test(v);

export function mapBooking(b: Booking, appUrl: string, selfEmail?: string): DiscoveredEvent | null {
  if (!b.uid || !b.start || !b.end) return null;
  const startsAt = new Date(b.start);
  const endsAt = new Date(b.end);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  const self = selfEmail?.toLowerCase();
  const people = [
    ...(b.hosts ?? []).map((h) => ({ ...h, organizer: true })),
    ...(b.attendees ?? []).map((a) => ({ ...a, organizer: false })),
  ];
  const status = (b.status ?? "accepted").toLowerCase();
  return {
    externalId: b.uid,
    icalUid: b.icsUid,
    seriesId: b.recurringBookingUid,
    source: "booking",
    title: b.title || "Booking",
    description: b.description,
    location: b.location && !isUrl(b.location) ? b.location : undefined,
    htmlUrl: `${appUrl.replace(/\/+$/, "")}/booking/${encodeURIComponent(b.uid)}`,
    meetingUrl: isUrl(b.meetingUrl) ? b.meetingUrl : isUrl(b.location) ? b.location : undefined,
    status: status === "cancelled" || status === "rejected" ? "cancelled" : status === "pending" ? "tentative" : "confirmed",
    startsAt,
    endsAt,
    busy: true,
    organizerEmail: b.hosts?.[0]?.email,
    organizerName: b.hosts?.[0]?.name,
    attendees: people.map((p) => ({ email: p.email ?? p.displayEmail, name: p.name, self: !!self && (p.email ?? "").toLowerCase() === self, organizer: p.organizer, response: p.absent ? "declined" : "accepted" })),
    selfResponse: "accepted",
    updatedAt: b.updatedAt ? new Date(b.updatedAt) : undefined,
    metadata: { calcom: { bookingId: b.id ?? null, status, eventTypeSlug: b.eventType?.slug ?? null } },
  };
}

async function listBookings(ctx: Ctx, from: Date, to: Date): Promise<Booking[]> {
  const out: Booking[] = [];
  const take = 100;
  for (let skip = 0; skip < 5000; skip += take) {
    const qs = new URLSearchParams({ afterStart: from.toISOString(), beforeEnd: to.toISOString(), take: String(take), skip: String(skip), sortStart: "asc" });
    const body = await api<{ data?: unknown; pagination?: { hasNextPage?: boolean } }>(ctx, `/v2/bookings?${qs}`, BOOKINGS_VERSION);
    const page = unwrap<Booking>(body, "bookings");
    out.push(...page);
    const more = body.pagination?.hasNextPage ?? page.length === take;
    if (!more || !page.length) break;
  }
  return out;
}

export const calcom: ConnectorDefinition<Config, Secret> = {
  provider: "calcom",
  displayName: "Cal.com",
  description: "Bookings from Cal.com Cloud or your own instance, by event type, in the unified calendar. Cancel bookings from Command.",
  category: "calendar",
  logo: "calcom",
  docsUrl: "https://cal.com/docs/api-reference/v2/introduction",
  auth: { kind: "api_key" },
  configFields: [
    { key: "apiUrl", label: "API address", kind: "url", placeholder: "https://api.cal.com", help: "Change it only for a self-hosted Cal.com." },
    { key: "appUrl", label: "App address", kind: "url", placeholder: "https://app.cal.com" },
    { key: "pastDays", label: "Days of history", kind: "number", placeholder: "60" },
    { key: "futureDays", label: "Days ahead", kind: "number", placeholder: "180" },
  ],
  credentialFields: [{ key: "apiKey", label: "API key", kind: "secret", required: true, placeholder: "cal_live_…", help: "Cal.com → Settings → Developer → API keys." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["calendar", "calendar_write"],
  requiredPermissions: ["An API key of the account whose bookings to show"],
  minSyncIntervalSeconds: 300,
  privateNetwork: true,
  appUrl: (c) => `${c.appUrl.replace(/\/+$/, "")}/bookings/upcoming`,
  async validate(ctx) {
    const me = await api<{ data?: { email?: string; username?: string } }>(ctx, "/v2/me", null);
    return { ok: true, detail: me.data?.email ?? me.data?.username ?? "Signed in" };
  },
  async sync(ctx) {
    const from = new Date(ctx.now.getTime() - ctx.config.pastDays * DAY);
    const to = new Date(ctx.now.getTime() + ctx.config.futureDays * DAY);
    const me = await api<{ data?: { email?: string; username?: string } }>(ctx, "/v2/me", null).catch(() => ({ data: undefined }));
    const [types, bookings] = await Promise.all([
      api<unknown>(ctx, "/v2/event-types", EVENT_TYPES_VERSION)
        .then((b) => {
          const list = unwrap<EventType>(b, "eventTypeGroups");
          // Older answers group event types; flatten them.
          return list.flatMap((t) => ((t as unknown as { eventTypes?: EventType[] }).eventTypes ? (t as unknown as { eventTypes: EventType[] }).eventTypes : [t]));
        })
        .catch(() => [] as EventType[]),
      listBookings(ctx, from, to),
    ]);
    const self = me.data?.email;
    const calendars = new Map<string, DiscoveredCalendar>();
    for (const t of types) {
      if (!t?.id) continue;
      calendars.set(String(t.id), { externalId: String(t.id), kind: "event_type", name: t.title ?? t.slug ?? `Event type ${t.id}`, accessRole: "writer", events: [], metadata: { calcom: { slug: t.slug ?? null, minutes: t.lengthInMinutes ?? t.length ?? null } } });
    }
    for (const b of bookings) {
      const event = mapBooking(b, ctx.config.appUrl, self);
      if (!event) continue;
      const typeId = String(b.eventType?.id ?? b.eventTypeId ?? "other");
      if (!calendars.has(typeId)) calendars.set(typeId, { externalId: typeId, kind: "event_type", name: typeId === "other" ? "Other bookings" : (b.eventType?.slug ?? `Event type ${typeId}`), accessRole: "writer", events: [] });
      calendars.get(typeId)!.events.push(event);
    }
    return {
      calendars: { window: { from, to }, calendars: [...calendars.values()] },
      state: { account: self ?? me.data?.username ?? null, eventTypes: types.length, bookings: bookings.length },
    };
  },
  calendarActions: {
    async cancel(ctx, _calendarId, bookingUid, reason) {
      await api(ctx, `/v2/bookings/${encodeURIComponent(bookingUid)}/cancel`, BOOKINGS_VERSION, { method: "POST", json: { cancellationReason: reason || "Cancelled from Command" } });
    },
  },
};
