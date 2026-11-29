/**
 * Uptime Kuma, through its Prometheus endpoint (/metrics, with an API key
 * from Settings → API Keys). Every monitor becomes a monitor resource with
 * its current status and response time as an availability check; down
 * monitors and bad certificates become issues. Monitor administration stays
 * in Uptime Kuma.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorDefinition, type DiscoveredCheck, type DiscoveredIncident, type DiscoveredResource } from "../connectors";
import { parsePrometheusText } from "./prometheus";

const DAY = 86_400_000;

const config = z.object({ baseUrl: z.string().url(), insecureTls: z.coerce.boolean().default(false) });
const secret = z.object({ apiKey: z.string().min(1) });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;

/** 1 up, 0 down, 2 pending, 3 maintenance. */
const STATUS: Record<number, string> = { 0: "down", 1: "up", 2: "pending", 3: "maintenance" };

export const uptimeKuma: ConnectorDefinition<Config, Secret> = {
  provider: "uptime-kuma",
  displayName: "Uptime Kuma",
  description: "Every monitor's status and response time as uptime, down monitors and certificate problems as issues.",
  category: "monitoring",
  logo: "uptime-kuma",
  docsUrl: "https://github.com/louislam/uptime-kuma/wiki/API-Keys",
  auth: { kind: "api_key" },
  configFields: [
    { key: "baseUrl", label: "Uptime Kuma address", kind: "url", required: true, placeholder: "http://uptime-kuma:3001" },
    { key: "insecureTls", label: "Accept a self-signed certificate", kind: "boolean" },
  ],
  credentialFields: [{ key: "apiKey", label: "API key", kind: "secret", required: true, help: "Uptime Kuma → Settings → API Keys." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["resources", "health"],
  requiredPermissions: ["An API key (it can only read /metrics)"],
  minSyncIntervalSeconds: 60,
  privateNetwork: true,
  network: (c) => ({ tls: { rejectUnauthorized: !c.insecureTls } }),
  appUrl: (c) => `${c.baseUrl.replace(/\/+$/, "")}/dashboard`,
  async sync(ctx) {
    const res = await ctx.http.request({
      url: `${ctx.config.baseUrl.replace(/\/+$/, "")}/metrics`,
      // Uptime Kuma takes the key as the password of HTTP basic auth.
      headers: { authorization: `Basic ${Buffer.from(`:${ctx.secret.apiKey}`).toString("base64")}`, accept: "text/plain" },
      signal: ctx.signal,
    });
    if (res.status === 401 || res.status === 403) throw new ConnectorError("Uptime Kuma rejected the API key");
    if (!res.ok) throw new ConnectorError(`Uptime Kuma answered ${res.status} for /metrics`);
    const samples = parsePrometheusText(res.text).filter((s) => s.name.startsWith("monitor_"));
    if (!samples.length && !/monitor_/.test(res.text)) throw new ConnectorError("No monitor metrics found at /metrics. Is this an Uptime Kuma address?");
    const monitors = new Map<string, { labels: Record<string, string>; status?: number; responseMs?: number; certDays?: number; certValid?: number }>();
    for (const s of samples) {
      const id = s.labels.monitor_id || s.labels.monitor_name;
      if (!id) continue;
      const m = monitors.get(id) ?? { labels: s.labels };
      if (s.name === "monitor_status") m.status = s.value;
      else if (s.name === "monitor_response_time") m.responseMs = s.value;
      else if (s.name === "monitor_cert_days_remaining") m.certDays = s.value;
      else if (s.name === "monitor_cert_is_valid") m.certValid = s.value;
      monitors.set(id, m);
    }
    const resources: DiscoveredResource[] = [];
    const checks: DiscoveredCheck[] = [];
    const incidents: DiscoveredIncident[] = [];
    for (const [id, m] of monitors) {
      const externalId = `kuma:${id}`;
      const name = m.labels.monitor_name || `Monitor ${id}`;
      const url = /^https?:\/\//i.test(m.labels.monitor_url ?? "") ? m.labels.monitor_url : undefined;
      resources.push({
        externalId,
        type: "monitor",
        displayName: name,
        url,
        expiresAt: typeof m.certDays === "number" && m.certDays > 0 && m.certDays < 3650 ? new Date(ctx.now.getTime() + m.certDays * DAY) : undefined,
        metadata: {
          uptimeKuma: {
            monitorType: m.labels.monitor_type ?? null,
            hostname: m.labels.monitor_hostname && m.labels.monitor_hostname !== "null" ? m.labels.monitor_hostname : null,
            status: STATUS[m.status ?? -1] ?? "unknown",
            responseMs: m.responseMs ?? null,
            certDaysRemaining: m.certDays ?? null,
          },
        },
      });
      // Pending and maintenance say nothing about availability; they're not recorded as checks.
      if (m.status === 0 || m.status === 1) checks.push({ resourceExternalId: externalId, checkedAt: ctx.now, ok: m.status === 1, latencyMs: m.responseMs !== undefined && m.responseMs >= 0 ? Math.round(m.responseMs) : undefined });
      if (m.status === 0) incidents.push({ resourceExternalId: externalId, externalId: "down", title: `${name} is down`, severity: "critical", startedAt: ctx.now });
      if (m.certValid === 0) incidents.push({ resourceExternalId: externalId, externalId: "cert-invalid", title: `${name}: certificate is not valid`, severity: "warning", startedAt: ctx.now });
      else if (typeof m.certDays === "number" && m.certDays >= 0 && m.certDays <= 14) incidents.push({ resourceExternalId: externalId, externalId: "cert-expiring", title: `${name}: certificate expires in ${Math.floor(m.certDays)} days`, severity: "warning", startedAt: ctx.now });
    }
    const down = [...monitors.values()].filter((m) => m.status === 0).length;
    return { resources, checks, incidents, state: { monitors: monitors.size, down } };
  },
};
