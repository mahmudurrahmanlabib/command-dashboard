/**
 * Self-hosted infrastructure: Grafana (dashboards to open, firing alerts),
 * Portainer (environments and containers), Proxmox VE (nodes, VMs, LXC
 * containers, load), Pi-hole (DNS queries and blocking) and the Docker
 * Engine API (containers). Each one reports facts and links back to its own
 * app for anything beyond an overview.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredCheck, type DiscoveredIncident, type DiscoveredMetric, type DiscoveredResource } from "../connectors";
import { HttpError } from "../safe-fetch";

const tlsFlag = z.coerce.boolean().default(false);
const trim = (u: string) => u.replace(/\/+$/, "");
const today = (d: Date) => d.toISOString().slice(0, 10);

function authError(e: unknown, label: string): never {
  if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new ConnectorError(`${label} rejected the credentials`);
  throw e;
}

/* Grafana ------------------------------------------------------------------------------- */

const grafanaConfig = z.object({ baseUrl: z.string().url(), insecureTls: tlsFlag, dashboardLimit: z.coerce.number().int().min(0).max(200).default(50) });
const grafanaSecret = z.object({ token: z.string().min(10) });
type GrafanaCtx = ConnectorContext<z.infer<typeof grafanaConfig>, z.infer<typeof grafanaSecret>>;

async function grafanaGet<T>(ctx: GrafanaCtx, path: string): Promise<T> {
  return ctx.http.json<T>({ url: `${trim(ctx.config.baseUrl)}${path}`, headers: { authorization: `Bearer ${ctx.secret.token}` }, signal: ctx.signal }).catch((e) => authError(e, "Grafana"));
}

export const grafana: ConnectorDefinition<z.infer<typeof grafanaConfig>, z.infer<typeof grafanaSecret>> = {
  provider: "grafana",
  displayName: "Grafana",
  description: "Grafana's health, its dashboards as links to open, and firing alerts as issues.",
  category: "monitoring",
  logo: "grafana",
  docsUrl: "https://grafana.com/docs/grafana/latest/administration/service-accounts/",
  auth: { kind: "token" },
  configFields: [
    { key: "baseUrl", label: "Grafana address", kind: "url", required: true, placeholder: "https://grafana.example.com" },
    { key: "dashboardLimit", label: "Dashboards to list", kind: "number", placeholder: "50" },
    { key: "insecureTls", label: "Accept a self-signed certificate", kind: "boolean" },
  ],
  credentialFields: [{ key: "token", label: "Service account token", kind: "secret", required: true, help: "A Viewer service account is enough." }],
  configSchema: grafanaConfig,
  secretSchema: grafanaSecret,
  capabilities: ["resources", "health"],
  requiredPermissions: ["Service account with the Viewer role"],
  minSyncIntervalSeconds: 120,
  privateNetwork: true,
  network: (c) => ({ tls: { rejectUnauthorized: !c.insecureTls } }),
  appUrl: (c) => c.baseUrl,
  async sync(ctx) {
    const started = Date.now();
    const health = await grafanaGet<{ database?: string; version?: string }>(ctx, "/api/health");
    const latencyMs = Date.now() - started;
    const dashboards = ctx.config.dashboardLimit ? await grafanaGet<{ uid: string; title: string; url: string; folderTitle?: string; tags?: string[] }[]>(ctx, `/api/search?type=dash-db&limit=${ctx.config.dashboardLimit}`) : [];
    const alerts = await grafanaGet<{ data?: { alerts?: { labels?: Record<string, string>; annotations?: Record<string, string>; state?: string; activeAt?: string }[] } }>(ctx, "/api/prometheus/grafana/api/v1/alerts").catch(() => ({ data: { alerts: [] } }));
    const serverId = "grafana:server";
    const firing = (alerts.data?.alerts ?? []).filter((a) => a.state === "firing" || a.state === "Alerting");
    const resources: DiscoveredResource[] = [
      { externalId: serverId, type: "service", displayName: `Grafana (${new URL(ctx.config.baseUrl).host})`, url: ctx.config.baseUrl, metadata: { grafana: { version: health.version ?? null, database: health.database ?? null, dashboards: dashboards.length, firingAlerts: firing.length } } },
      ...dashboards.map((d) => ({ externalId: `dashboard:${d.uid}`, type: "url" as const, displayName: d.title, url: `${trim(ctx.config.baseUrl)}${d.url}`, description: d.folderTitle ? `Grafana dashboard in ${d.folderTitle}` : "Grafana dashboard", metadata: { grafana: { uid: d.uid, folder: d.folderTitle ?? null, tags: d.tags ?? [] } } })),
    ];
    const incidents: DiscoveredIncident[] = firing.slice(0, 50).map((a) => ({
      resourceExternalId: serverId,
      externalId: `alert:${a.labels?.alertname ?? "alert"}:${a.labels?.grafana_folder ?? ""}:${JSON.stringify(a.labels ?? {}).slice(0, 150)}`,
      title: a.annotations?.summary || a.labels?.alertname || "Grafana alert",
      severity: /critical/i.test(a.labels?.severity ?? "") ? "critical" : "warning",
      startedAt: a.activeAt ? new Date(a.activeAt) : ctx.now,
    }));
    return { resources, checks: [{ resourceExternalId: serverId, checkedAt: ctx.now, ok: health.database === "ok" || health.database === undefined, latencyMs }], incidents, state: { version: health.version ?? null, dashboards: dashboards.length, firingAlerts: firing.length } };
  },
};

