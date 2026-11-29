/**
 * Metrics: the numbers behind business, product, AI and infrastructure
 * dashboards. A metric is a daily time series per organization (or product)
 * and source: a connector (Stripe, Plausible, OpenAI usage, …) or a person
 * entering values by hand.
 *
 * Rules that keep the numbers honest:
 *  - Nothing is ever invented. A metric with no series is "not connected"
 *    (null), never zero. Zero means a source reported zero.
 *  - Amounts in different currencies are never added together. A KPI reports
 *    the business's currency and lists the others apart.
 *  - Derived values (ARR, profit, LTV) say how they were derived.
 *  - Financial series are `sensitive`: only people with finance:read see them,
 *    and AI clients never do.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { cleanText, type DiscoveredMetric } from "./connectors";
import { CommandError, notFound } from "./errors";

export type MetricUnit = "currency" | "count" | "percent" | "tokens" | "duration_ms" | "bytes";
export type MetricAggregation = "sum" | "last";
export type MetricCategory = "financial" | "growth" | "operational" | "communication" | "ai" | "infrastructure";

export type MetricDefinition = {
  key: string;
  label: string;
  unit: MetricUnit;
  /** sum: a flow per day (revenue). last: a level (MRR, customers). */
  aggregation: MetricAggregation;
  category: MetricCategory;
  sensitive: boolean;
  description: string;
  /** For coloring changes: false when going down is good (churn, open tickets, cost). */
  higherIsBetter: boolean;
};

const m = (
  key: string,
  label: string,
  unit: MetricUnit,
  aggregation: MetricAggregation,
  category: MetricCategory,
  description: string,
  opts: { sensitive?: boolean; lowerIsBetter?: boolean } = {},
): MetricDefinition => ({ key, label, unit, aggregation, category, description, sensitive: opts.sensitive ?? false, higherIsBetter: !opts.lowerIsBetter });

export const METRICS: MetricDefinition[] = [
  m("revenue", "Revenue", "currency", "sum", "financial", "Money received, before fees.", { sensitive: true }),
  m("net_revenue", "Net revenue", "currency", "sum", "financial", "Money received after fees and refunds.", { sensitive: true }),
  m("mrr", "MRR", "currency", "last", "financial", "Monthly recurring revenue of active subscriptions.", { sensitive: true }),
  m("expenses", "Expenses", "currency", "sum", "financial", "Money spent.", { sensitive: true, lowerIsBetter: true }),
  m("cash_flow", "Cash flow", "currency", "sum", "financial", "Money in minus money out, as reported by its source.", { sensitive: true }),
  m("refunds", "Refunds", "currency", "sum", "financial", "Money returned to customers.", { sensitive: true, lowerIsBetter: true }),
  m("transactions", "Transactions", "count", "sum", "financial", "Successful payments.", { sensitive: true }),
  m("subscriptions_active", "Active subscriptions", "count", "last", "financial", "Subscriptions that are active or trialing.", { sensitive: true }),
  m("marketing_spend", "Marketing spend", "currency", "sum", "financial", "Money spent on marketing.", { sensitive: true, lowerIsBetter: true }),
  m("customers_total", "Customers", "count", "last", "growth", "Customers on record."),
  m("customers_active", "Active customers", "count", "last", "growth", "Customers with an active subscription."),
  m("customers_new", "New customers", "count", "sum", "growth", "Customers added."),
  m("churn_rate", "Churn", "percent", "last", "growth", "Subscriptions canceled in the last 30 days, as a share of those active 30 days earlier.", { lowerIsBetter: true }),
  m("conversion_rate", "Conversion rate", "percent", "last", "growth", "Visitors who became customers or completed a goal."),
  m("visitors", "Visitors", "count", "sum", "growth", "Unique visitors to the website."),
  m("pageviews", "Page views", "count", "sum", "growth", "Pages viewed."),
  m("sessions", "Sessions", "count", "sum", "growth", "Website visits."),
  m("leads", "Leads", "count", "sum", "growth", "New leads."),
  m("support_tickets_open", "Open tickets", "count", "last", "operational", "Support tickets waiting.", { lowerIsBetter: true }),
  m("support_tickets_new", "New tickets", "count", "sum", "operational", "Support tickets opened.", { lowerIsBetter: true }),
  m("deployments", "Deployments", "count", "sum", "operational", "Deployments that ran."),
  m("commits", "Commits", "count", "sum", "operational", "Commits pushed to the default branch."),
  m("pull_requests_merged", "Merged pull requests", "count", "sum", "operational", "Pull requests merged."),
  m("issues_open", "Open issues", "count", "last", "operational", "Open issues in the repositories.", { lowerIsBetter: true }),
  m("email_unread", "Unread email", "count", "last", "communication", "Unread messages in the inbox.", { lowerIsBetter: true }),
  m("messages", "Messages", "count", "sum", "communication", "Messages posted in the watched channels."),
  m("ai_input_tokens", "Input tokens", "tokens", "sum", "ai", "Tokens sent to models, without cache reads."),
  m("ai_output_tokens", "Output tokens", "tokens", "sum", "ai", "Tokens models generated."),
  m("ai_cached_tokens", "Cached tokens", "tokens", "sum", "ai", "Input tokens read from or written to the prompt cache."),
  m("ai_requests", "AI requests", "count", "sum", "ai", "Model requests."),
  m("ai_tokens", "Tokens", "tokens", "sum", "ai", "Input and output tokens together, for runtimes that report only a total."),
  m("agent_messages", "Agent messages", "count", "sum", "ai", "Messages an agent runtime handled."),
  m("agent_sessions", "Agent sessions", "count", "sum", "ai", "Agent sessions started."),
  m("ai_cost", "AI cost", "currency", "sum", "ai", "What the provider charged, as it reports it.", { sensitive: true, lowerIsBetter: true }),
  m("dns_queries", "DNS queries", "count", "sum", "infrastructure", "DNS queries answered."),
  m("dns_blocked", "Blocked queries", "count", "sum", "infrastructure", "DNS queries blocked."),
  m("cpu_usage", "CPU", "percent", "last", "infrastructure", "CPU in use.", { lowerIsBetter: true }),
  m("memory_usage", "Memory", "percent", "last", "infrastructure", "Memory in use.", { lowerIsBetter: true }),
  m("disk_usage", "Disk", "percent", "last", "infrastructure", "Disk space in use.", { lowerIsBetter: true }),
];

