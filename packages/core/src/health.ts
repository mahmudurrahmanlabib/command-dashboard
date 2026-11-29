/**
 * Health read models for dashboards: domain expiry, uptime, concurrent issues
 * and hosting. Every query is limited to resources the viewer can see
 * (visibleResourceCondition), then to the requested organization or product.
 *
 * The data comes from connectors (expiry dates, hosting, monitor results) and
 * from Command's own checks. Provider text such as incident titles is
 * untrusted and must be rendered as text.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";

export type HealthScope = { organizationId?: string; productId?: string };

const DAY = 86_400_000;

function scoped(ctx: AuthContext, scope: HealthScope) {
  return and(
    visibleResourceCondition(ctx),
    eq(schema.resource.status, "active"),
    scope.organizationId ? eq(schema.resource.organizationId, scope.organizationId) : undefined,
    scope.productId ? eq(schema.resource.productId, scope.productId) : undefined,
  );
}

/* Domain expiry ----------------------------------------------------------- */

export type DomainExpiry = {
  items: { id: string; name: string; expiresAt: string; daysLeft: number }[];
  total: number;
  expired: number;
  /** Expiring within `warnDays` (not yet expired). */
  soon: number;
  warnDays: number;
};

export async function getDomainExpiry(db: Tx, ctx: AuthContext, scope: HealthScope, opts: { limit?: number; warnDays?: number } = {}): Promise<DomainExpiry> {
  const warnDays = opts.warnDays ?? 30;
  const rows = await db
    .select({ id: schema.resource.id, name: schema.resource.displayName, expiresAt: schema.resource.expiresAt })
    .from(schema.resource)
    .where(and(scoped(ctx, scope), eq(schema.resource.type, "domain"), isNotNull(schema.resource.expiresAt)))
    .orderBy(asc(schema.resource.expiresAt));
  const now = Date.now();
  const all = rows.map((r) => ({
    id: r.id,
    name: r.name,
    expiresAt: r.expiresAt!.toISOString(),
    daysLeft: Math.floor((r.expiresAt!.getTime() - now) / DAY),
  }));
  return {
    items: all.slice(0, opts.limit ?? 6),
    total: all.length,
    expired: all.filter((d) => d.daysLeft < 0).length,
    soon: all.filter((d) => d.daysLeft >= 0 && d.daysLeft <= warnDays).length,
    warnDays,
  };
}

/* Uptime ------------------------------------------------------------------ */

export type Uptime = {
  days: number;
  /** null when nothing was checked in the window. */
  overallPct: number | null;
  /** Up / down right now, from each resource's latest check. */
  upNow: number;
  downNow: number;
  series: { day: string; pct: number | null }[];
  resources: { id: string; name: string; pct: number; lastOk: boolean; lastCheckedAt: string; avgLatencyMs: number | null }[];
};