/* Portainer ------------------------------------------------------------------------------ */

const portainerConfig = z.object({ baseUrl: z.string().url(), insecureTls: tlsFlag, includeStopped: z.coerce.boolean().default(true) });
const portainerSecret = z.object({ apiKey: z.string().min(10) });
type PortainerCtx = ConnectorContext<z.infer<typeof portainerConfig>, z.infer<typeof portainerSecret>>;

type PEndpoint = { Id: number; Name: string; Type: number; Status: number; URL?: string; Snapshots?: { RunningContainerCount?: number; StoppedContainerCount?: number; UnhealthyContainerCount?: number; DockerVersion?: string }[] };
type PContainer = { Id: string; Names?: string[]; Image?: string; State?: string; Status?: string; Labels?: Record<string, string> };

async function portainerGet<T>(ctx: PortainerCtx, path: string): Promise<T> {
  return ctx.http.json<T>({ url: `${trim(ctx.config.baseUrl)}${path}`, headers: { "x-api-key": ctx.secret.apiKey }, signal: ctx.signal, timeoutMs: 30_000 }).catch((e) => authError(e, "Portainer"));
}

function containerResource(c: PContainer, host: string, prefix: string): DiscoveredResource {
  const name = (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, "");
  const labels = c.Labels ?? {};
  return {
    externalId: `${prefix}${labels["com.docker.compose.project"] && labels["com.docker.compose.service"] ? `${labels["com.docker.compose.project"]}/${labels["com.docker.compose.service"]}` : name}`,
    type: "container",
    displayName: name,
    description: c.Status,
    metadata: { docker: { host, image: c.Image ?? null, state: c.State ?? null, composeProject: labels["com.docker.compose.project"] ?? null, labels: Object.fromEntries(Object.entries(labels).slice(0, 60)) } },
  };
}

