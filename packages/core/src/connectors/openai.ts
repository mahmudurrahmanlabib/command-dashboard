/**
 * OpenAI, three integrations sharing the OpenAI API shape:
 *
 *  - openai: the OpenAI API. A project or user API key lists models and shows
 *    the API is reachable. An Admin key (sk-admin…, organization owners only)
 *    adds daily usage per model (Usage API) and cost (Costs API). A ChatGPT
 *    Plus or Pro subscription is not API access and has no usage data.
 *  - openai-compatible: any endpoint speaking the OpenAI API (LM Studio, vLLM,
 *    llama.cpp, LocalAI, OpenRouter, Groq, Together…): models and health.
 *  - ollama: a local Ollama server: installed and loaded models, version.
 *
 * Endpoints that don't report usage say so; Command never shows zero for them.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredMetric, type DiscoveredModel } from "../connectors";
import { HttpError } from "../safe-fetch";

const DAY = 86_400_000;

/* OpenAI ------------------------------------------------------------------------------- */

const openaiConfig = z.object({
  organizationId: z.string().trim().max(100).optional(),
  backfillDays: z.coerce.number().int().min(1).max(31).default(30),
});
const openaiSecret = z
  .object({ apiKey: z.string().trim().optional(), adminKey: z.string().trim().optional() })
  .refine((s) => s.apiKey || s.adminKey, "Add an API key, an Admin key, or both")
  .refine((s) => !s.adminKey || s.adminKey.startsWith("sk-admin"), { message: "Admin keys start with sk-admin", path: ["adminKey"] });
type OpenAiConfig = z.infer<typeof openaiConfig>;
type OpenAiSecret = z.infer<typeof openaiSecret>;
type OCtx = ConnectorContext<OpenAiConfig, OpenAiSecret>;

const OPENAI = "https://api.openai.com/v1";

type OModel = { id: string; created?: number; owned_by?: string };
type UsageBucket = { start_time: number; results?: { input_tokens?: number; output_tokens?: number; input_cached_tokens?: number; num_model_requests?: number; model?: string | null }[] };
type CostBucket = { start_time: number; results?: { amount?: { value?: number; currency?: string } }[] };

function oheaders(ctx: OCtx, key: string) {
  return { authorization: `Bearer ${key}`, ...(ctx.config.organizationId ? { "openai-organization": ctx.config.organizationId } : {}) };
}

async function openaiModels(ctx: OCtx): Promise<DiscoveredModel[]> {
  try {
    const body = await ctx.http.json<{ data?: OModel[] }>({ url: `${OPENAI}/models`, headers: oheaders(ctx, ctx.secret.apiKey!), signal: ctx.signal });
    return (body.data ?? []).map((m) => ({ externalId: m.id, ownedBy: m.owned_by, createdAt: m.created ? new Date(m.created * 1000) : undefined }));
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) throw new ConnectorError("OpenAI rejected the API key");
    throw e;
  }
}

async function opaged<T>(ctx: OCtx, url: string): Promise<T[]> {
  const out: T[] = [];
  let page: string | undefined;
  for (let i = 0; i < 10; i++) {
    const body = await ctx.http.json<{ data?: T[]; has_more?: boolean; next_page?: string | null }>({ url: `${url}${page ? `&page=${encodeURIComponent(page)}` : ""}`, headers: oheaders(ctx, ctx.secret.adminKey!), signal: ctx.signal, timeoutMs: 30_000 });
    out.push(...(body.data ?? []));
    if (!body.has_more || !body.next_page) break;
    page = body.next_page;
  }
  return out;
}

