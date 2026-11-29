/**
 * Hermes Agent (Nous Research), through its gateway's API server
 * (`hermes gateway` with API_SERVER_ENABLED, default http://127.0.0.1:8642).
 * Command watches it; Hermes keeps running its own agents, channels, tools
 * and schedules, and every view links back to it.
 *
 * Endpoints used (all read-only):
 *   GET /health            liveness, no key: { status, platform, version }
 *   GET /health/detailed   readiness, platforms, today's metrics, active agents
 *   GET /v1/models         the models it advertises
 *   GET /v1/toolsets       toolsets and their tools
 *   GET /v1/skills         installed skills
 *   GET /api/sessions      recent sessions with token counts and cost estimates
 *   GET /api/jobs          scheduled jobs (cron)
 * Authentication: Authorization: Bearer <API_SERVER_KEY>.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredActivity, type DiscoveredIncident, type DiscoveredMetric } from "../connectors";
import { HttpError } from "../safe-fetch";

const config = z.object({
  baseUrl: z.string().url().default("http://127.0.0.1:8642"),
  /** Where people open this Hermes (a web chat or dashboard), if not the API itself. */
  dashboardUrl: z.string().url().optional(),
  name: z.string().trim().max(80).optional(),
});
const secret = z.object({ apiKey: z.string().optional() });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

type Health = { status?: string; platform?: string; version?: string };
type Detailed = Health & {
  readiness?: { status?: string; ready?: boolean; checks?: unknown };
  gateway_state?: string;
  platforms?: unknown;
  api_server?: { active_runs?: number; stored_runs?: number; last_request_at?: unknown };
  metrics_today?: { day?: string; requests?: number; messages?: number; tokens?: number; latency_p95_ms?: number };
  last_heartbeat?: unknown;
  active_agents?: number;
  gateway_busy?: boolean;
  updated_at?: unknown;
};
type Session = {
  id: string;
  source?: string;
  model?: string;
  title?: string | null;
  started_at?: number | string;
  ended_at?: number | string | null;
  end_reason?: string | null;
  message_count?: number;
  tool_call_count?: number;
  input_tokens?: number;
  output_tokens?: number;
  estimated_cost_usd?: number | null;
  actual_cost_usd?: number | null;
  last_active?: number | string;
  preview?: string | null;
  hidden?: boolean;
};
type Job = { id?: string; name?: string; prompt?: string; schedule?: unknown; enabled?: boolean; next_run_at?: unknown; last_run_at?: unknown; last_status?: string };

const base = (ctx: Ctx) => ctx.config.baseUrl.replace(/\/+$/, "");
const auth = (ctx: Ctx) => (ctx.secret.apiKey ? { authorization: `Bearer ${ctx.secret.apiKey}` } : {});

/** Hermes stores times as Unix seconds (floats); some answers use ISO strings. */
export function hermesTime(v: unknown): Date | null {
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v > 1e12 ? v : v * 1000);
  if (typeof v === "string" && v) {
    const n = Number(v);
    if (Number.isFinite(n)) return hermesTime(n);
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** Platforms come as a list or as a map of name → status; normalize to name and state. */
export function hermesPlatforms(raw: unknown): { name: string; state: string }[] {
  const stateOf = (v: unknown): string => {
    if (typeof v === "string") return v;
    if (typeof v === "boolean") return v ? "connected" : "disconnected";
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      for (const k of ["state", "status"]) if (typeof o[k] === "string") return o[k] as string;
      if (typeof o.connected === "boolean") return o.connected ? "connected" : "disconnected";
      if (typeof o.running === "boolean") return o.running ? "running" : "stopped";
    }
    return "unknown";
  };
  if (Array.isArray(raw)) return raw.slice(0, 30).map((p) => ({ name: String((p as { name?: unknown; platform?: unknown })?.name ?? (p as { platform?: unknown })?.platform ?? "platform"), state: stateOf(p) }));
  if (raw && typeof raw === "object") return Object.entries(raw as Record<string, unknown>).slice(0, 30).map(([name, v]) => ({ name, state: stateOf(v) }));
  return [];
}

async function get<T>(ctx: Ctx, path: string, required: boolean): Promise<T | null> {
  try {
    return await ctx.http.json<T>({ url: `${base(ctx)}${path}`, headers: auth(ctx), signal: ctx.signal, timeoutMs: 15_000 });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
      if (required) throw new ConnectorError(ctx.secret.apiKey ? "Hermes rejected the API key (API_SERVER_KEY)" : "Hermes needs its API key (API_SERVER_KEY) for details");
      return null;
    }
    if (!required && e instanceof HttpError && (e.status === 404 || e.status === 501)) return null;
    throw e;
  }
}

const OK = new Set(["ok", "ready", "healthy", "running", "connected"]);