export const portainer: ConnectorDefinition<z.infer<typeof portainerConfig>, z.infer<typeof portainerSecret>> = {
  provider: "portainer",
  displayName: "Portainer",
  description: "Docker environments and their containers, with state and Compose project, from Portainer.",
  category: "infrastructure",
  logo: "portainer",
  docsUrl: "https://docs.portainer.io/api/access",
  auth: { kind: "api_key" },
  configFields: [
    { key: "baseUrl", label: "Portainer address", kind: "url", required: true, placeholder: "https://portainer.example.com" },
    { key: "includeStopped", label: "Include stopped containers", kind: "boolean" },
    { key: "insecureTls", label: "Accept a self-signed certificate", kind: "boolean" },
  ],
  credentialFields: [{ key: "apiKey", label: "Access token", kind: "secret", required: true, help: "Portainer → My account → Access tokens." }],
  configSchema: portainerConfig,
  secretSchema: portainerSecret,
  capabilities: ["resources", "health"],
  requiredPermissions: ["An access token of a user who can see the environments"],
  minSyncIntervalSeconds: 300,
  privateNetwork: true,
  network: (c) => ({ tls: { rejectUnauthorized: !c.insecureTls } }),
  appUrl: (c) => c.baseUrl,
  async sync(ctx) {
    const endpoints = await portainerGet<PEndpoint[]>(ctx, "/api/endpoints");
    const resources: DiscoveredResource[] = [];
    const checks: DiscoveredCheck[] = [];
    const incidents: DiscoveredIncident[] = [];
    for (const ep of endpoints.slice(0, 50)) {
      const epId = `endpoint:${ep.Id}`;
      const snap = ep.Snapshots?.[0];
      resources.push({ externalId: epId, type: "server", displayName: ep.Name, metadata: { portainer: { endpointId: ep.Id, status: ep.Status === 1 ? "up" : "down", running: snap?.RunningContainerCount ?? null, stopped: snap?.StoppedContainerCount ?? null, unhealthy: snap?.UnhealthyContainerCount ?? null, dockerVersion: snap?.DockerVersion ?? null } } });
      checks.push({ resourceExternalId: epId, checkedAt: ctx.now, ok: ep.Status === 1 });
      if (ep.Status !== 1) incidents.push({ resourceExternalId: epId, externalId: "down", title: `Portainer environment ${ep.Name} is unreachable`, severity: "critical", startedAt: ctx.now });
      if (ep.Status !== 1 || (ep.Type !== 1 && ep.Type !== 2)) continue;
      const containers = await portainerGet<PContainer[]>(ctx, `/api/endpoints/${ep.Id}/docker/containers/json?all=${ctx.config.includeStopped ? 1 : 0}`).catch(() => [] as PContainer[]);
      for (const c of containers.slice(0, 500)) resources.push(containerResource(c, ep.Name, `ep${ep.Id}:`));
    }
    return { resources, checks, incidents, state: { environments: endpoints.length } };
  },
};

/* Proxmox VE ---------------------------------------------------------------------------- */

const proxmoxConfig = z.object({ baseUrl: z.string().url(), tokenId: z.string().trim().regex(/^[^!\s]+![^\s]+$/, "Looks like user@realm!tokenname"), insecureTls: tlsFlag });
const proxmoxSecret = z.object({ tokenSecret: z.string().min(10) });
type PCtx = ConnectorContext<z.infer<typeof proxmoxConfig>, z.infer<typeof proxmoxSecret>>;

type PveResource = { id: string; type: string; name?: string; node?: string; status?: string; maxcpu?: number; cpu?: number; maxmem?: number; mem?: number; maxdisk?: number; disk?: number; uptime?: number; template?: number; vmid?: number };

