/**
 * Plausible Analytics (Cloud or self-hosted): visitors, page views and visits
 * per day for one site, through the Stats API (v2, falling back to v1).
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition } from "../connectors";
import { HttpError } from "../safe-fetch";

const DAY = 86_400_000;

const config = z.object({
  baseUrl: z.string().url().default("https://plausible.io"),
  siteId: z.string().trim().min(1).max(200),
  backfillDays: z.coerce.number().int().min(7).max(365).default(90),
});
const secret = z.object({ apiKey: z.string().min(10) });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

const base = (ctx: Ctx) => ctx.config.baseUrl.replace(/\/+$/, "");

async function v2(ctx: Ctx, from: string, to: string) {
  const res = await ctx.http.request({
    url: `${base(ctx)}/api/v2/query`,
    method: "POST",
    json: { site_id: ctx.config.siteId, metrics: ["visitors", "pageviews", "visits"], date_range: [from, to], dimensions: ["time:day"] },
    headers: { authorization: `Bearer ${ctx.secret.apiKey}`, accept: "application/json" },
    signal: ctx.signal,
  });
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new ConnectorError("Plausible rejected the API key, or it can't read this site");
  if (!res.ok) throw new HttpError(`Plausible answered ${res.status}`, res.status, res.text.slice(0, 300), `${base(ctx)}/api/v2/query`);
  const body = res.json<{ results?: { metrics: number[]; dimensions: string[] }[] }>();
  return (body.results ?? []).map((r) => ({ day: String(r.dimensions[0]).slice(0, 10), visitors: r.metrics[0] ?? 0, pageviews: r.metrics[1] ?? 0, visits: r.metrics[2] ?? 0 }));
}

async function v1(ctx: Ctx, from: string, to: string) {
  const qs = new URLSearchParams({ site_id: ctx.config.siteId, period: "custom", date: `${from},${to}`, metrics: "visitors,pageviews,visits" });
  const body = await ctx.http.json<{ results?: { date: string; visitors?: number; pageviews?: number; visits?: number }[] }>({
    url: `${base(ctx)}/api/v1/stats/timeseries?${qs}`,
    headers: { authorization: `Bearer ${ctx.secret.apiKey}` },
    signal: ctx.signal,
  });
  return (body.results ?? []).map((r) => ({ day: r.date.slice(0, 10), visitors: r.visitors ?? 0, pageviews: r.pageviews ?? 0, visits: r.visits ?? 0 }));
}

export const plausible: ConnectorDefinition<Config, Secret> = {
  provider: "plausible",
  displayName: "Plausible Analytics",
  description: "Visitors, page views and visits per day for one website.",
  category: "analytics",
  logo: "plausible",
  docsUrl: "https://plausible.io/docs/stats-api",
  auth: { kind: "api_key" },
  configFields: [
    { key: "siteId", label: "Site", kind: "text", required: true, placeholder: "example.com" },
    { key: "baseUrl", label: "Plausible address", kind: "url", placeholder: "https://plausible.io", help: "Change it for a self-hosted Plausible." },
    { key: "backfillDays", label: "Days of history on the first sync", kind: "number", placeholder: "90" },
  ],
  credentialFields: [{ key: "apiKey", label: "API key", kind: "secret", required: true, help: "Plausible → Account settings → API keys (Stats API)." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["metrics"],
  requiredPermissions: ["Stats API key"],
  minSyncIntervalSeconds: 900,
  privateNetwork: true,
  appUrl: (c) => `${c.baseUrl.replace(/\/+$/, "")}/${encodeURIComponent(c.siteId)}`,
  async sync(ctx) {
    const today = ctx.now.toISOString().slice(0, 10);
    const fromDate = ctx.lastSyncAt ? new Date(Math.max(ctx.now.getTime() - (ctx.config.backfillDays - 1) * DAY, ctx.lastSyncAt.getTime() - 2 * DAY)) : new Date(ctx.now.getTime() - (ctx.config.backfillDays - 1) * DAY);
    const from = fromDate.toISOString().slice(0, 10);
    const rows = (await v2(ctx, from, today)) ?? (await v1(ctx, from, today));
    // Days in the range with no row had no visitors: Plausible leaves them out.
    const byDay = new Map(rows.map((r) => [r.day, r]));
    const days: string[] = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${today}T00:00:00Z`); t += DAY) days.push(new Date(t).toISOString().slice(0, 10));
    const series = (k: "visitors" | "pageviews" | "visits") => days.map((day) => ({ day, value: byDay.get(day)?.[k] ?? 0 }));
    return {
      metrics: [
        { key: "visitors", points: series("visitors") },
        { key: "pageviews", points: series("pageviews") },
        { key: "sessions", points: series("visits") },
      ],
      state: { site: ctx.config.siteId, fetchedFrom: from },
    };
  },
};