export const METRIC_BY_KEY: ReadonlyMap<string, MetricDefinition> = new Map(METRICS.map((d) => [d.key, d]));

/** Custom metrics: `custom:sum:<slug>` (a daily flow) or `custom:last:<slug>` (a level). */
const CUSTOM_KEY = /^custom:(sum|last):[a-z0-9][a-z0-9_-]{0,58}$/;
const UNITS: MetricUnit[] = ["currency", "count", "percent", "tokens", "duration_ms", "bytes"];

/** The definition of a registry or custom key, or undefined for anything else. */
export function metricDefinition(key: string, series?: { label?: string | null; unit?: string | null; sensitive?: boolean }): MetricDefinition | undefined {
  const known = METRIC_BY_KEY.get(key);
  if (known) return known;
  const match = CUSTOM_KEY.exec(key);
  if (!match) return undefined;
  const unit = (UNITS as string[]).includes(series?.unit ?? "") ? (series!.unit as MetricUnit) : "count";
  return {
    key,
    label: series?.label || key.split(":")[2]!.replace(/[-_]/g, " "),
    unit,
    aggregation: match[1] as MetricAggregation,
    category: unit === "currency" ? "financial" : "operational",
    sensitive: series?.sensitive ?? unit === "currency",
    description: "A metric added in Command.",
    higherIsBetter: true,
  };
}

/* Days ---------------------------------------------------------------------- */

const DAY = 86_400_000;

/** The UTC date of an instant: "2026-11-29". */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = dayStart(value);
  return !Number.isNaN(d.getTime()) && utcDay(d) === value;
}

/* Scope and visibility -------------------------------------------------------- */

export type MetricScope = { organizationId?: string; productId?: string };

/**
 * Series this viewer may read: their organizations' series (financial ones only with
 * finance:read), and a shared connection's series for the people who manage it.
 */
