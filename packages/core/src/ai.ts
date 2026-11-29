/**
 * The AI command center's read model: the AI providers, local inference
 * endpoints and agent runtimes people connected, their health, the models
 * they offer, the agents they run, and usage and cost where the provider
 * reports it.
 *
 * Command visualizes; it doesn't orchestrate. Agents keep running in their
 * own runtimes (Hermes), and providers keep their own consoles: every entry
 * links back to its app.
 *
 * Usage that a provider doesn't expose (no Admin key, a local endpoint) is
 * "unavailable", with the reason, never zero. Costs need finance:read.
 */
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { newId, schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { getActivityFeed, type ActivityView } from "./activity";
import { getConnector } from "./connector-registry";
import { cleanMetadata, cleanText, type DiscoveredModel } from "./connectors";
import { getMetricBreakdown, getMetricKpis, type Kpi, type MetricBreakdownRow } from "./metrics";
import { visibleConnectionCondition } from "./overview";

/** What kind of AI integration a connector is. They expose different things. */
export type AiKind = "api_provider" | "inference_endpoint" | "local_inference" | "agent_runtime";

export const AI_KINDS: Record<string, AiKind> = {
  anthropic: "api_provider",
  openai: "api_provider",
  "openai-compatible": "inference_endpoint",
  ollama: "local_inference",
  hermes: "agent_runtime",
};

export const AI_KIND_LABEL: Record<AiKind, string> = {
  api_provider: "API provider",
  inference_endpoint: "Inference endpoint",
  local_inference: "Local models",
  agent_runtime: "Agent runtime",
};

/* Applying a sync ------------------------------------------------------------------ */

export async function applyModels(tx: Tx, connectionId: string, models: DiscoveredModel[]): Promise<{ models: number; missing: number }> {
  const now = new Date();
  const seen: string[] = [];
  for (const m of models.slice(0, 1000)) {
    const externalId = cleanText(m.externalId, 200);
    if (!externalId) continue;
    seen.push(externalId);
    const values = {
      displayName: cleanText(m.displayName, 200) ?? null,
      ownedBy: cleanText(m.ownedBy, 120) ?? null,
      contextWindow: Number.isInteger(m.contextWindow) ? m.contextWindow! : null,
      maxOutputTokens: Number.isInteger(m.maxOutputTokens) ? m.maxOutputTokens! : null,
      providerCreatedAt: m.createdAt && !Number.isNaN(m.createdAt.getTime()) ? m.createdAt : null,
      capabilities: (cleanMetadata(m.capabilities ?? {}) as Record<string, unknown>) ?? {},
      status: "active",
      lastSeenAt: now,
    };
    await tx
      .insert(schema.aiModel)
      .values({ id: newId("aiModel"), connectionId, externalId, ...values })
      .onConflictDoUpdate({ target: [schema.aiModel.connectionId, schema.aiModel.externalId], set: values });
  }
  const missing = await tx
    .update(schema.aiModel)
    .set({ status: "missing" })
    .where(and(eq(schema.aiModel.connectionId, connectionId), eq(schema.aiModel.status, "active"), seen.length ? notInArray(schema.aiModel.externalId, seen) : undefined))
    .returning({ id: schema.aiModel.id });
  return { models: seen.length, missing: missing.length };
}

/* Reading ----------------------------------------------------------------------------- */

export type Availability = { available: boolean; reason?: string };

export type AiProviderView = {
  connectionId: string;
  provider: string;
  providerName: string;
  name: string;
  kind: AiKind;
  organizationId: string | null;
  status: "healthy" | "failing" | "stale" | "waiting" | "off";
  enabled: boolean;
  lastSyncAt: Date | null;
  lastError: string | null;
  lastSyncDurationMs: number | null;
  models: number;
  usage: Availability;
  cost: Availability;
  /** In the selected window. null = not available (see usage/cost), not zero. */
  tokens: number | null;
  requests: number | null;
  spend: { value: number; currency: string } | null;
  account: string | null;
  appUrl: string | null;
  notes: string[];
};

export type AiAgentView = {
  id: string;
  name: string;
  url: string | null;
  status: string;
  version: string | null;
  connectionId: string | null;
  provider: string | null;
  organizationId: string | null;
  productId: string | null;
  platforms: { name: string; state: string }[];
  activeAgents: number | null;
  sessionsToday: number | null;
  today: { requests: number | null; messages: number | null; tokens: number | null };
  toolsets: number | null;
  skills: number | null;
  jobs: number | null;
  lastActive: string | null;
  lastSyncedAt: Date | null;
  resourceStatus: "active" | "missing";
};

export type AiModelView = {
  connectionId: string;
  provider: string;
  connectionName: string;
  externalId: string;
  displayName: string | null;
  ownedBy: string | null;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  status: string;
};

export type AiOverview = {
  days: number;
  providers: AiProviderView[];
  agents: AiAgentView[];
  models: AiModelView[];
  totals: { cost: Kpi | null; inputTokens: Kpi | null; outputTokens: Kpi | null; requests: Kpi | null };
  costByProvider: MetricBreakdownRow[];
  tokensByModel: MetricBreakdownRow[];
  costCurrency: string | null;
  recentSessions: ActivityView[];
  canSeeCost: boolean;
};

const STALE_MS = 6 * 3_600_000;

function statusOf(c: { enabled: boolean; lastError: string | null; lastSyncAt: Date | null }): AiProviderView["status"] {
  if (!c.enabled) return "off";
  if (c.lastError) return "failing";
  if (!c.lastSyncAt) return "waiting";
  return Date.now() - c.lastSyncAt.getTime() > STALE_MS ? "stale" : "healthy";
}

function availability(state: Record<string, unknown>, key: "usage" | "cost"): Availability {
  const v = state[key] as { available?: unknown; reason?: unknown } | undefined;
  if (!v || typeof v !== "object") return { available: false, reason: "Not reported by this integration" };
  return { available: v.available === true, reason: typeof v.reason === "string" ? v.reason.slice(0, 300) : undefined };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 200) : null);

