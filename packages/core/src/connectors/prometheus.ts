/**
 * Prometheus-compatible servers (Prometheus, VictoriaMetrics, Thanos, Mimir):
 * PromQL queries you choose become metrics on dashboards, and firing alerts
 * become issues on the server's resource. Also the Prometheus text format
 * parser that Uptime Kuma's /metrics uses.
 */
import { z } from "zod";
import { slugify } from "../util";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredIncident, type DiscoveredMetric } from "../connectors";
import { HttpError } from "../safe-fetch";


/* Text exposition format ------------------------------------------------------------- */

export type Sample = { name: string; labels: Record<string, string>; value: number };

/** Parse the Prometheus text format: `name{label="value"} 1.5 [timestamp]`. */
export function parsePrometheusText(text: string): Sample[] {
  const out: Sample[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(.*)\})?\s+([^\s]+)(?:\s+-?\d+)?$/.exec(line);
    if (!m) continue;
    const labels: Record<string, string> = {};
    const body = m[3] ?? "";
    const re = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;
    let lm: RegExpExecArray | null;
    while ((lm = re.exec(body))) labels[lm[1]!] = lm[2]!.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    const value = m[4] === "+Inf" ? Infinity : m[4] === "-Inf" ? -Infinity : Number(m[4]);
    if (!Number.isNaN(value)) out.push({ name: m[1]!, labels, value });
  }
  return out;
}

/* Prometheus HTTP API ------------------------------------------------------------------ */

const UNITS = ["count", "percent", "bytes", "duration_ms", "currency", "tokens"] as const;

const config = z.object({
  baseUrl: z.string().url(),
  /** One query per line: `Name | unit | PromQL`. Unit: count, percent, bytes, duration_ms. */
  queries: z.string().max(10_000).default(""),
  insecureTls: z.coerce.boolean().default(false),
});
const secret = z.object({ token: z.string().optional(), username: z.string().optional(), password: z.string().optional() });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

export function parseQueries(text: string): { label: string; unit: (typeof UNITS)[number]; expr: string; key: string }[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .slice(0, 30)
    .flatMap((l) => {
      const [label, unit, ...rest] = l.split("|").map((x) => x.trim());
      const expr = rest.join("|").trim();
      if (!label || !expr) return [];
      const u = (UNITS as readonly string[]).includes(unit ?? "") ? (unit as (typeof UNITS)[number]) : "count";
      return [{ label: label.slice(0, 80), unit: u, expr, key: `custom:last:${slugify(label).slice(0, 50)}` }];
    });
}

const authHeaders = (ctx: Ctx): Record<string, string> =>
  ctx.secret.token ? { authorization: `Bearer ${ctx.secret.token}` } : ctx.secret.username ? { authorization: `Basic ${Buffer.from(`${ctx.secret.username}:${ctx.secret.password ?? ""}`).toString("base64")}` } : {};

type PromResult = { status: string; data?: { resultType?: string; result?: { metric?: Record<string, string>; value?: [number, string]; values?: [number, string][] }[] }; error?: string };

async function prom(ctx: Ctx, path: string): Promise<PromResult> {
  try {
    const body = await ctx.http.json<PromResult>({ url: `${ctx.config.baseUrl.replace(/\/+$/, "")}${path}`, headers: authHeaders(ctx), signal: ctx.signal, timeoutMs: 30_000 });
    if (body.status !== "success") throw new ConnectorError(`Prometheus: ${String(body.error ?? "query failed").slice(0, 200)}`);
    return body;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new ConnectorError("Prometheus refused the credentials");
    throw e;
  }
}