export function visibleSeriesCondition(ctx: AuthContext): SQL {
  const s = schema.metricSeries;
  const readable = ctx.orgIdsWith("resource:read");
  const finance = ctx.orgIdsWith("finance:read");
  const managed = ctx.connectionIdsForUnassigned();
  const conditions: SQL[] = [];
  if (readable.length) conditions.push(and(inArray(s.organizationId, readable), eq(s.sensitive, false))!);
  if (finance.length) conditions.push(inArray(s.organizationId, finance));
  // Shared connections' series: the managers (instance admins) see them, never over MCP.
  if (managed.length && ctx.principal.via !== "mcp") conditions.push(and(isNull(s.organizationId), inArray(s.connectionId, managed))!);
  return conditions.length ? or(...conditions)! : eq(s.id, "__none__");
}

function scopeCondition(scope: MetricScope): SQL | undefined {
  const s = schema.metricSeries;
  return and(scope.organizationId ? eq(s.organizationId, scope.organizationId) : undefined, scope.productId ? eq(s.productId, scope.productId) : undefined);
}

/* Writing: connectors --------------------------------------------------------- */

const MAX_POINTS = 800;
const MAX_METRICS_PER_SYNC = 400;

type SeriesTarget = {
  organizationId: string | null;
  productId: string | null;
  source: "connector" | "manual";
  connectionId: string | null;
  createdByUserId?: string | null;
};

function seriesKeyOf(t: SeriesTarget, key: string, dimension: string) {
  return [t.organizationId ?? "-", t.productId ?? "-", t.source === "manual" ? "manual" : t.connectionId ?? "-", key, dimension].join("|");
}

async function ensureSeries(tx: Tx, t: SeriesTarget, def: MetricDefinition, input: { dimension: string; label?: string; currency?: string | null }): Promise<string> {
  const seriesKey = seriesKeyOf(t, def.key, input.dimension);
  const now = new Date();
  const [row] = await tx
    .insert(schema.metricSeries)
    .values({
      id: newId("metricSeries"),
      seriesKey,
      organizationId: t.organizationId,
      productId: t.productId,
      key: def.key,
      dimension: input.dimension,
      label: input.label ?? null,
      unit: def.unit,
      currency: def.unit === "currency" ? (input.currency ?? "USD").toUpperCase() : null,
      sensitive: def.sensitive,
      source: t.source,
      connectionId: t.connectionId,
      createdByUserId: t.createdByUserId ?? null,
    })
    .onConflictDoUpdate({
      target: schema.metricSeries.seriesKey,
      set: {
        updatedAt: now,
        ...(input.label ? { label: input.label } : {}),
        ...(def.unit === "currency" && input.currency ? { currency: input.currency.toUpperCase() } : {}),
      },
    })
    .returning({ id: schema.metricSeries.id });
  return row!.id;
}

async function upsertPoints(tx: Tx, seriesId: string, points: { day: string; value: number }[]) {
  const now = new Date();
  const clean = new Map<string, number>();
  for (const p of points.slice(-MAX_POINTS)) if (isDay(p.day) && Number.isFinite(p.value)) clean.set(p.day, p.value);
  const rows = [...clean].map(([day, value]) => ({ seriesId, day: dayStart(day), value, updatedAt: now }));
  for (let i = 0; i < rows.length; i += 500) {
    await tx
      .insert(schema.metricPoint)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({ target: [schema.metricPoint.seriesId, schema.metricPoint.day], set: { value: sql`excluded.value`, updatedAt: now } });
  }
  return rows.length;
}

/**
 * Write what a connector reported. The organization and product come from the connection
 * (its owner and its product setting); a connector never chooses them. Unknown keys are
 * skipped and named in the result.
 */
export async function applyMetrics(
  tx: Tx,
  connection: { id: string; ownerOrganizationId: string | null; productId: string | null },
  metrics: DiscoveredMetric[],
): Promise<{ series: number; points: number; skipped: string[] }> {
  const target: SeriesTarget = { organizationId: connection.ownerOrganizationId, productId: connection.productId, source: "connector", connectionId: connection.id };
  let series = 0;
  let points = 0;
  const skipped = new Set<string>();
  for (const metric of metrics.slice(0, MAX_METRICS_PER_SYNC)) {
    const def = metricDefinition(metric.key, { label: metric.label, unit: metric.unit });
    if (!def) {
      skipped.add(metric.key);
      continue;
    }
    const dimension = cleanText(metric.dimension ?? "", 120) ?? "";
    const currency = metric.currency && /^[A-Za-z]{3}$/.test(metric.currency) ? metric.currency : undefined;
    const id = await ensureSeries(tx, target, def, { dimension, label: cleanText(metric.label, 80), currency });
    series++;
    points += await upsertPoints(tx, id, metric.points);
  }
  return { series, points, skipped: [...skipped] };
}

