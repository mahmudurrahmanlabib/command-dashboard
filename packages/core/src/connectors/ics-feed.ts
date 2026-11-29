/**
 * A read-only iCalendar feed: the "secret address in iCal format" of a
 * Google, Outlook or Apple calendar, a Nextcloud share, a team holiday
 * calendar. The URL usually carries a private token, so it's stored as a
 * credential (encrypted, never shown again), not as a setting.
 */
import { z } from "zod";
import { eventsFromIcs, icsCalendarInfo, parseIcs } from "../calendar-ics";
import { ConnectorError, type ConnectorDefinition } from "../connectors";
import { isValidTimeZone } from "../tz";

const DAY = 86_400_000;

const config = z.object({
  timeZone: z
    .string()
    .trim()
    .optional()
    .refine((tz) => !tz || isValidTimeZone(tz), "Unknown time zone"),
  pastDays: z.coerce.number().int().min(1).max(365).default(60),
  futureDays: z.coerce.number().int().min(7).max(730).default(180),
});
const secret = z.object({
  url: z
    .string()
    .trim()
    .transform((u) => u.replace(/^webcals?:\/\//i, "https://"))
    .pipe(z.string().url().refine((u) => /^https?:\/\//i.test(u), "Use an https:// or webcal:// address")),
  username: z.string().optional(),
  password: z.string().optional(),
});
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;

export const icsFeed: ConnectorDefinition<Config, Secret> = {
  provider: "ics-feed",
  displayName: "Calendar feed (ICS)",
  description: "Any calendar's iCal address (Google, Outlook, Apple, Nextcloud). Read-only.",
  category: "calendar",
  logo: "ics",
  docsUrl: "https://support.google.com/calendar/answer/37648",
  auth: { kind: "token" },
  configFields: [
    { key: "timeZone", label: "Time zone for floating times (optional)", kind: "text", placeholder: "Asia/Dhaka" },
    { key: "pastDays", label: "Days of history", kind: "number", placeholder: "60" },
    { key: "futureDays", label: "Days ahead", kind: "number", placeholder: "180" },
  ],
  credentialFields: [
    { key: "url", label: "Feed address", kind: "secret", required: true, help: "The secret iCal address. webcal:// works too." },
    { key: "username", label: "Username (optional)", kind: "secret" },
    { key: "password", label: "Password (optional)", kind: "secret" },
  ],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["calendar"],
  requiredPermissions: ["A private iCal address"],
  minSyncIntervalSeconds: 600,
  privateNetwork: true,
  async sync(ctx) {
    const res = await ctx.http.request({
      url: ctx.secret.url,
      headers: {
        accept: "text/calendar, text/plain;q=0.8, */*;q=0.5",
        ...(ctx.secret.username && ctx.secret.password ? { authorization: `Basic ${Buffer.from(`${ctx.secret.username}:${ctx.secret.password}`).toString("base64")}` } : {}),
      },
      timeoutMs: 30_000,
      maxBytes: 20_000_000,
      signal: ctx.signal,
    });
    if (res.status === 401 || res.status === 403) throw new ConnectorError(`The feed refused access (${res.status}). Check the address or the password`);
    if (res.status === 404) throw new ConnectorError("The feed address wasn't found (404). It may have been reset; copy the new address");
    if (!res.ok) throw new ConnectorError(`The feed answered ${res.status}`);
    if (!/BEGIN:VCALENDAR/i.test(res.text)) throw new ConnectorError("That address didn't return an iCalendar file");
    const from = new Date(ctx.now.getTime() - ctx.config.pastDays * DAY);
    const to = new Date(ctx.now.getTime() + ctx.config.futureDays * DAY);
    const info = icsCalendarInfo(parseIcs(res.text));
    const events = eventsFromIcs([res.text], { from, to, defaultTimeZone: ctx.config.timeZone || info.timeZone });
    return {
      calendars: {
        window: { from, to },
        calendars: [{ externalId: "feed", kind: "feed", name: info.name ?? ctx.connectionName, description: info.description, color: info.color, timeZone: ctx.config.timeZone || info.timeZone, accessRole: "reader", events }],
      },
      state: { calendars: 1, events: events.length },
    };
  },
};
