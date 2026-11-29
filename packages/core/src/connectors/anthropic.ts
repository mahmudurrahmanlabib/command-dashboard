/**
 * Anthropic (the Claude API). This is the API, not the Claude apps: a
 * claude.ai subscription has no API access or usage data.
 *
 *  - A standard API key lists the models the account can use (Models API)
 *    and shows the API is reachable.
 *  - An Admin API key (sk-ant-admin…, created by organization admins in the
 *    Claude Console) adds daily token usage and cost per model, from the
 *    Usage and Cost Analytics API, falling back to the older usage and cost
 *    reports where the new endpoints aren't available. Without it, usage is
 *    "unavailable", not zero.
 *
 * Usage data lands within hours, so every sync re-reads the last three days.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredMetric, type DiscoveredModel } from "../connectors";
import { HttpError } from "../safe-fetch";

const API = "https://api.anthropic.com";
const VERSION = "2023-06-01";
const ANALYTICS_BETA = "analytics-usage-cost-2026-08-24";
const DAY = 86_400_000;

const config = z.object({
  backfillDays: z.coerce.number().int().min(1).max(31).default(30),
});
const secret = z
  .object({
    apiKey: z.string().trim().optional(),
    adminKey: z.string().trim().optional(),
  })
  .refine((s) => s.apiKey || s.adminKey, "Add an API key, an Admin key, or both")
  .refine((s) => !s.adminKey || s.adminKey.startsWith("sk-ant-admin"), { message: "Admin keys start with sk-ant-admin", path: ["adminKey"] })
  .refine((s) => !s.apiKey || !s.apiKey.startsWith("sk-ant-admin"), { message: "That's an Admin key; put it in the Admin key field", path: ["apiKey"] });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

type ApiModel = { id: string; display_name?: string; created_at?: string; max_input_tokens?: number; max_tokens?: number; capabilities?: Record<string, unknown> };

type UsageRow = {
  starting_at: string;
  group?: { model?: string | null };
  usage?: { uncached_input_tokens?: number; cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number }; cache_read_input_tokens?: number; output_tokens?: number; requests?: number };
};
type CostRow = { starting_at: string; group?: { model?: string | null }; cost?: { amount?: string; currency?: string } };
type LegacyBucket<T> = { starting_at: string; results?: T[] };
type LegacyUsage = { uncached_input_tokens?: number; cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number }; cache_read_input_tokens?: number; output_tokens?: number; model?: string | null };
type LegacyCost = { amount?: string; currency?: string; model?: string | null };

const headers = (key: string, beta?: string) => ({ "x-api-key": key, "anthropic-version": VERSION, ...(beta ? { "anthropic-beta": beta } : {}) });

async function listModels(ctx: Ctx): Promise<DiscoveredModel[]> {
  const out: DiscoveredModel[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const qs = new URLSearchParams({ limit: "1000", ...(after ? { after_id: after } : {}) });
    let body: { data?: ApiModel[]; has_more?: boolean; last_id?: string };
    try {
      body = await ctx.http.json({ url: `${API}/v1/models?${qs}`, headers: headers(ctx.secret.apiKey!), signal: ctx.signal });
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) throw new ConnectorError("Anthropic rejected the API key");
      throw e;
    }
    for (const m of body.data ?? []) {
      out.push({ externalId: m.id, displayName: m.display_name, ownedBy: "Anthropic", contextWindow: m.max_input_tokens, maxOutputTokens: m.max_tokens, createdAt: m.created_at ? new Date(m.created_at) : undefined, capabilities: m.capabilities });
    }
    if (!body.has_more || !body.last_id) break;
    after = body.last_id;
  }
  return out;
}

const dayOf = (iso: string) => iso.slice(0, 10);

/** Daily series per model, plus a total series, for each metric key. */
function toMetrics(rows: { day: string; model: string; input: number; cached: number; output: number; requests: number | null; cost: number | null }[], days: string[]): DiscoveredMetric[] {
  const keys = ["ai_input_tokens", "ai_cached_tokens", "ai_output_tokens", "ai_requests", "ai_cost"] as const;
  const pick = (r: (typeof rows)[number], k: (typeof keys)[number]) => (k === "ai_input_tokens" ? r.input : k === "ai_cached_tokens" ? r.cached : k === "ai_output_tokens" ? r.output : k === "ai_requests" ? r.requests : r.cost);
  const out: DiscoveredMetric[] = [];
  const models = [...new Set(rows.map((r) => r.model))];
  for (const k of keys) {
    if (!rows.some((r) => pick(r, k) !== null)) continue;
    const total = new Map(days.map((d) => [d, 0]));
    for (const model of models) {
      const perDay = new Map(days.map((d) => [d, 0]));
      for (const r of rows.filter((x) => x.model === model)) {
        const v = pick(r, k);
        if (v === null || !perDay.has(r.day)) continue;
        perDay.set(r.day, perDay.get(r.day)! + v);
        total.set(r.day, total.get(r.day)! + v);
      }
      out.push({ key: k, dimension: model, ...(k === "ai_cost" ? { currency: "USD" } : {}), points: [...perDay].map(([day, value]) => ({ day, value })) });
    }
    out.push({ key: k, ...(k === "ai_cost" ? { currency: "USD" } : {}), points: [...total].map(([day, value]) => ({ day, value })) });
  }
  return out;
}