export const proxmox: ConnectorDefinition<z.infer<typeof proxmoxConfig>, z.infer<typeof proxmoxSecret>> = {
  provider: "proxmox",
  displayName: "Proxmox VE",
  description: "Nodes, virtual machines and LXC containers with their state, plus cluster CPU and memory use.",
  category: "infrastructure",
  logo: "proxmox",
  docsUrl: "https://pve.proxmox.com/wiki/Proxmox_VE_API#API_Tokens",
  auth: { kind: "token" },
  configFields: [
    { key: "baseUrl", label: "Proxmox address", kind: "url", required: true, placeholder: "https://pve.lan:8006" },
    { key: "tokenId", label: "API token id", kind: "text", required: true, placeholder: "command@pve!dashboard" },
    { key: "insecureTls", label: "Accept a self-signed certificate", kind: "boolean", help: "Proxmox ships with a self-signed certificate." },
  ],
  credentialFields: [{ key: "tokenSecret", label: "API token secret", kind: "secret", required: true, help: "Give the token the PVEAuditor role." }],
  configSchema: proxmoxConfig,
  secretSchema: proxmoxSecret,
  capabilities: ["resources", "health", "metrics"],
  requiredPermissions: ["PVEAuditor (read-only)"],
  minSyncIntervalSeconds: 120,
  privateNetwork: true,
  network: (c) => ({ tls: { rejectUnauthorized: !c.insecureTls } }),
  appUrl: (c) => c.baseUrl,
  async sync(ctx: PCtx) {
    const body = await ctx.http
      .json<{ data?: PveResource[] }>({ url: `${trim(ctx.config.baseUrl)}/api2/json/cluster/resources`, headers: { authorization: `PVEAPIToken=${ctx.config.tokenId}=${ctx.secret.tokenSecret}` }, signal: ctx.signal })
      .catch((e) => authError(e, "Proxmox"));
    const items = body.data ?? [];
    const resources: DiscoveredResource[] = [];
    const checks: DiscoveredCheck[] = [];
    const incidents: DiscoveredIncident[] = [];
    let cpu = 0;
    let maxcpu = 0;
    let mem = 0;
    let maxmem = 0;
    for (const r of items) {
      if (r.type === "node") {
        const ok = r.status === "online";
        resources.push({ externalId: r.id, type: "server", displayName: r.node ?? r.name ?? r.id, metadata: { proxmox: { kind: "node", status: r.status ?? null, cpu: r.cpu ?? null, maxcpu: r.maxcpu ?? null, mem: r.mem ?? null, maxmem: r.maxmem ?? null, uptime: r.uptime ?? null } } });
        checks.push({ resourceExternalId: r.id, checkedAt: ctx.now, ok });
        if (!ok) incidents.push({ resourceExternalId: r.id, externalId: "offline", title: `Proxmox node ${r.node ?? r.id} is offline`, severity: "critical", startedAt: ctx.now });
        if (ok) {
          cpu += (r.cpu ?? 0) * (r.maxcpu ?? 0);
          maxcpu += r.maxcpu ?? 0;
          mem += r.mem ?? 0;
          maxmem += r.maxmem ?? 0;
        }
      } else if ((r.type === "qemu" || r.type === "lxc") && !r.template) {
        resources.push({ externalId: r.id, type: r.type === "lxc" ? "container" : "server", displayName: r.name ?? r.id, description: `${r.type === "lxc" ? "LXC container" : "VM"} ${r.vmid ?? ""} on ${r.node ?? "?"}`.trim(), metadata: { proxmox: { kind: r.type, node: r.node ?? null, vmid: r.vmid ?? null, status: r.status ?? null, maxmem: r.maxmem ?? null, maxdisk: r.maxdisk ?? null } } });
      }
    }
    const metrics: DiscoveredMetric[] = [];
    if (maxcpu) metrics.push({ key: "cpu_usage", points: [{ day: today(ctx.now), value: Math.round((cpu / maxcpu) * 1000) / 10 }] });
    if (maxmem) metrics.push({ key: "memory_usage", points: [{ day: today(ctx.now), value: Math.round((mem / maxmem) * 1000) / 10 }] });
    return { resources, checks, incidents, metrics, state: { nodes: items.filter((i) => i.type === "node").length, guests: items.filter((i) => i.type === "qemu" || i.type === "lxc").length } };
  },
};

/* Pi-hole ------------------------------------------------------------------------------- */

const piholeConfig = z.object({ baseUrl: z.string().url(), insecureTls: tlsFlag });
const piholeSecret = z.object({ password: z.string().min(1) });
type PiCtx = ConnectorContext<z.infer<typeof piholeConfig>, z.infer<typeof piholeSecret>>;