export const prometheus: ConnectorDefinition<Config, Secret> = {
  provider: "prometheus",
  displayName: "Prometheus",
  description: "Your PromQL queries as dashboard metrics, and firing alerts as issues. Works with Prometheus-compatible servers.",
  category: "monitoring",
  logo: "prometheus",
  docsUrl: "https://prometheus.io/docs/prometheus/latest/querying/api/",
  auth: { kind: "token" },
  configFields: [
    { key: "baseUrl", label: "Server address", kind: "url", required: true, placeholder: "http://prometheus:9090" },
    {
      key: "queries",
      label: "Queries",
      kind: "textarea",
      placeholder: "CPU busy | percent | 100 * (1 - avg(rate(node_cpu_seconds_total{mode=\"idle\"}[5m])))\nRequests per second | count | sum(rate(http_requests_total[5m]))",
      help: "One per line: Name | unit | PromQL. Units: count, percent, bytes, duration_ms.",
    },
    { key: "insecureTls", label: "Accept a self-signed certificate", kind: "boolean" },
  ],
  credentialFields: [
    { key: "token", label: "Bearer token (optional)", kind: "secret" },
    { key: "username", label: "Username (optional)", kind: "secret" },
    { key: "password", label: "Password (optional)", kind: "secret" },
  ],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["resources", "health", "metrics"],
  requiredPermissions: ["Read access to the query API"],
  minSyncIntervalSeconds: 120,
  privateNetwork: true,
  network: (c) => ({ tls: { rejectUnauthorized: !c.insecureTls } }),
  appUrl: (c) => c.baseUrl,
  async sync(ctx) {
    const queries = parseQueries(ctx.config.queries);
    const today = ctx.now.toISOString().slice(0, 10);
    const metrics: DiscoveredMetric[] = [];
    const sum = (r: PromResult) => (r.data?.result ?? []).reduce((n, x) => n + (Number(x.value?.[1]) || 0), 0);
    for (const q of queries) {
      const now = await prom(ctx, `/api/v1/query?query=${encodeURIComponent(q.expr)}`);
      const points = [{ day: today, value: sum(now) }];
      if (!ctx.lastSyncAt) {
        // First sync: one value per day for the last 30 days, so charts aren't empty.
        const end = Math.floor(ctx.now.getTime() / 1000);
        const range = await prom(ctx, `/api/v1/query_range?query=${encodeURIComponent(q.expr)}&start=${end - 30 * 86_400}&end=${end}&step=86400`).catch(() => null);
        const perDay = new Map<string, number>();
        for (const series of range?.data?.result ?? []) for (const [t, v] of series.values ?? []) {
          const d = new Date(t * 1000).toISOString().slice(0, 10);
          perDay.set(d, (perDay.get(d) ?? 0) + (Number(v) || 0));
        }
        for (const [day, value] of perDay) if (day !== today) points.push({ day, value });
      }
      metrics.push({ key: q.key, label: q.label, unit: q.unit, points });
    }
    const alerts = await prom(ctx, "/api/v1/alerts").catch(() => null);
    const firing = ((alerts?.data as unknown as { alerts?: { labels?: Record<string, string>; annotations?: Record<string, string>; state?: string; activeAt?: string }[] })?.alerts ?? []).filter((a) => a.state === "firing");
    const externalId = "prometheus:server";
    const incidents: DiscoveredIncident[] = firing.slice(0, 50).map((a) => ({
      resourceExternalId: externalId,
      externalId: `alert:${a.labels?.alertname ?? "alert"}:${JSON.stringify(a.labels ?? {}).slice(0, 200)}`,
      title: a.annotations?.summary || a.labels?.alertname || "Alert firing",
      severity: /critical|page/i.test(a.labels?.severity ?? "") ? "critical" : /info/i.test(a.labels?.severity ?? "") ? "info" : "warning",
      startedAt: a.activeAt ? new Date(a.activeAt) : ctx.now,
    }));
    return {
      resources: [{ externalId, type: "service", displayName: `Prometheus (${new URL(ctx.config.baseUrl).host})`, url: ctx.config.baseUrl, metadata: { prometheus: { queries: queries.length, firingAlerts: firing.length } } }],
      checks: [{ resourceExternalId: externalId, checkedAt: ctx.now, ok: true }],
      incidents,
      metrics,
      state: { queries: queries.length, firingAlerts: firing.length },
    };
  },
};