async function paged<T>(ctx: Ctx, url: string, beta?: string): Promise<T[]> {
  const out: T[] = [];
  let page: string | undefined;
  for (let i = 0; i < 20; i++) {
    const body = await ctx.http.json<{ data?: T[]; has_more?: boolean; next_page?: string | null }>({ url: `${url}${page ? `&page=${encodeURIComponent(page)}` : ""}`, headers: headers(ctx.secret.adminKey!, beta), signal: ctx.signal, timeoutMs: 30_000 });
    out.push(...(body.data ?? []));
    if (!body.has_more || !body.next_page) break;
    page = body.next_page;
  }
  return out;
}

async function analyticsUsage(ctx: Ctx, from: Date, to: Date) {
  const qs = `starting_at=${from.toISOString()}&ending_at=${to.toISOString()}&time_bucket_width=1d&group_by[]=model&order_by=time&order=asc&limit=1000`;
  const [usage, cost] = await Promise.all([
    paged<UsageRow>(ctx, `${API}/v1/organizations/analytics/usage?${qs}`, ANALYTICS_BETA),
    paged<CostRow>(ctx, `${API}/v1/organizations/analytics/cost?${qs}`, ANALYTICS_BETA),
  ]);
  const rows = new Map<string, { day: string; model: string; input: number; cached: number; output: number; requests: number | null; cost: number | null }>();
  const get = (day: string, model: string) => {
    const k = `${day}|${model}`;
    if (!rows.has(k)) rows.set(k, { day, model, input: 0, cached: 0, output: 0, requests: 0, cost: 0 });
    return rows.get(k)!;
  };
  for (const r of usage) {
    const row = get(dayOf(r.starting_at), r.group?.model ?? "other");
    const u = r.usage ?? {};
    row.input += u.uncached_input_tokens ?? 0;
    row.cached += (u.cache_read_input_tokens ?? 0) + (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) + (u.cache_creation?.ephemeral_5m_input_tokens ?? 0);
    row.output += u.output_tokens ?? 0;
    row.requests = (row.requests ?? 0) + (u.requests ?? 0);
  }
  for (const r of cost) {
    // Amounts are decimal strings in cents.
    const cents = Number(r.cost?.amount ?? 0);
    if (Number.isFinite(cents)) get(dayOf(r.starting_at), r.group?.model ?? "other").cost! += cents / 100;
  }
  return [...rows.values()];
}

async function legacyUsage(ctx: Ctx, from: Date, to: Date) {
  const range = `starting_at=${from.toISOString()}&ending_at=${to.toISOString()}`;
  const usage = await paged<LegacyBucket<LegacyUsage>>(ctx, `${API}/v1/organizations/usage_report/messages?${range}&bucket_width=1d&group_by[]=model&limit=31`);
  const cost = await paged<LegacyBucket<LegacyCost>>(ctx, `${API}/v1/organizations/cost_report?${range}&group_by[]=description&limit=31`).catch(() => [] as LegacyBucket<LegacyCost>[]);
  const rows = new Map<string, { day: string; model: string; input: number; cached: number; output: number; requests: number | null; cost: number | null }>();
  const get = (day: string, model: string) => {
    const k = `${day}|${model}`;
    if (!rows.has(k)) rows.set(k, { day, model, input: 0, cached: 0, output: 0, requests: null, cost: cost.length ? 0 : null });
    return rows.get(k)!;
  };
  for (const b of usage) {
    for (const u of b.results ?? []) {
      const row = get(dayOf(b.starting_at), u.model ?? "other");
      row.input += u.uncached_input_tokens ?? 0;
      row.cached += (u.cache_read_input_tokens ?? 0) + (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) + (u.cache_creation?.ephemeral_5m_input_tokens ?? 0);
      row.output += u.output_tokens ?? 0;
    }
  }
  for (const b of cost) {
    for (const c of b.results ?? []) {
      const cents = Number(c.amount ?? 0);
      if (Number.isFinite(cents)) {
        const row = get(dayOf(b.starting_at), c.model ?? "other");
        row.cost = (row.cost ?? 0) + cents / 100;
      }
    }
  }
  return { rows: [...rows.values()], hasCost: cost.length > 0 };
}