export const hermes: ConnectorDefinition<Config, Secret> = {
  provider: "hermes",
  displayName: "Hermes Agent",
  description: "A Hermes agent gateway: health, channels, today's requests and tokens, sessions, tools and scheduled jobs.",
  category: "ai",
  logo: "hermes",
  docsUrl: "https://github.com/NousResearch/hermes-agent",
  auth: { kind: "api_key" },
  configFields: [
    { key: "baseUrl", label: "API server address", kind: "url", placeholder: "http://127.0.0.1:8642", help: "Enable it with API_SERVER_ENABLED=true in Hermes's .env, then run hermes gateway." },
    { key: "dashboardUrl", label: "Where you open Hermes (optional)", kind: "url" },
    { key: "name", label: "Agent name (optional)", kind: "text", placeholder: "Support agent" },
  ],
  credentialFields: [{ key: "apiKey", label: "API key", kind: "secret", help: "API_SERVER_KEY from Hermes's .env. Without it, only liveness is shown." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["resources", "health", "activity", "metrics", "ai"],
  requiredPermissions: ["API_SERVER_KEY (read-only use)"],
  minSyncIntervalSeconds: 60,
  privateNetwork: true,
  appUrl: (c) => c.dashboardUrl ?? c.baseUrl,
  async validate(ctx) {
    const h = await get<Health>(ctx, "/health", true);
    if (ctx.secret.apiKey) await get<Detailed>(ctx, "/health/detailed", true);
    return { ok: true, detail: `${h?.platform ?? "hermes-agent"} ${h?.version ?? ""}`.trim() };
  },
  async sync(ctx) {
    const started = Date.now();
    let health: Health | null = null;
    let healthStatus = 0;
    try {
      const res = await ctx.http.request({ url: `${base(ctx)}/health`, signal: ctx.signal, timeoutMs: 10_000, retries: 0 });
      healthStatus = res.status;
      health = res.ok ? res.json<Health>() : null;
    } catch (e) {
      // Unreachable: report the agent down rather than failing the whole sync.
      health = null;
      if (!(e instanceof Error)) throw e;
    }
    const latencyMs = Date.now() - started;
    const keyed = !!ctx.secret.apiKey;
    const [detailed, models, toolsets, skills, sessions, jobs] = health
      ? await Promise.all([
          keyed ? get<Detailed>(ctx, "/health/detailed", true) : null,
          keyed ? get<{ data?: { id: string; owned_by?: string; created?: number }[] }>(ctx, "/v1/models", false) : null,
          keyed ? get<{ data?: { name?: string; enabled?: boolean; tools?: unknown[] }[] }>(ctx, "/v1/toolsets", false) : null,
          keyed ? get<{ data?: unknown[] }>(ctx, "/v1/skills", false) : null,
          keyed ? get<{ data?: Session[] }>(ctx, "/api/sessions?limit=50", false) : null,
          keyed ? get<{ jobs?: Job[] }>(ctx, "/api/jobs?include_disabled=true", false) : null,
        ])
      : [null, null, null, null, null, null];

    const externalId = "hermes:gateway";
    const status = !health ? "unreachable" : (detailed?.readiness?.status ?? detailed?.status ?? health.status ?? "unknown");
    const platforms = hermesPlatforms(detailed?.platforms);
    const today = detailed?.metrics_today ?? {};
    const todayDay = ctx.now.toISOString().slice(0, 10);
    const sessionList = (sessions?.data ?? []).filter((s) => !s.hidden);
    const sessionsToday = sessionList.filter((s) => hermesTime(s.started_at)?.toISOString().slice(0, 10) === todayDay).length;
    const lastActive = sessionList.map((s) => hermesTime(s.last_active ?? s.started_at)).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
    const enabledToolsets = (toolsets?.data ?? []).filter((t) => t.enabled !== false);

    const activity: DiscoveredActivity[] = [
      ...sessionList.slice(0, 50).flatMap((s) => {
        const at = hermesTime(s.last_active ?? s.started_at);
        if (!at) return [];
        const tokens = (s.input_tokens ?? 0) + (s.output_tokens ?? 0);
        return [
          {
            externalId: `session:${s.id}`,
            kind: "agent_session",
            title: s.title || s.preview || "Session",
            detail: [s.source, `${s.message_count ?? 0} messages`, s.tool_call_count ? `${s.tool_call_count} tool calls` : null, tokens ? `${tokens.toLocaleString("en-US")} tokens` : null].filter(Boolean).join(" · "),
            occurredAt: at,
            resourceExternalId: externalId,
            metadata: { model: s.model ?? null, source: s.source ?? null, ended: !!s.ended_at, endReason: s.end_reason ?? null, inputTokens: s.input_tokens ?? null, outputTokens: s.output_tokens ?? null, estimatedCostUsd: s.estimated_cost_usd ?? null, actualCostUsd: s.actual_cost_usd ?? null },
          },
        ];
      }),
      ...(jobs?.jobs ?? []).slice(0, 30).flatMap((j) => {
        const at = hermesTime(j.last_run_at) ?? hermesTime(j.next_run_at);
        if (!at || !j.id) return [];
        return [{ externalId: `job:${j.id}`, kind: "agent_job", title: j.name || "Scheduled job", detail: [j.enabled === false ? "Paused" : "Active", j.last_status ? `last run ${j.last_status}` : null, typeof j.schedule === "string" ? j.schedule : null].filter(Boolean).join(" · "), occurredAt: at, resourceExternalId: externalId, metadata: { enabled: j.enabled !== false, nextRunAt: hermesTime(j.next_run_at)?.toISOString() ?? null } }];
      }),
    ];

    const metrics: DiscoveredMetric[] = [];
    // Hermes counts today's totals itself; each sync records today's value, so history builds day by day.
    if (typeof today.requests === "number") metrics.push({ key: "ai_requests", points: [{ day: todayDay, value: today.requests }] });
    if (typeof today.tokens === "number") metrics.push({ key: "ai_tokens", points: [{ day: todayDay, value: today.tokens }] });
    if (typeof today.messages === "number") metrics.push({ key: "agent_messages", points: [{ day: todayDay, value: today.messages }] });
    if (sessions) metrics.push({ key: "agent_sessions", points: [{ day: todayDay, value: sessionsToday }] });

    const incidents: DiscoveredIncident[] = [];
    if (!health) incidents.push({ resourceExternalId: externalId, externalId: "unreachable", title: "Hermes gateway is unreachable", severity: "critical", startedAt: ctx.now });
    else if (detailed && !OK.has(String(status).toLowerCase())) incidents.push({ resourceExternalId: externalId, externalId: `degraded`, title: `Hermes reports ${String(status).slice(0, 60)}`, severity: "warning", startedAt: ctx.now });
    for (const p of platforms.filter((x) => /error|fail|disconnect/i.test(x.state))) {
      incidents.push({ resourceExternalId: externalId, externalId: `platform:${p.name}`, title: `Hermes ${p.name} channel: ${p.state}`, severity: "warning", startedAt: ctx.now });
    }

    return {
      resources: [
        {
          externalId,
          type: "agent",
          displayName: ctx.config.name || (health?.platform && health.platform !== "hermes-agent" ? health.platform : "Hermes agent"),
          url: ctx.config.dashboardUrl ?? ctx.config.baseUrl,
          description: "Hermes Agent gateway",
          metadata: {
            hermes: {
              status: String(status),
              version: health?.version ?? null,
              gatewayState: detailed?.gateway_state ?? null,
              platforms,
              activeAgents: detailed?.active_agents ?? null,
              activeRuns: detailed?.api_server?.active_runs ?? null,
              busy: detailed?.gateway_busy ?? null,
              today: { requests: today.requests ?? null, messages: today.messages ?? null, tokens: today.tokens ?? null, latencyP95Ms: today.latency_p95_ms ?? null },
              sessionsToday: sessions ? sessionsToday : null,
              toolsets: toolsets ? enabledToolsets.length : null,
              tools: toolsets ? enabledToolsets.reduce((n, t) => n + (Array.isArray(t.tools) ? t.tools.length : 0), 0) : null,
              skills: skills?.data ? skills.data.length : null,
              jobs: jobs?.jobs ? jobs.jobs.length : null,
              lastActive: lastActive?.toISOString() ?? null,
              detailsAvailable: !!detailed,
            },
          },
        },
      ],
      checks: [{ resourceExternalId: externalId, checkedAt: ctx.now, ok: !!health && OK.has(String(health.status ?? "").toLowerCase()), latencyMs, statusCode: healthStatus || undefined }],
      incidents,
      activity,
      metrics,
      models: (models?.data ?? []).map((m) => ({ externalId: m.id, ownedBy: m.owned_by ?? "hermes", createdAt: m.created ? new Date(m.created * 1000) : undefined })),
      state: {
        account: health ? `${health.platform ?? "hermes-agent"} ${health.version ?? ""}`.trim() : null,
        usage: detailed?.metrics_today ? { available: true, reason: "Today's requests, messages and tokens as Hermes counts them." } : { available: false, reason: keyed ? "This Hermes doesn't report daily metrics." : "Add the API key (API_SERVER_KEY) to see usage." },
        cost: { available: false, reason: "Hermes estimates cost per session; see the sessions list." },
        notes: keyed ? [] : ["Only liveness is visible without the API key."],
      },
    };
  },
};