export const openai: ConnectorDefinition<OpenAiConfig, OpenAiSecret> = {
  provider: "openai",
  displayName: "OpenAI API",
  description: "Models available to your API account, API health, and with an Admin key daily usage per model and cost. Not ChatGPT subscriptions.",
  category: "ai",
  logo: "openai",
  docsUrl: "https://platform.openai.com/docs/api-reference/usage",
  auth: { kind: "api_key" },
  configFields: [
    { key: "organizationId", label: "Organization id (optional)", kind: "text", placeholder: "org-…" },
    { key: "backfillDays", label: "Days of usage on the first sync", kind: "number", placeholder: "30", help: "Up to 31." },
  ],
  credentialFields: [
    { key: "apiKey", label: "API key", kind: "secret", placeholder: "sk-proj-…", help: "Lists models and checks the API." },
    { key: "adminKey", label: "Admin key (optional)", kind: "secret", placeholder: "sk-admin-…", help: "For usage and cost. Organization owners create it under Settings → Admin keys." },
  ],
  configSchema: openaiConfig,
  secretSchema: openaiSecret,
  capabilities: ["ai", "metrics"],
  requiredPermissions: ["An API key (read-only is enough)", "Optional: an Admin key for usage and cost"],
  minSyncIntervalSeconds: 900,
  appUrl: () => "https://platform.openai.com/usage",
  async validate(ctx) {
    if (ctx.secret.apiKey) return { ok: true, detail: `${(await openaiModels(ctx)).length} models available` };
    await opaged(ctx, `${OPENAI}/organization/costs?start_time=${Math.floor((Date.now() - DAY) / 1000)}&limit=1`);
    return { ok: true, detail: "Admin key accepted" };
  },
  async sync(ctx) {
    const notes: string[] = [];
    const models = ctx.secret.apiKey ? await openaiModels(ctx) : [];
    if (!ctx.secret.apiKey) notes.push("Add an API key to list models.");
    const state: Record<string, unknown> = {
      usage: { available: false, reason: "Usage needs an OpenAI Admin key (sk-admin-…). ChatGPT Plus or Pro subscriptions don't include API usage data." },
      cost: { available: false, reason: "Cost needs an OpenAI Admin key (sk-admin-…)." },
    };
    let metrics: DiscoveredMetric[] | undefined;
    if (ctx.secret.adminKey) {
      const todayStart = Date.parse(`${ctx.now.toISOString().slice(0, 10)}T00:00:00Z`);
      const days = ctx.lastSyncAt ? 3 : ctx.config.backfillDays;
      const startTime = Math.floor((todayStart - (days - 1) * DAY) / 1000);
      const endTime = Math.floor((todayStart + DAY) / 1000);
      const dayList = Array.from({ length: days }, (_, i) => new Date((startTime + i * 86_400) * 1000).toISOString().slice(0, 10));
      try {
        const usage = await opaged<UsageBucket>(ctx, `${OPENAI}/organization/usage/completions?start_time=${startTime}&end_time=${endTime}&bucket_width=1d&group_by=model&limit=31`);
        const costs = await opaged<CostBucket>(ctx, `${OPENAI}/organization/costs?start_time=${startTime}&end_time=${endTime}&bucket_width=1d&limit=31`);
        metrics = [];
        const perModel = new Map<string, Map<string, { input: number; cached: number; output: number; requests: number }>>();
        for (const b of usage) {
          const day = new Date(b.start_time * 1000).toISOString().slice(0, 10);
          for (const r of b.results ?? []) {
            const model = r.model ?? "other";
            const m = perModel.get(model) ?? new Map();
            const cur = m.get(day) ?? { input: 0, cached: 0, output: 0, requests: 0 };
            // input_tokens includes cached tokens; keep the two apart.
            cur.input += (r.input_tokens ?? 0) - (r.input_cached_tokens ?? 0);
            cur.cached += r.input_cached_tokens ?? 0;
            cur.output += r.output_tokens ?? 0;
            cur.requests += r.num_model_requests ?? 0;
            m.set(day, cur);
            perModel.set(model, m);
          }
        }
        for (const [k, field] of [["ai_input_tokens", "input"], ["ai_cached_tokens", "cached"], ["ai_output_tokens", "output"], ["ai_requests", "requests"]] as const) {
          const total = new Map(dayList.map((d) => [d, 0]));
          for (const [model, m] of perModel) {
            metrics.push({ key: k, dimension: model, points: dayList.map((day) => ({ day, value: m.get(day)?.[field] ?? 0 })) });
            for (const day of dayList) total.set(day, total.get(day)! + (m.get(day)?.[field] ?? 0));
          }
          metrics.push({ key: k, points: [...total].map(([day, value]) => ({ day, value })) });
        }
        const costPerDay = new Map(dayList.map((d) => [d, 0]));
        let currency = "USD";
        for (const b of costs) {
          const day = new Date(b.start_time * 1000).toISOString().slice(0, 10);
          for (const r of b.results ?? []) {
            if (r.amount?.currency) currency = r.amount.currency.toUpperCase();
            if (costPerDay.has(day)) costPerDay.set(day, costPerDay.get(day)! + (r.amount?.value ?? 0));
          }
        }
        metrics.push({ key: "ai_cost", currency, points: [...costPerDay].map(([day, value]) => ({ day, value: Math.round(value * 10_000) / 10_000 })) });
        state.usage = { available: true, reason: "From the OpenAI Usage API (completions)." };
        state.cost = { available: true };
      } catch (e) {
        if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
          state.usage = { available: false, reason: "OpenAI refused the Admin key. Only organization owners can create Admin keys." };
          state.cost = { available: false, reason: "OpenAI refused the Admin key." };
        } else throw e;
      }
    }
    state.notes = notes;
    return { models, metrics, state };
  },
};

/* OpenAI-compatible endpoints --------------------------------------------------------- */

const compatConfig = z.object({
  baseUrl: z.string().url(),
  appUrl: z.string().url().optional(),
});
const compatSecret = z.object({ apiKey: z.string().optional() });
type CompatConfig = z.infer<typeof compatConfig>;
type CompatSecret = z.infer<typeof compatSecret>;