/* Writing: people ------------------------------------------------------------------ */

export const manualMetricSchema = z.object({
  organizationId: z.string().min(1),
  productId: z.string().startsWith("prd_").nullish(),
  key: z.string().min(1).max(80),
  /** For custom metrics: what to call it and how to count it. */
  label: z.string().trim().max(80).optional(),
  unit: z.enum(UNITS as [MetricUnit, ...MetricUnit[]]).optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, e.g. USD")
    .optional(),
  day: z.string().refine(isDay, "Use a date (YYYY-MM-DD)"),
  value: z.number().finite().min(-1e15).max(1e15),
});

/** A value a person enters: "Expenses on Nov 1: 4,200 USD". Applies at once (people approve their own writes). */
export async function recordManualMetric(db: Tx, ctx: AuthContext, input: z.input<typeof manualMetricSchema>) {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "AI clients can't enter metric values");
  const data = manualMetricSchema.parse(input);
  const def = metricDefinition(data.key, { label: data.label, unit: data.unit });
  if (!def) throw new CommandError("invalid", "Unknown metric. Pick one from the list or add a custom metric");
  ctx.assert("metrics:write", data.organizationId);
  if (def.sensitive) ctx.assert("finance:read", data.organizationId);
  if (data.productId) {
    const [p] = await db.select({ organizationId: schema.product.organizationId }).from(schema.product).where(eq(schema.product.id, data.productId));
    if (!p || p.organizationId !== data.organizationId) throw notFound("Product");
  }
  const target: SeriesTarget = { organizationId: data.organizationId, productId: data.productId ?? null, source: "manual", connectionId: null, createdByUserId: ctx.principal.userId };
  const seriesId = await ensureSeries(db, target, def, { dimension: "", label: data.label, currency: data.currency });
  await upsertPoints(db, seriesId, [{ day: data.day, value: data.value }]);
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: data.organizationId,
    action: "metric.recorded",
    targetType: "metric_series",
    targetId: seriesId,
    result: "success",
    // The value itself stays out of the audit log: it can be financial.
    details: { key: def.key, day: data.day, productId: data.productId ?? null },
  });
  return { seriesId };
}

/** Remove one manually entered value. */
export async function deleteManualMetricPoint(db: Tx, ctx: AuthContext, input: { seriesId: string; day: string }) {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "AI clients can't change metric values");
  const [series] = await db.select().from(schema.metricSeries).where(and(eq(schema.metricSeries.id, input.seriesId), visibleSeriesCondition(ctx)));
  if (!series || series.source !== "manual" || !series.organizationId) throw notFound("Metric");
  ctx.assert("metrics:write", series.organizationId);
  if (!isDay(input.day)) throw new CommandError("invalid", "Use a date (YYYY-MM-DD)");
  await db.delete(schema.metricPoint).where(and(eq(schema.metricPoint.seriesId, series.id), eq(schema.metricPoint.day, dayStart(input.day))));
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: series.organizationId,
    action: "metric.value_removed",
    targetType: "metric_series",
    targetId: series.id,
    result: "success",
    details: { key: series.key, day: input.day },
  });
}