/** Everything on the AI page, filtered to what the viewer can see. */
export async function getAiOverview(db: Tx, ctx: AuthContext, opts: { days?: number; organizationId?: string } = {}): Promise<AiOverview> {
  const days = opts.days ?? 30;
  const providers = Object.keys(AI_KINDS);
  const conns = await db
    .select()
    .from(schema.connection)
    .where(and(visibleConnectionCondition(ctx), inArray(schema.connection.provider, providers), opts.organizationId ? eq(schema.connection.ownerOrganizationId, opts.organizationId) : undefined))
    .orderBy(schema.connection.name);
  const connIds = conns.map((c) => c.id);
  const canSeeCost = ctx.principal.via !== "mcp" && (ctx.orgIdsWith("finance:read").length > 0 || ctx.principal.isInstanceAdmin);

  const [modelRows, agentRows, costBreak, tokenBreak, inputBreak, outputBreak, requestBreak, kpis, recentSessions] = await Promise.all([
    connIds.length
      ? db
          .select({ m: schema.aiModel, connectionName: schema.connection.name, provider: schema.connection.provider })
          .from(schema.aiModel)
          .innerJoin(schema.connection, eq(schema.connection.id, schema.aiModel.connectionId))
          .where(and(inArray(schema.aiModel.connectionId, connIds), eq(schema.aiModel.status, "active")))
          .orderBy(schema.connection.name, schema.aiModel.externalId)
      : [],
    db
      .select()
      .from(schema.resource)
      .where(and(visibleResourceCondition(ctx), eq(schema.resource.type, "agent"), opts.organizationId ? eq(schema.resource.organizationId, opts.organizationId) : undefined))
      .orderBy(schema.resource.displayName),
    connIds.length ? getMetricBreakdown(db, ctx, {}, { key: "ai_cost", days, by: "connection", connectionIds: connIds }) : { unit: null, currency: null, rows: [] },
    connIds.length ? getMetricBreakdown(db, ctx, {}, { key: "ai_output_tokens", days, by: "dimension", connectionIds: connIds }) : { unit: null, currency: null, rows: [] },
    connIds.length ? getMetricBreakdown(db, ctx, {}, { key: "ai_input_tokens", days, by: "connection", connectionIds: connIds }) : { unit: null, currency: null, rows: [] },
    connIds.length ? getMetricBreakdown(db, ctx, {}, { key: "ai_output_tokens", days, by: "connection", connectionIds: connIds }) : { unit: null, currency: null, rows: [] },
    connIds.length ? getMetricBreakdown(db, ctx, {}, { key: "ai_requests", days, by: "connection", connectionIds: connIds }) : { unit: null, currency: null, rows: [] },
    connIds.length ? getMetricKpis(db, ctx, {}, { keys: ["ai_cost", "ai_input_tokens", "ai_output_tokens", "ai_requests"], days, connectionIds: connIds }) : Promise.resolve({} as Record<string, Kpi>),
    getActivityFeed(db, ctx, { kinds: ["agent_session", "agent_job"], limit: 12, organizationId: opts.organizationId }),
  ]);

  const byConn = (rows: MetricBreakdownRow[], id: string) => rows.find((r) => r.connectionId === id)?.value ?? null;

  const providerViews: AiProviderView[] = conns.map((c) => {
    const state = (c.state ?? {}) as Record<string, unknown>;
    const def = getConnector(c.provider);
    const usage = availability(state, "usage");
    const cost = availability(state, "cost");
    const input = byConn(inputBreak.rows, c.id);
    const output = byConn(outputBreak.rows, c.id);
    const spend = byConn(costBreak.rows, c.id);
    return {
      connectionId: c.id,
      provider: c.provider,
      providerName: def?.displayName ?? c.provider,
      name: c.name,
      kind: AI_KINDS[c.provider] ?? "api_provider",
      organizationId: c.ownerOrganizationId,
      status: statusOf(c),
      enabled: c.enabled,
      lastSyncAt: c.lastSyncAt,
      lastError: c.lastError,
      lastSyncDurationMs: c.lastSyncDurationMs,
      models: modelRows.filter((m) => m.m.connectionId === c.id).length,
      usage,
      cost,
      tokens: usage.available && (input !== null || output !== null) ? (input ?? 0) + (output ?? 0) : null,
      requests: usage.available ? byConn(requestBreak.rows, c.id) : null,
      spend: cost.available && spend !== null && costBreak.currency ? { value: spend, currency: costBreak.currency } : null,
      account: str(state.account),
      appUrl: def?.appUrl?.(c.config as never) ?? null,
      notes: Array.isArray(state.notes) ? (state.notes as unknown[]).filter((n): n is string => typeof n === "string").slice(0, 5) : [],
    };
  });

  const connById = new Map(conns.map((c) => [c.id, c]));
  const agents: AiAgentView[] = agentRows.map((r) => {
    const h = ((r.metadata ?? {}) as Record<string, unknown>).hermes as Record<string, unknown> | undefined;
    const platforms = Array.isArray(h?.platforms) ? (h!.platforms as { name?: unknown; state?: unknown }[]).map((p) => ({ name: String(p.name ?? "?").slice(0, 60), state: String(p.state ?? "unknown").slice(0, 40) })).slice(0, 20) : [];
    const today = (h?.today ?? {}) as Record<string, unknown>;
    return {
      id: r.id,
      name: r.displayName,
      url: r.url,
      status: str(h?.status) ?? (r.status === "missing" ? "missing" : "unknown"),
      version: str(h?.version),
      connectionId: r.connectionId,
      provider: r.connectionId ? (connById.get(r.connectionId)?.provider ?? null) : null,
      organizationId: r.organizationId,
      productId: r.productId,
      platforms,
      activeAgents: num(h?.activeAgents),
      sessionsToday: num(h?.sessionsToday),
      today: { requests: num(today.requests), messages: num(today.messages), tokens: num(today.tokens) },
      toolsets: num(h?.toolsets),
      skills: num(h?.skills),
      jobs: num(h?.jobs),
      lastActive: str(h?.lastActive),
      lastSyncedAt: r.lastSyncedAt,
      resourceStatus: r.status,
    };
  });

  return {
    days,
    providers: providerViews,
    agents,
    models: modelRows.map(({ m, connectionName, provider }) => ({
      connectionId: m.connectionId,
      provider,
      connectionName,
      externalId: m.externalId,
      displayName: m.displayName,
      ownedBy: m.ownedBy,
      contextWindow: m.contextWindow,
      maxOutputTokens: m.maxOutputTokens,
      status: m.status,
    })),
    totals: { cost: kpis.ai_cost ?? null, inputTokens: kpis.ai_input_tokens ?? null, outputTokens: kpis.ai_output_tokens ?? null, requests: kpis.ai_requests ?? null },
    costByProvider: costBreak.rows,
    tokensByModel: tokenBreak.rows,
    costCurrency: costBreak.currency,
    recentSessions,
    canSeeCost,
  };
}

/** Most recent sessions of one agent resource (Hermes), newest first. */
export async function getAgentSessions(db: Tx, ctx: AuthContext, resourceId: string, limit = 20) {
  const [r] = await db.select({ id: schema.resource.id }).from(schema.resource).where(and(eq(schema.resource.id, resourceId), visibleResourceCondition(ctx)));
  if (!r) return [];
  return db
    .select()
    .from(schema.activityItem)
    .where(and(eq(schema.activityItem.resourceId, resourceId), inArray(schema.activityItem.kind, ["agent_session", "agent_job"])))
    .orderBy(desc(schema.activityItem.occurredAt))
    .limit(limit);
}
