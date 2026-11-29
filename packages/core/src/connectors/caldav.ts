/**
 * CalDAV (RFC 4791): iCloud, Fastmail, Nextcloud, Radicale, Baïkal, Zimbra
 * and other standards-based calendar servers, signed in with a username and
 * an app password. Discovers the calendars through the principal and its
 * calendar home, reads events with a time-range calendar-query, and expands
 * recurring events itself (calendar-ics.ts). Creates, changes and deletes
 * single events with PUT and DELETE.
 */
import { z } from "zod";
import { buildIcsEvent, eventsFromIcs } from "../calendar-ics";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredEvent } from "../connectors";
import { HttpError, type HttpResponse } from "../safe-fetch";
import { normalizeTimeZone } from "../tz";

const DAY = 86_400_000;

const config = z.object({
  url: z.string().url().refine((u) => /^https?:\/\//i.test(u), "Use an http(s) URL"),
  username: z.string().trim().min(1).max(200),
  /** Only these calendar collection URLs. Empty: every calendar the account has. */
  calendarUrls: z.array(z.string().url()).max(50).default([]),
  pastDays: z.coerce.number().int().min(1).max(365).default(60),
  futureDays: z.coerce.number().int().min(7).max(730).default(180),
});
const secret = z.object({ password: z.string().min(1) });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

/* Minimal WebDAV XML reading: tolerant of any namespace prefix. ------------------- */

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

/** Inner text of every `<prefix:name>…</prefix:name>` (or without a prefix) in `xml`. */
function tags(xml: string, name: string): string[] {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_-]+:)?${name}>`, "gi");
  return [...xml.matchAll(re)].map((m) => m[1]!);
}
const tag = (xml: string, name: string) => tags(xml, name)[0];
const hasTag = (xml: string, name: string) => new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}[\\s/>]`, "i").test(xml);

type DavResponse = { href: string; props: string; ok: boolean };

function multistatus(xml: string): DavResponse[] {
  return tags(xml, "response").map((r) => {
    const okProps = tags(r, "propstat")
      .filter((ps) => /\s200\s/.test(tag(ps, "status") ?? " 200 "))
      .map((ps) => tag(ps, "prop") ?? "")
      .join("");
    return { href: decode((tag(r, "href") ?? "").trim()), props: okProps, ok: !!okProps };
  });
}

/* Requests --------------------------------------------------------------------------- */

const auth = (ctx: Ctx) => `Basic ${Buffer.from(`${ctx.config.username}:${ctx.secret.password}`).toString("base64")}`;

async function dav(ctx: Ctx, method: "PROPFIND" | "REPORT", url: string, depth: "0" | "1", body: string): Promise<HttpResponse> {
  const res = await ctx.http.request({
    url,
    method,
    headers: { authorization: auth(ctx), depth, "content-type": "application/xml; charset=utf-8", accept: "application/xml, text/xml" },
    body: `<?xml version="1.0" encoding="utf-8"?>${body}`,
    timeoutMs: 30_000,
    maxBytes: 20_000_000,
    signal: ctx.signal,
  });
  if (res.status === 401) throw new ConnectorError("The CalDAV server rejected the username or password. Many providers need an app-specific password");
  if (res.status !== 207 && !res.ok) throw new ConnectorError(`The CalDAV server answered ${res.status} to ${method}`);
  return res;
}

const abs = (href: string, base: string) => new URL(href, base).toString();