/** Manually entered series in a scope, with their latest values, for the "Enter values" table. */
export async function listManualMetrics(db: Tx, ctx: AuthContext, scope: MetricScope, opts: { limitPerSeries?: number } = {}) {
  const series = await db
    .select()
    .from(schema.metricSeries)
    .where(and(visibleSeriesCondition(ctx), scopeCondition(scope), eq(schema.metricSeries.source, "manual")))
    .orderBy(asc(schema.metricSeries.key));
  if (!series.length) return [];
  const points = await db
    .select()
    .from(schema.metricPoint)
    .where(inArray(schema.metricPoint.seriesId, series.map((s) => s.id)))
    .orderBy(desc(schema.metricPoint.day));
  const limit = opts.limitPerSeries ?? 12;
  return series.map((s) => {
    const def = metricDefinition(s.key, s);
    return {
      id: s.id,
      key: s.key,
      label: def?.label ?? s.key,
      unit: s.unit,
      currency: s.currency,
      productId: s.productId,
      values: points
        .filter((p) => p.seriesId === s.id)
        .slice(0, limit)
        .map((p) => ({ day: utcDay(p.day), value: p.value })),
    };
  });
}

/* Reading: KPIs ------------------------------------------------------------------------ */

export type KpiSource = { connectionId: string | null; name: string; provider: string | null };

export type Kpi = {
  key: string;
  label: string;
  unit: MetricUnit;
  currency: string | null;
  /** Sum over the window, or the latest level. */
  value: number;
  /** Same for the window before, or the level when the window started. null when unknown. */
  previous: number | null;
  deltaPct: number | null;
  series: { day: string; value: number | null }[];
  /** Last day with a reported value. */
  asOf: string | null;
  higherIsBetter: boolean;
  sources: KpiSource[];
  /** How a derived KPI was computed, e.g. "MRR × 12". */
  derived?: string;
  /** Amounts in other currencies, never added in. */
  otherCurrencies?: { currency: string; value: number }[];
};

type SeriesRow = typeof schema.metricSeries.$inferSelect & { connectionName: string | null; connectionProvider: string | null };

async function loadSeries(db: Tx, ctx: AuthContext, scope: MetricScope, keys: string[], extra?: SQL): Promise<SeriesRow[]> {
  if (!keys.length) return [];
  const s = schema.metricSeries;
  return db
    .select({
      id: s.id,
      seriesKey: s.seriesKey,
      organizationId: s.organizationId,
      productId: s.productId,
      key: s.key,
      dimension: s.dimension,
      label: s.label,
      unit: s.unit,
      currency: s.currency,
      sensitive: s.sensitive,
      source: s.source,
      connectionId: s.connectionId,
      createdByUserId: s.createdByUserId,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      connectionName: schema.connection.name,
      connectionProvider: schema.connection.provider,
    })
    .from(s)
    .leftJoin(schema.connection, eq(schema.connection.id, s.connectionId))
    .where(and(visibleSeriesCondition(ctx), scopeCondition(scope), inArray(s.key, keys), extra)) as Promise<SeriesRow[]>;
}

async function loadPoints(db: Tx, seriesIds: string[], from: Date, to: Date) {
  if (!seriesIds.length) return { inRange: [], before: [] as { seriesId: string; day: Date; value: number }[] };
  const p = schema.metricPoint;
  const [inRange, before] = await Promise.all([
    db
      .select({ seriesId: p.seriesId, day: p.day, value: p.value })
      .from(p)
      .where(and(inArray(p.seriesId, seriesIds), gte(p.day, from), lte(p.day, to))),
    // The level just before the range, so "last" metrics carry forward correctly.
    db
      .selectDistinctOn([p.seriesId], { seriesId: p.seriesId, day: p.day, value: p.value })
      .from(p)
      .where(and(inArray(p.seriesId, seriesIds), lt(p.day, from)))
      .orderBy(p.seriesId, desc(p.day)),
  ]);
  return { inRange, before };
}

function daysBetween(from: Date, count: number): string[] {
  return Array.from({ length: count }, (_, i) => utcDay(new Date(from.getTime() + i * DAY)));
}

/**
 * Daily values of one metric across several series. Sum metrics add each day's values;
 * level metrics carry each series' last value forward, then add the series together.
 * A day before any series reported anything is null, not zero.
 */