export const anthropic: ConnectorDefinition<Config, Secret> = {
  provider: "anthropic",
  displayName: "Anthropic API",
  description: "Claude models available to your API account, API health, and with an Admin key daily token usage and cost per model.",
  category: "ai",
  logo: "anthropic",
  docsUrl: "https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api",
  auth: { kind: "api_key" },
  configFields: [{ key: "backfillDays", label: "Days of usage on the first sync", kind: "number", placeholder: "30", help: "Up to 31." }],
  credentialFields: [
    { key: "apiKey", label: "API key", kind: "secret", placeholder: "sk-ant-api…", help: "Lists models and checks the API. Read-only use." },
    { key: "adminKey", label: "Admin key (optional)", kind: "secret", placeholder: "sk-ant-admin…", help: "For usage and cost. Organization admins create it in the Claude Console." },
  ],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["ai", "metrics"],
  requiredPermissions: ["An API key (any workspace)", "Optional: an Admin API key for usage and cost"],
  minSyncIntervalSeconds: 900,
  appUrl: () => "https://platform.claude.com/",
  async validate(ctx) {
    if (ctx.secret.apiKey) {
      const models = await listModels(ctx);
      return { ok: true, detail: `${models.length} models available` };
    }
    const org = await ctx.http.json<{ name?: string }>({ url: `${API}/v1/organizations/me`, headers: headers(ctx.secret.adminKey!), signal: ctx.signal });
    return { ok: true, detail: org.name ? `Organization ${org.name}` : "Admin key accepted" };
  },
  async sync(ctx) {
    const notes: string[] = [];
    const models = ctx.secret.apiKey ? await listModels(ctx) : [];
    if (!ctx.secret.apiKey) notes.push("Add a standard API key to list models. Admin keys can't call the Models API.");
    const state: Record<string, unknown> = {
      usage: { available: false, reason: "Usage needs an Admin API key (sk-ant-admin…). Organization admins create one in the Claude Console." },
      cost: { available: false, reason: "Cost needs an Admin API key (sk-ant-admin…)." },
    };
    let metrics: DiscoveredMetric[] | undefined;
    if (ctx.secret.adminKey) {
      const org = await ctx.http.json<{ name?: string }>({ url: `${API}/v1/organizations/me`, headers: headers(ctx.secret.adminKey), signal: ctx.signal }).catch(() => ({ name: undefined }));
      if (org.name) state.account = org.name;
      const todayStart = Date.parse(`${ctx.now.toISOString().slice(0, 10)}T00:00:00Z`);
      const days = ctx.lastSyncAt ? 3 : ctx.config.backfillDays;
      const from = new Date(todayStart - (days - 1) * DAY);
      const to = new Date(todayStart + DAY);
      const dayList = Array.from({ length: days }, (_, i) => new Date(from.getTime() + i * DAY).toISOString().slice(0, 10));
      try {
        const rows = await analyticsUsage(ctx, from, to);
        metrics = toMetrics(rows, dayList);
        state.usage = { available: true, reason: "From the Usage and Cost Analytics API. Data lands within about 4 hours." };
        state.cost = { available: true };
        state.source = "analytics";
      } catch (e) {
        if (!(e instanceof HttpError) || ![400, 403, 404].includes(e.status ?? 0)) throw e;
        try {
          const legacy = await legacyUsage(ctx, from, to);
          metrics = toMetrics(legacy.rows, dayList);
          state.usage = { available: true, reason: "From the usage report (Admin API)." };
          state.cost = legacy.hasCost ? { available: true } : { available: false, reason: "The cost report isn't available to this organization." };
          state.source = "legacy-reports";
        } catch (e2) {
          if (e2 instanceof HttpError && (e2.status === 401 || e2.status === 403)) {
            state.usage = { available: false, reason: "Anthropic refused the Admin key for usage reports. Check that it's an active Admin API key." };
            state.cost = { available: false, reason: "Anthropic refused the Admin key for cost reports." };
          } else throw e2;
        }
      }
    }
    state.notes = notes;
    return { models, metrics, state };
  },
};