/** The calendar collections of the account, found from any URL on the server. */
async function discover(ctx: Ctx): Promise<{ url: string; name: string; color?: string; timeZone?: string; writable: boolean }[]> {
  const props = `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><d:current-user-principal/><c:calendar-home-set/><a:calendar-color/><c:calendar-timezone/><d:current-user-privilege-set/></d:prop></d:propfind>`;
  const describe = (r: DavResponse, base: string) => {
    const tzData = tag(r.props, "calendar-timezone");
    const tzid = tzData ? /TZID:([^\r\n]+)/.exec(decode(tzData))?.[1] : undefined;
    const privileges = tag(r.props, "current-user-privilege-set") ?? "";
    return {
      url: abs(r.href, base),
      name: decode(tag(r.props, "displayname") ?? "").trim() || decodeURIComponent(r.href.split("/").filter(Boolean).pop() ?? "Calendar"),
      color: (decode(tag(r.props, "calendar-color") ?? "").trim().match(/^#[0-9a-fA-F]{6}/) ?? [])[0],
      timeZone: normalizeTimeZone(tzid),
      // No privilege list at all: assume writable and let the server say no.
      writable: !privileges || hasTag(privileges, "write") || hasTag(privileges, "write-content") || hasTag(privileges, "all"),
    };
  };
  const isCalendar = (r: DavResponse) => hasTag(tag(r.props, "resourcetype") ?? "", "calendar");

  const start = ctx.config.url;
  const root = multistatus((await dav(ctx, "PROPFIND", start, "0", props)).text);
  if (root[0] && isCalendar(root[0])) return [describe(root[0], start)];

  let home = root[0] ? tag(root[0].props, "calendar-home-set") : undefined;
  if (!home) {
    const principalHref = root[0] ? tag(tag(root[0].props, "current-user-principal") ?? "", "href") : undefined;
    if (!principalHref) throw new ConnectorError("Couldn't find the calendars on this CalDAV server. Use the server's CalDAV address or a calendar URL");
    const principalUrl = abs(decode(principalHref.trim()), start);
    const principal = multistatus((await dav(ctx, "PROPFIND", principalUrl, "0", props)).text);
    home = principal[0] ? tag(principal[0].props, "calendar-home-set") : undefined;
  }
  const homeHref = home ? tag(home, "href") : undefined;
  if (!homeHref) throw new ConnectorError("The CalDAV server didn't say where the calendars are (calendar-home-set)");
  const homeUrl = abs(decode(homeHref.trim()), start);
  const list = multistatus((await dav(ctx, "PROPFIND", homeUrl, "1", props)).text);
  return list.filter((r) => r.ok && isCalendar(r)).map((r) => describe(r, homeUrl));
}

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

async function calendarEvents(ctx: Ctx, url: string, from: Date, to: Date, tz: string | undefined): Promise<DiscoveredEvent[]> {
  const body = `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${icsDate(from)}" end="${icsDate(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const res = await dav(ctx, "REPORT", url, "1", body);
  const out: DiscoveredEvent[] = [];
  for (const r of multistatus(res.text)) {
    const data = tag(r.props, "calendar-data");
    if (!data) continue;
    const href = abs(r.href, url);
    // The event's id is its path on the server, so changes and deletes go to the right place.
    out.push(...eventsFromIcs([decode(data)], { from, to, defaultTimeZone: tz, selfEmail: ctx.config.username.includes("@") ? ctx.config.username : undefined, idFor: () => href }));
  }
  return out;
}

const SINGLE = (externalId: string) => {
  if (externalId.includes("::")) throw new ConnectorError("This is one occurrence of a repeating event. Change or cancel it in your calendar app");
  return externalId;
};

async function put(ctx: Ctx, url: string, ics: string, create: boolean) {
  const res = await ctx.http.request({
    url,
    method: "PUT",
    headers: { authorization: auth(ctx), "content-type": "text/calendar; charset=utf-8", ...(create ? { "if-none-match": "*" } : {}) },
    body: ics,
    signal: ctx.signal,
  });
  // 412 on create: the same submission already made this event.
  if (!res.ok && !(create && res.status === 412)) throw new HttpError(`The CalDAV server answered ${res.status}`, res.status, res.text.slice(0, 300), url);
}

export const caldav: ConnectorDefinition<Config, Secret> = {
  provider: "caldav",
  displayName: "CalDAV",
  description: "Any CalDAV calendar server: iCloud, Fastmail, Nextcloud, Radicale and more. Read, create and change events.",
  category: "calendar",
  logo: "caldav",
  docsUrl: "https://datatracker.ietf.org/doc/html/rfc4791",
  auth: { kind: "basic" },
  configFields: [
    { key: "url", label: "CalDAV address", kind: "url", required: true, placeholder: "https://caldav.icloud.com/", help: "The server's CalDAV address, or one calendar's URL." },
    { key: "username", label: "Username", kind: "text", required: true, placeholder: "you@example.com" },
    { key: "calendarUrls", label: "Only these calendars (optional)", kind: "list", help: "Calendar URLs, separated by commas." },
    { key: "pastDays", label: "Days of history", kind: "number", placeholder: "60" },
    { key: "futureDays", label: "Days ahead", kind: "number", placeholder: "180" },
  ],
  credentialFields: [{ key: "password", label: "Password or app password", kind: "secret", required: true, help: "iCloud and Fastmail need an app-specific password." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["calendar", "calendar_write"],
  requiredPermissions: ["Read and write calendars (app password)"],
  minSyncIntervalSeconds: 300,
  privateNetwork: true,
  async validate(ctx) {
    const cals = await discover(ctx);
    return { ok: true, detail: `${cals.length} calendar${cals.length === 1 ? "" : "s"}` };
  },
  async sync(ctx) {
    const from = new Date(ctx.now.getTime() - ctx.config.pastDays * DAY);
    const to = new Date(ctx.now.getTime() + ctx.config.futureDays * DAY);
    const found = await discover(ctx);
    const wanted = ctx.config.calendarUrls.length ? found.filter((c) => ctx.config.calendarUrls.some((u) => abs(u, ctx.config.url) === c.url)) : found;
    const calendars = [];
    for (const c of wanted.slice(0, 50)) {
      calendars.push({
        externalId: c.url,
        name: c.name,
        color: c.color,
        timeZone: c.timeZone,
        accessRole: c.writable ? ("writer" as const) : ("reader" as const),
        events: await calendarEvents(ctx, c.url, from, to, c.timeZone),
      });
    }
    return { calendars: { window: { from, to }, calendars }, state: { account: ctx.config.username, calendars: calendars.length } };
  },
  calendarActions: {
    async create(ctx, calendarUrl, input) {
      const uid = `cmd-${input.requestId ?? crypto.randomUUID().replace(/-/g, "")}@command`;
      const url = new URL(`${encodeURIComponent(uid)}.ics`, calendarUrl.endsWith("/") ? calendarUrl : `${calendarUrl}/`).toString();
      const ics = buildIcsEvent({ uid, ...input });
      await put(ctx, url, ics, true);
      const [event] = eventsFromIcs([ics], { from: new Date(input.startsAt.getTime() - DAY), to: new Date(input.endsAt.getTime() + DAY), defaultTimeZone: input.timeZone, idFor: () => url });
      if (!event) throw new ConnectorError("The new event couldn't be read back");
      return event;
    },
    async update(ctx, _calendarUrl, eventId, input) {
      const url = SINGLE(eventId);
      const current = await ctx.http.request({ url, headers: { authorization: auth(ctx) }, signal: ctx.signal });
      if (!current.ok) throw new ConnectorError(`The CalDAV server answered ${current.status} when reading the event`);
      // Keep the event's UID so invitations and other clients still recognize it.
      const uid = /\nUID:([^\r\n]+)/.exec(`\n${current.text.replace(/\r/g, "")}`)?.[1]?.trim() ?? url;
      const ics = buildIcsEvent({ uid, ...input });
      await put(ctx, url, ics, false);
      const [event] = eventsFromIcs([ics], { from: new Date(input.startsAt.getTime() - DAY), to: new Date(input.endsAt.getTime() + DAY), defaultTimeZone: input.timeZone, idFor: () => url });
      if (!event) throw new ConnectorError("The changed event couldn't be read back");
      return event;
    },
    async cancel(ctx, _calendarUrl, eventId) {
      const url = SINGLE(eventId);
      const res = await ctx.http.request({ url, method: "DELETE", headers: { authorization: auth(ctx) }, signal: ctx.signal });
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new ConnectorError(`The CalDAV server answered ${res.status} when deleting the event`);
    },
  },
};