async function piholeStats(ctx: PiCtx): Promise<{ total: number; blocked: number; enabled: boolean | null; version: string }> {
  const base = trim(ctx.config.baseUrl);
  // Pi-hole v6: sign in for a session, read the summary, sign out so sessions don't pile up.
  const auth = await ctx.http.request({ url: `${base}/api/auth`, method: "POST", json: { password: ctx.secret.password }, signal: ctx.signal, retries: 0 });
  if (auth.status !== 404) {
    if (auth.status === 401) throw new ConnectorError("Pi-hole rejected the password (use an app password if two-factor is on)");
    if (!auth.ok) throw new ConnectorError(`Pi-hole answered ${auth.status} when signing in`);
    const sid = auth.json<{ session?: { sid?: string } }>().session?.sid ?? "";
    try {
      const s = await ctx.http.json<{ queries?: { total?: number; blocked?: number } }>({ url: `${base}/api/stats/summary`, headers: { "x-ftl-sid": sid }, signal: ctx.signal });
      const blocking = await ctx.http.json<{ blocking?: string }>({ url: `${base}/api/dns/blocking`, headers: { "x-ftl-sid": sid }, signal: ctx.signal }).catch(() => ({ blocking: undefined }));
      return { total: s.queries?.total ?? 0, blocked: s.queries?.blocked ?? 0, enabled: blocking.blocking ? blocking.blocking === "enabled" : null, version: "6" };
    } finally {
      await ctx.http.request({ url: `${base}/api/auth`, method: "DELETE", headers: { "x-ftl-sid": sid }, signal: ctx.signal, retries: 0 }).catch(() => undefined);
    }
  }
  // Pi-hole v5: the API token is the password field here.
  const v5 = await ctx.http.json<{ dns_queries_today?: number; ads_blocked_today?: number; status?: string }>({ url: `${base}/admin/api.php?summaryRaw&auth=${encodeURIComponent(ctx.secret.password)}`, signal: ctx.signal });
  if (v5.dns_queries_today === undefined) throw new ConnectorError("Pi-hole didn't return statistics. For Pi-hole v5, enter the API token as the password");
  return { total: v5.dns_queries_today, blocked: v5.ads_blocked_today ?? 0, enabled: v5.status ? v5.status === "enabled" : null, version: "5" };
}

export const pihole: ConnectorDefinition<z.infer<typeof piholeConfig>, z.infer<typeof piholeSecret>> = {
  provider: "pihole",
  displayName: "Pi-hole",
  description: "DNS queries and blocked queries today, and whether blocking is on.",
  category: "infrastructure",
  logo: "pi-hole",
  docsUrl: "https://docs.pi-hole.net/api/",
  auth: { kind: "basic" },
  configFields: [
    { key: "baseUrl", label: "Pi-hole address", kind: "url", required: true, placeholder: "http://pi.hole" },
    { key: "insecureTls", label: "Accept a self-signed certificate", kind: "boolean" },
  ],
  credentialFields: [{ key: "password", label: "Password or app password", kind: "secret", required: true, help: "Pi-hole v5: the API token." }],
  configSchema: piholeConfig,
  secretSchema: piholeSecret,
  capabilities: ["resources", "health", "metrics"],
  requiredPermissions: ["The web interface password or an app password"],
  minSyncIntervalSeconds: 300,
  privateNetwork: true,
  network: (c) => ({ tls: { rejectUnauthorized: !c.insecureTls } }),
  appUrl: (c) => `${trim(c.baseUrl)}/admin/`,
  async sync(ctx) {
    const started = Date.now();
    const s = await piholeStats(ctx);
    const id = "pihole:server";
    const day = today(ctx.now);
    return {
      resources: [{ externalId: id, type: "service", displayName: `Pi-hole (${new URL(ctx.config.baseUrl).host})`, url: `${trim(ctx.config.baseUrl)}/admin/`, metadata: { pihole: { version: s.version, blocking: s.enabled, queriesToday: s.total, blockedToday: s.blocked } } }],
      checks: [{ resourceExternalId: id, checkedAt: ctx.now, ok: true, latencyMs: Date.now() - started }],
      incidents: s.enabled === false ? [{ resourceExternalId: id, externalId: "blocking-off", title: "Pi-hole blocking is turned off", severity: "warning", startedAt: ctx.now }] : [],
      // Today's totals so far; each sync updates today's value.
      metrics: [
        { key: "dns_queries", points: [{ day, value: s.total }] },
        { key: "dns_blocked", points: [{ day, value: s.blocked }] },
      ],
      state: { version: s.version, blocking: s.enabled },
    };
  },
};