export const openaiCompatible: ConnectorDefinition<CompatConfig, CompatSecret> = {
  provider: "openai-compatible",
  displayName: "OpenAI-compatible endpoint",
  description: "LM Studio, vLLM, llama.cpp, LocalAI, OpenRouter, Groq and other OpenAI-compatible APIs: models and health.",
  category: "ai",
  logo: "openai-compatible",
  docsUrl: "https://platform.openai.com/docs/api-reference/models/list",
  auth: { kind: "api_key" },
  configFields: [
    { key: "baseUrl", label: "API base URL", kind: "url", required: true, placeholder: "http://localhost:1234/v1", help: "The address that ends in /v1." },
    { key: "appUrl", label: "Its web interface (optional)", kind: "url" },
  ],
  credentialFields: [{ key: "apiKey", label: "API key (optional)", kind: "secret" }],
  configSchema: compatConfig,
  secretSchema: compatSecret,
  capabilities: ["ai"],
  requiredPermissions: ["Access to the models list"],
  minSyncIntervalSeconds: 300,
  privateNetwork: true,
  appUrl: (c) => c.appUrl,
  async sync(ctx) {
    const url = `${ctx.config.baseUrl.replace(/\/+$/, "")}/models`;
    let body: { data?: OModel[] };
    try {
      body = await ctx.http.json<{ data?: OModel[] }>({ url, headers: ctx.secret.apiKey ? { authorization: `Bearer ${ctx.secret.apiKey}` } : {}, signal: ctx.signal });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new ConnectorError("The endpoint refused the API key");
      if (e instanceof HttpError && e.status === 404) throw new ConnectorError("No models list at that address. The base URL usually ends in /v1");
      throw e;
    }
    return {
      models: (body.data ?? []).map((m) => ({ externalId: m.id, ownedBy: m.owned_by, createdAt: m.created ? new Date(m.created * 1000) : undefined })),
      state: { usage: { available: false, reason: "OpenAI-compatible endpoints don't report usage to other apps." }, cost: { available: false, reason: "Not reported by this endpoint." }, endpoint: new URL(ctx.config.baseUrl).host },
    };
  },
};

/* Ollama -------------------------------------------------------------------------------- */

const ollamaConfig = z.object({ baseUrl: z.string().url().default("http://localhost:11434") });
type OllamaConfig = z.infer<typeof ollamaConfig>;

type OllamaTag = { name: string; model?: string; modified_at?: string; size?: number; details?: { family?: string; parameter_size?: string; quantization_level?: string; format?: string } };

export const ollama: ConnectorDefinition<OllamaConfig, Record<string, never>> = {
  provider: "ollama",
  displayName: "Ollama",
  description: "A local Ollama server: installed models, which are loaded now, and its version.",
  category: "ai",
  logo: "ollama",
  docsUrl: "https://github.com/ollama/ollama/blob/main/docs/api.md",
  auth: { kind: "none" },
  configFields: [{ key: "baseUrl", label: "Ollama address", kind: "url", placeholder: "http://localhost:11434" }],
  credentialFields: [],
  configSchema: ollamaConfig,
  secretSchema: z.object({}).passthrough() as unknown as z.ZodType<Record<string, never>>,
  capabilities: ["ai"],
  requiredPermissions: [],
  minSyncIntervalSeconds: 120,
  privateNetwork: true,
  async sync(ctx) {
    const base = ctx.config.baseUrl.replace(/\/+$/, "");
    const [tags, running, version] = await Promise.all([
      ctx.http.json<{ models?: OllamaTag[] }>({ url: `${base}/api/tags`, signal: ctx.signal }),
      ctx.http.json<{ models?: { name: string; size_vram?: number; expires_at?: string }[] }>({ url: `${base}/api/ps`, signal: ctx.signal }).catch(() => ({ models: [] })),
      ctx.http.json<{ version?: string }>({ url: `${base}/api/version`, signal: ctx.signal }).catch(() => ({ version: undefined })),
    ]);
    const loaded = new Set((running.models ?? []).map((m) => m.name));
    return {
      models: (tags.models ?? []).map((m) => ({
        externalId: m.name,
        ownedBy: "local",
        createdAt: m.modified_at ? new Date(m.modified_at) : undefined,
        capabilities: { family: m.details?.family ?? null, parameterSize: m.details?.parameter_size ?? null, quantization: m.details?.quantization_level ?? null, sizeBytes: m.size ?? null, loaded: loaded.has(m.name) },
      })),
      state: {
        version: version.version ?? null,
        loaded: [...loaded].slice(0, 20),
        usage: { available: false, reason: "Ollama doesn't record token usage." },
        cost: { available: false, reason: "Runs on your own hardware." },
      },
    };
  },
};