function combine(def: MetricDefinition, series: SeriesRow[], points: Awaited<ReturnType<typeof loadPoints>>, days: string[]) {
  const values = new Map<string, Map<string, number>>(); // seriesId -> day -> value
  for (const pt of points.inRange) {
    const m = values.get(pt.seriesId) ?? new Map<string, number>();
    m.set(utcDay(pt.day), pt.value);
    values.set(pt.seriesId, m);
  }
  const before = new Map(points.before.map((b) => [b.seriesId, b.value]));
  const out: (number | null)[] = days.map(() => null);
  let asOf: string | null = null;
  for (const s of series) {
    const byDay = values.get(s.id) ?? new Map<string, number>();
    let carry: number | null = def.aggregation === "last" ? (before.get(s.id) ?? null) : null;
    days.forEach((day, i) => {
      const v = byDay.get(day);
      if (v !== undefined && (!asOf || day > asOf)) asOf = day;
      if (def.aggregation === "sum") {
        if (v !== undefined) out[i] = (out[i] ?? 0) + v;
        // A sum series that has reported before counts its silent days as zero once it exists.
        else if (s.createdAt && utcDay(s.createdAt) <= day && byDay.size) out[i] = out[i] ?? 0;
      } else {
        if (v !== undefined) carry = v;
        if (carry !== null) out[i] = (out[i] ?? 0) + carry;
      }
    });
  }
  return { values: out, asOf };
}

const sumOf = (xs: (number | null)[]) => (xs.some((x) => x !== null) ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : null);
const lastOf = (xs: (number | null)[]) => {
  for (let i = xs.length - 1; i >= 0; i--) if (xs[i] !== null) return xs[i]!;
  return null;
};

/**
 * KPIs for a scope over the last `days` days (ending today, UTC), with the previous window
 * for comparison. Keys with no visible series are absent from the result: not zero.
 */