export async function getUptime(db: Tx, ctx: AuthContext, scope: HealthScope, opts: { days?: number } = {}): Promise<Uptime> {
  const days = opts.days ?? 30;
  const since = new Date(Date.now() - days * DAY);
  const where = and(scoped(ctx, scope), gte(schema.uptimeCheck.checkedAt, since));
  const c = schema.uptimeCheck;

  const perResource = await db
    .select({
      id: schema.resource.id,
      name: schema.resource.displayName,
      total: sql<number>`count(*)::int`,
      up: sql<number>`count(*) filter (where ${c.ok})::int`,
      avgLatency: sql<number | null>`round(avg(${c.latencyMs}) filter (where ${c.ok}))::int`,
      lastCheckedAt: sql<Date>`max(${c.checkedAt})`,
    })
    .from(c)
    .innerJoin(schema.resource, eq(schema.resource.id, c.resourceId))
    .where(where)
    .groupBy(schema.resource.id, schema.resource.displayName);

  const latest = perResource.length
    ? await db
        .selectDistinctOn([c.resourceId], { resourceId: c.resourceId, ok: c.ok })
        .from(c)
        .where(and(inArray(c.resourceId, perResource.map((r) => r.id)), gte(c.checkedAt, since)))
        .orderBy(c.resourceId, desc(c.checkedAt))
    : [];
  const latestOk = new Map(latest.map((l) => [l.resourceId, l.ok]));

  const daily = await db
    .select({
      day: sql<string>`to_char(date_trunc('day', ${c.checkedAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
      total: sql<number>`count(*)::int`,
      up: sql<number>`count(*) filter (where ${c.ok})::int`,
    })
    .from(c)
    .innerJoin(schema.resource, eq(schema.resource.id, c.resourceId))
    .where(where)
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const series: Uptime["series"] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
    const d = byDay.get(day);
    series.push({ day, pct: d && d.total ? round2((d.up / d.total) * 100) : null });
  }

  const total = perResource.reduce((n, r) => n + r.total, 0);
  const up = perResource.reduce((n, r) => n + r.up, 0);
  const resources = perResource
    .map((r) => ({
      id: r.id,
      name: r.name,
      pct: round2((r.up / r.total) * 100),
      lastOk: latestOk.get(r.id) ?? true,
      lastCheckedAt: new Date(r.lastCheckedAt).toISOString(),
      avgLatencyMs: r.avgLatency,
    }))
    .sort((a, b) => Number(a.lastOk) - Number(b.lastOk) || a.pct - b.pct);
  return {
    days,
    overallPct: total ? round2((up / total) * 100) : null,
    upNow: resources.filter((r) => r.lastOk).length,
    downNow: resources.filter((r) => !r.lastOk).length,
    series,
    resources,
  };
}

/* Concurrent issues -------------------------------------------------------- */

export type Issues = {
  days: number;
  open: { id: string; title: string; severity: "critical" | "warning" | "info"; startedAt: string; resourceId: string; resourceName: string }[];
  openCount: number;
  bySeverity: { critical: number; warning: number; info: number };
  /** Open incidents at each point in time: the "concurrent issues" line. */
  series: { at: string; open: number }[];
  peak: { open: number; at: string | null };
  resolvedInWindow: number;
  /** Mean time to resolve, in minutes, for incidents resolved in the window. */
  mttrMinutes: number | null;
};

export async function getIssues(db: Tx, ctx: AuthContext, scope: HealthScope, opts: { days?: number } = {}): Promise<Issues> {
  const days = opts.days ?? 7;
  const now = Date.now();
  const since = new Date(now - days * DAY);
  const i = schema.incident;
  const rows = await db
    .select({
      id: i.id,
      title: i.title,
      severity: i.severity,
      status: i.status,
      startedAt: i.startedAt,
      resolvedAt: i.resolvedAt,
      resourceId: i.resourceId,
      resourceName: schema.resource.displayName,
    })
    .from(i)
    .innerJoin(schema.resource, eq(schema.resource.id, i.resourceId))
    .where(and(scoped(ctx, scope), lte(i.startedAt, new Date(now)), or(isNull(i.resolvedAt), gte(i.resolvedAt, since))))
    .orderBy(desc(i.startedAt));

  const open = rows.filter((r) => r.status === "open");
  const bySeverity = { critical: 0, warning: 0, info: 0 };
  for (const r of open) bySeverity[r.severity]++;

  // One point per 6 hours: the most incidents open at the same moment inside that window,
  // so short incidents still show up. The count can only rise when an incident starts,
  // so checking the window's start and every start inside it is enough.
  const openAt = (t: number) => rows.filter((r) => r.startedAt.getTime() <= t && (!r.resolvedAt || r.resolvedAt.getTime() > t)).length;
  const buckets = days * 4;
  const width = (now - since.getTime()) / buckets;
  const series: Issues["series"] = [];
  let peak: Issues["peak"] = { open: 0, at: null };
  for (let b = 0; b < buckets; b++) {
    const t0 = since.getTime() + b * width;
    const t1 = t0 + width;
    let max = openAt(t0);
    let maxAt = t0;
    for (const r of rows) {
      const s = r.startedAt.getTime();
      if (s > t0 && s < t1) {
        const n = openAt(s);
        if (n > max) [max, maxAt] = [n, s];
      }
    }
    series.push({ at: new Date(t0).toISOString(), open: max });
    if (max > peak.open) peak = { open: max, at: new Date(maxAt).toISOString() };
  }

  const resolved = rows.filter((r) => r.resolvedAt && r.resolvedAt.getTime() >= since.getTime());
  const mttr = resolved.length
    ? Math.round(resolved.reduce((n, r) => n + (r.resolvedAt!.getTime() - r.startedAt.getTime()), 0) / resolved.length / 60_000)
    : null;

  return {
    days,
    open: open.slice(0, 8).map((r) => ({
      id: r.id,
      title: r.title,
      severity: r.severity,
      startedAt: r.startedAt.toISOString(),
      resourceId: r.resourceId,
      resourceName: r.resourceName,
    })),
    openCount: open.length,
    bySeverity,
    series,
    peak,
    resolvedInWindow: resolved.length,
    mttrMinutes: mttr,
  };
}

/* Hosting ----------------------------------------------------------------- */

const INSTANCE_TYPES = ["application", "website", "server", "container", "service"] as const;

export type Hosting = {
  total: number;
  providers: { provider: string; count: number; regions: { region: string; count: number }[] }[];
};

export async function getHosting(db: Tx, ctx: AuthContext, scope: HealthScope): Promise<Hosting> {
  const rows = await db
    .select({
      provider: schema.resource.hostingProvider,
      region: schema.resource.hostingRegion,
      count: sql<number>`count(*)::int`,
    })
    .from(schema.resource)
    .where(and(scoped(ctx, scope), inArray(schema.resource.type, [...INSTANCE_TYPES])))
    .groupBy(schema.resource.hostingProvider, schema.resource.hostingRegion);
  const providers = new Map<string, Hosting["providers"][number]>();
  for (const r of rows) {
    const name = r.provider ?? "Not reported";
    const p = providers.get(name) ?? { provider: name, count: 0, regions: [] };
    p.count += r.count;
    p.regions.push({ region: r.region ?? "Unknown region", count: r.count });
    providers.set(name, p);
  }
  const list = [...providers.values()]
    .map((p) => ({ ...p, regions: p.regions.sort((a, b) => b.count - a.count) }))
    .sort((a, b) => (a.provider === "Not reported" ? 1 : b.provider === "Not reported" ? -1 : b.count - a.count));
  return { total: list.reduce((n, p) => n + p.count, 0), providers: list };
}

/* Summary ----------------------------------------------------------------- */

export type HealthSummary = { expiry: DomainExpiry; uptime: Uptime; issues: Issues; hosting: Hosting };

/** All four read models for one scope, e.g. the home page across every organization the viewer can see. */
export async function getHealthSummary(db: Tx, ctx: AuthContext, scope: HealthScope = {}): Promise<HealthSummary> {
  // Sequential on purpose: one connection, no concurrent queries on a transaction client.
  const expiry = await getDomainExpiry(db, ctx, scope);
  const uptime = await getUptime(db, ctx, scope, { days: 30 });
  const issues = await getIssues(db, ctx, scope, { days: 7 });
  const hosting = await getHosting(db, ctx, scope);
  return { expiry, uptime, issues, hosting };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