/* Docker Engine ------------------------------------------------------------------------- */

const dockerConfig = z
  .object({
    /** tcp://host:2376 (TLS), http(s)://host:port, or unix:///var/run/docker.sock */
    endpoint: z.string().trim().regex(/^(tcp|https?|unix):\/\//i, "Use tcp://, https://, http:// or unix://"),
    includeStopped: z.coerce.boolean().default(true),
  })
  .passthrough();
const dockerSecret = z.object({ tlsCa: z.string().optional(), tlsCert: z.string().optional(), tlsKey: z.string().optional() });
type DockerConfig = z.infer<typeof dockerConfig>;
type DockerSecret = z.infer<typeof dockerSecret>;

function dockerTarget(c: DockerConfig, s: DockerSecret): { url: string; socketPath?: string } {
  if (/^unix:\/\//i.test(c.endpoint)) return { url: "http://localhost", socketPath: c.endpoint.replace(/^unix:\/\//i, "") };
  if (/^tcp:\/\//i.test(c.endpoint)) return { url: c.endpoint.replace(/^tcp:\/\//i, s.tlsCert ? "https://" : "http://") };
  return { url: c.endpoint };
}

export const docker: ConnectorDefinition<DockerConfig, DockerSecret> = {
  provider: "docker",
  displayName: "Docker",
  description: "Containers on a Docker host, with image, state, Compose project and labels for rules.",
  category: "infrastructure",
  logo: "docker",
  docsUrl: "https://docs.docker.com/engine/security/protect-access/",
  auth: { kind: "basic" },
  configFields: [
    { key: "endpoint", label: "Endpoint", kind: "text", required: true, placeholder: "tcp://10.0.0.5:2376", help: "tcp:// with TLS certificates, or unix:///var/run/docker.sock mounted read-only (prefer a socket proxy)." },
    { key: "includeStopped", label: "Include stopped containers", kind: "boolean" },
  ],
  credentialFields: [
    { key: "tlsCa", label: "TLS CA certificate", kind: "secret-multiline" },
    { key: "tlsCert", label: "TLS client certificate", kind: "secret-multiline" },
    { key: "tlsKey", label: "TLS client key", kind: "secret-multiline" },
  ],
  configSchema: dockerConfig,
  secretSchema: dockerSecret,
  capabilities: ["resources"],
  requiredPermissions: ["Read access to the Docker API (a read-only socket proxy is safest)"],
  minSyncIntervalSeconds: 120,
  privateNetwork: true,
  network: (c, s) => {
    const t = dockerTarget(c, s);
    return { socketPath: t.socketPath, tls: s.tlsCert ? { ca: s.tlsCa, cert: s.tlsCert, key: s.tlsKey } : undefined };
  },
  async sync(ctx) {
    const t = dockerTarget(ctx.config, ctx.secret);
    const host = t.socketPath ? "local" : new URL(t.url).hostname;
    const containers = await ctx.http.json<PContainer[]>({ url: `${trim(t.url)}/containers/json?all=${ctx.config.includeStopped ? 1 : 0}`, signal: ctx.signal }).catch((e) => authError(e, "Docker"));
    const configuredHost = typeof (ctx.config as Record<string, unknown>).host === "string" ? ((ctx.config as Record<string, unknown>).host as string) : host;
    return { resources: containers.slice(0, 1000).map((c) => containerResource(c, configuredHost, "")), state: { containers: containers.length, host: configuredHost } };
  },
};