export async function getMetricKpis(
  db: Tx,
  ctx: AuthContext,
  scope: MetricScope,
  opts: { keys: string[]; days: number; currency?: string; now?: Date; connectionIds?: string[] },
): Promise<Record<string, Kpi>> {
  const now = opts.now ?? new Date();
  const days = Math.max(1, Math.min(366, Math.round(opts.days)));
  const end = dayStart(utcDay(now));
  const start = new Date(end.getTime() - (days - 1) * DAY);
  const prevStart = new Date(start.getTime() - days * DAY);
  const series = await loadSeries(db, ctx, scope, opts.keys, opts.connectionIds?.length ? inArray(schema.metricSeries.connectionId, opts.connectionIds) : undefined);
  if (!series.length) return {};
  const points = await loadPoints(db, series.map((s) => s.id), prevStart, end);
  const windowDays = daysBetween(start, days);
  const prevDays = daysBetween(prevStart, days);
  const out: Record<string, Kpi> = {};

  for (const key of opts.keys) {
    const ofKey = series.filter((s) => s.key === key && s.dimension === "");
    const forDimensionTotal = ofKey.length ? ofKey : series.filter((s) => s.key === key);
    if (!forDimensionTotal.length) continue;
    const def = metricDefinition(key, forDimensionTotal[0]);
    if (!def) continue;
    // Currency: the requested one when present, else the most common. Others are listed apart.
    let pool = forDimensionTotal;
    let currency: string | null = null;
    const otherCurrencies: { currency: string; value: number }[] = [];
    if (def.unit === "currency") {
      const counts = new Map<string, number>();
      for (const s of forDimensionTotal) counts.set(s.currency ?? "USD", (counts.get(s.currency ?? "USD") ?? 0) + 1);
      currency = opts.currency && counts.has(opts.currency) ? opts.currency : ([...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD");
      pool = forDimensionTotal.filter((s) => (s.currency ?? "USD") === currency);
      for (const c of counts.keys()) {
        if (c === currency) continue;
        const others = combine(def, forDimensionTotal.filter((s) => (s.currency ?? "USD") === c), points, windowDays);
        const v = def.aggregation === "sum" ? sumOf(others.values) : lastOf(others.values);
        if (v !== null) otherCurrencies.push({ currency: c, value: v });
      }
    }
    const current = combine(def, pool, points, windowDays);
    const prev = combine(def, pool, points, prevDays);
    const value = def.aggregation === "sum" ? sumOf(current.values) : lastOf(current.values);
    if (value === null) continue;
    const previous = def.aggregation === "sum" ? sumOf(prev.values) : (lastOf(prev.values) ?? null);
    out[key] = {
      key,
      label: def.label,
      unit: def.unit,
      currency,
      value,
      previous,
      deltaPct: previous !== null && previous !== 0 ? ((value - previous) / Math.abs(previous)) * 100 : null,
      series: windowDays.map((day, i) => ({ day, value: current.values[i] ?? null })),
      asOf: current.asOf,
      higherIsBetter: def.higherIsBetter,
      sources: dedupeSources(pool),
      ...(otherCurrencies.length ? { otherCurrencies } : {}),
    };
  }
  return out;
}

function dedupeSources(series: SeriesRow[]): KpiSource[] {
  const seen = new Map<string, KpiSource>();
  for (const s of series) {
    const k = s.connectionId ?? `manual`;
    if (!seen.has(k)) seen.set(k, { connectionId: s.connectionId, name: s.connectionName ?? (s.source === "manual" ? "Entered in Command" : "A removed connection"), provider: s.connectionProvider });
  }
  return [...seen.values()];
}

export type MetricBreakdownRow = { label: string; connectionId: string | null; provider: string | null; value: number; series: { day: string; value: number | null }[] };

/**
 * One metric split by dimension (tokens per model) or by source (cost per provider), over
 * the last `days` days. Only series this viewer can see.
 */
export async function getMetricBreakdown(
  db: Tx,
  ctx: AuthContext,
  scope: MetricScope,
  opts: { key: string; days: number; by: "dimension" | "connection"; currency?: string; now?: Date; connectionIds?: string[] },
): Promise<{ unit: MetricUnit | null; currency: string | null; rows: MetricBreakdownRow[] }> {
  const now = opts.now ?? new Date();
  const days = Math.max(1, Math.min(366, Math.round(opts.days)));
  const end = dayStart(utcDay(now));
  const start = new Date(end.getTime() - (days - 1) * DAY);
  let series = await loadSeries(db, ctx, scope, [opts.key], opts.connectionIds?.length ? inArray(schema.metricSeries.connectionId, opts.connectionIds) : undefined);
  if (!series.length) return { unit: null, currency: null, rows: [] };
  const def = metricDefinition(opts.key, series[0])!;
  let currency: string | null = null;
  if (def.unit === "currency") {
    currency = opts.currency ?? series[0]!.currency ?? "USD";
    series = series.filter((s) => (s.currency ?? "USD") === currency);
  }
  // By dimension: per-dimension series only (the total row would count twice).
  if (opts.by === "dimension") {
    const withDimension = series.filter((s) => s.dimension !== "");
    if (withDimension.length) series = withDimension;
  } else {
    const totals = series.filter((s) => s.dimension === "");
    // A source that reports only per-dimension series still counts, once.
    const covered = new Set(totals.map((s) => s.connectionId));
    series = [...totals, ...series.filter((s) => s.dimension !== "" && !covered.has(s.connectionId))];
  }
  const points = await loadPoints(db, series.map((s) => s.id), start, end);
  const windowDays = daysBetween(start, days);
  const groups = new Map<string, SeriesRow[]>();
  for (const s of series) {
    const k = opts.by === "dimension" ? s.dimension || "(total)" : s.connectionId ?? "manual";
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const rows: MetricBreakdownRow[] = [];
  for (const [k, group] of groups) {
    const combined = combine(def, group, points, windowDays);
    const value = def.aggregation === "sum" ? sumOf(combined.values) : lastOf(combined.values);
    if (value === null) continue;
    const first = group[0]!;
    rows.push({
      label: opts.by === "dimension" ? k : first.connectionName ?? (first.source === "manual" ? "Entered in Command" : "A removed connection"),
      connectionId: first.connectionId,
      provider: first.connectionProvider,
      value,
      series: windowDays.map((day, i) => ({ day, value: combined.values[i] ?? null })),
    });
  }
  rows.sort((a, b) => b.value - a.value);
  return { unit: def.unit, currency, rows };
}

/** Which metric keys have at least one visible series in a scope. */
export async function availableMetricKeys(db: Tx, ctx: AuthContext, scope: MetricScope): Promise<string[]> {
  const rows = await db
    .selectDistinct({ key: schema.metricSeries.key })
    .from(schema.metricSeries)
    .where(and(visibleSeriesCondition(ctx), scopeCondition(scope)));
  return rows.map((r) => r.key);
}
