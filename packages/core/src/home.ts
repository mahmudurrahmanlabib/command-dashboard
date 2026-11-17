/**
 * Read models for Home, the organization dashboard and the dashboards list:
 * per-organization health roll-ups, what pending change sets would add to
 * each organization (the "Proposed" items), context for down resources and
 * recently resolved incidents, and dashboard summaries.
 *
 * Everything is filtered the same way the catalog is: resources by
 * visibleResourceCondition, organization-owned rows by orgIdsWith(...), and
 * change sets by listChangeSets' own visibility rule. Provider text (names,
 * incident titles) is returned as data and must be rendered as text.
 */
import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { listChangeSets } from "./changesets/apply";
import { operationSchema } from "./changesets/operations";
import { notFound } from "./errors";
import { listDashboards } from "./dashboards";
import type { HealthScope } from "./health";
import { parseStoredLayout } from "./layout";
import { clientNames, toPendingProposal, type PendingProposal } from "./overview";

const DAY = 86_400_000;

/* Per-organization health ------------------------------------------------- */

export type OrgHealth = { uptimePct: number | null; openIssues: number; critical: number };

/** Uptime over the last `days` and open incidents, per organization the viewer can see. */
export async function getOrgHealthRollup(db: Tx, ctx: AuthContext, opts: { days?: number } = {}): Promise<Record<string, OrgHealth>> {
  const since = new Date(Date.now() - (opts.days ?? 30) * DAY);
  const c = schema.uptimeCheck;
  const r = schema.resource;
  const base = and(visibleResourceCondition(ctx), eq(r.status, "active"), isNotNull(r.organizationId));
  const [uptime, incidents] = await Promise.all([
    db
      .select({
        orgId: r.organizationId,
        total: sql<number>`count(*)::int`,
        up: sql<number>`count(*) filter (where ${c.ok})::int`,
      })
      .from(c)
      .innerJoin(r, eq(r.id, c.resourceId))
      .where(and(base, gte(c.checkedAt, since)))
      .groupBy(r.organizationId),
    db
      .select({ orgId: r.organizationId, severity: schema.incident.severity, n: sql<number>`count(*)::int` })
      .from(schema.incident)
      .innerJoin(r, eq(r.id, schema.incident.resourceId))
      .where(and(base, eq(schema.incident.status, "open")))
      .groupBy(r.organizationId, schema.incident.severity),
  ]);
  const out: Record<string, OrgHealth> = {};
  const get = (id: string) => (out[id] ??= { uptimePct: null, openIssues: 0, critical: 0 });
  for (const u of uptime) if (u.orgId && u.total) get(u.orgId).uptimePct = Math.round((u.up / u.total) * 10_000) / 100;
  for (const i of incidents) {
    if (!i.orgId) continue;
    get(i.orgId).openIssues += i.n;
    if (i.severity === "critical") get(i.orgId).critical += i.n;
  }
  return out;
}

/* Pending change sets, by organization ------------------------------------ */

export type ProposedResource = {
  changeSetId: string;
  reviewPath: string;
  /** null for a resource the change set registers (it doesn't exist yet). */
  resourceId: string | null;
  organizationId: string;
  /** An existing product, or null (no product, or one the same change set creates). */
  productId: string | null;
  /** Where it is now; null/null for Unassigned or a new resource. */
  currentOrganizationId: string | null;
  currentProductId: string | null;
  displayName: string;
  type: string;
  url: string | null;
  expiresAt: string | null;
  hostingProvider: string | null;
  hostingRegion: string | null;
};

export type OrgPending = {
  proposals: PendingProposal[];
  /** Resources the proposals would place in this organization (or move between its products). */
  resources: ProposedResource[];
  /** How many resources would newly join the organization. */
  newResources: number;
  products: number;
  rules: number;
  dashboards: number;
};

/**
 * What the viewer's pending change sets would do to each organization. Used
 * to show proposed items dashed ("Proposed") until a human approves them.
 */
export async function getPendingByOrg(db: Tx, ctx: AuthContext): Promise<Record<string, OrgPending>> {
  const sets = await listChangeSets(db, ctx, { status: "pending", limit: 50 });
  if (!sets.length) return {};
  const rows = await db
    .select({ id: schema.changeSet.id, operations: schema.changeSet.operations })
    .from(schema.changeSet)
    .where(inArray(schema.changeSet.id, sets.map((s) => s.id)));
  const opsBySet = new Map(rows.map((r) => [r.id, Array.isArray(r.operations) ? (r.operations as unknown[]) : []]));
  const names = await clientNames(db, sets.map((s) => s.createdByClientId ?? ""));

  const parsed = sets.map((cs) => ({
    cs,
    ops: (opsBySet.get(cs.id) ?? []).map((o) => operationSchema.safeParse(o)).flatMap((p) => (p.success ? [p.data] : [])),
  }));
  const resourceIds = [...new Set(parsed.flatMap(({ ops }) => ops.flatMap((o) => (o.op === "assign_resource" ? [o.resourceId] : []))))];
  const r = schema.resource;
  const found = resourceIds.length
    ? await db
        .select({
          id: r.id,
          displayName: r.displayName,
          type: r.type,
          url: r.url,
          organizationId: r.organizationId,
          productId: r.productId,
          expiresAt: r.expiresAt,
          hostingProvider: r.hostingProvider,
          hostingRegion: r.hostingRegion,
        })
        .from(r)
        .where(and(inArray(r.id, resourceIds), visibleResourceCondition(ctx)))
    : [];
  const byId = new Map(found.map((x) => [x.id, x]));

  const out: Record<string, OrgPending> = {};
  const forOrg = (orgId: string) => {
    if (!ctx.can("org:read", orgId)) return null;
    return (out[orgId] ??= { proposals: [], resources: [], newResources: 0, products: 0, rules: 0, dashboards: 0 });
  };
  const realProduct = (id: string | null | undefined) => (id && !id.startsWith("$") ? id : null);

  for (const { cs, ops } of parsed) {
    const proposal = toPendingProposal(cs, names);
    const touched = new Set<string>();
    for (const op of ops) {
      if (op.op === "update_dashboard") {
        for (const id of cs.validation?.organizationIds ?? []) {
          const o = forOrg(id);
          if (o) {
            o.dashboards++;
            touched.add(id);
          }
        }
        continue;
      }
      const org = forOrg(op.organizationId);
      if (!org) continue;
      touched.add(op.organizationId);
      switch (op.op) {
        case "assign_resource": {
          const res = byId.get(op.resourceId);
          if (!res) break; // Not visible to this viewer: counted nowhere, shown nowhere.
          // Two proposals placing the same resource count it once (the newest, listed first, wins).
          if (org.resources.some((x) => x.resourceId === res.id)) break;
          const productId = realProduct(op.productId);
          if (res.organizationId !== op.organizationId) org.newResources++;
          else if (res.productId === productId) break; // No change.
          org.resources.push({
            changeSetId: cs.id,
            reviewPath: cs.reviewPath,
            resourceId: res.id,
            organizationId: op.organizationId,
            productId,
            currentOrganizationId: res.organizationId,
            currentProductId: res.productId,
            displayName: res.displayName,
            type: res.type,
            url: res.url,
            expiresAt: res.expiresAt?.toISOString() ?? null,
            hostingProvider: res.hostingProvider,
            hostingRegion: res.hostingRegion,
          });
          break;
        }
        case "register_resource":
          org.newResources++;
          org.resources.push({
            changeSetId: cs.id,
            reviewPath: cs.reviewPath,
            resourceId: null,
            organizationId: op.organizationId,
            productId: realProduct(op.productId),
            currentOrganizationId: null,
            currentProductId: null,
            displayName: op.displayName,
            type: op.type,
            url: op.url ?? null,
            expiresAt: null,
            hostingProvider: null,
            hostingRegion: null,
          });
          break;
        case "create_product":
          org.products++;
          break;
        case "create_rule":
          org.rules++;
          break;
        case "create_dashboard":
          org.dashboards++;
          break;
      }
    }
    for (const id of touched) out[id]?.proposals.push(proposal);
  }
  return out;
}

/* Down resources and recent incidents -------------------------------------- */

export type ResourceHealthContext = {
  id: string;
  organizationId: string | null;
  hostingProvider: string | null;
  hostingRegion: string | null;
  /** HTTP status of the latest check, when there is one. */
  lastStatusCode: number | null;
  lastOk: boolean | null;
  /** When the current run of failed checks started (null when the latest check passed). */
  downSince: string | null;
};

/** Where a resource lives and how its latest checks went, for alert rows like "502 on the last check · since 10:12 · DigitalOcean sgp1". */
export async function getResourceHealthContext(db: Tx, ctx: AuthContext, ids: string[]): Promise<Record<string, ResourceHealthContext>> {
  const unique = [...new Set(ids)].slice(0, 100);
  if (!unique.length) return {};
  const r = schema.resource;
  const c = schema.uptimeCheck;
  const resources = await db
    .select({ id: r.id, organizationId: r.organizationId, hostingProvider: r.hostingProvider, hostingRegion: r.hostingRegion })
    .from(r)
    .where(and(inArray(r.id, unique), visibleResourceCondition(ctx)));
  if (!resources.length) return {};
  const visible = resources.map((x) => x.id);
  const since = new Date(Date.now() - 90 * DAY);
  const [latest, streaks] = await Promise.all([
    db
      .selectDistinctOn([c.resourceId], { resourceId: c.resourceId, ok: c.ok, statusCode: c.statusCode })
      .from(c)
      .where(and(inArray(c.resourceId, visible), gte(c.checkedAt, since)))
      .orderBy(c.resourceId, desc(c.checkedAt)),
    db
      .select({
        resourceId: c.resourceId,
        // Fully qualified on purpose: Drizzle drops table names in single-table selects.
        downSince: sql<Date | null>`min(${c.checkedAt}) filter (where not ${c.ok} and ${c.checkedAt} > coalesce((select max(c2.checked_at) from uptime_check c2 where c2.resource_id = "uptime_check"."resource_id" and c2.ok), 'epoch'::timestamptz))`,
      })
      .from(c)
      .where(and(inArray(c.resourceId, visible), gte(c.checkedAt, since)))
      .groupBy(c.resourceId),
  ]);
  const last = new Map(latest.map((l) => [l.resourceId, l]));
  const streak = new Map(streaks.map((s) => [s.resourceId, s.downSince]));
  return Object.fromEntries(
    resources.map((x) => {
      const l = last.get(x.id);
      const s = streak.get(x.id);
      return [
        x.id,
        {
          ...x,
          lastStatusCode: l?.statusCode ?? null,
          lastOk: l ? l.ok : null,
          downSince: l && !l.ok && s ? new Date(s).toISOString() : null,
        },
      ];
    }),
  );
}

export type ResolvedIncident = { id: string; title: string; severity: "critical" | "warning" | "info"; startedAt: string; resolvedAt: string; resourceId: string; resourceName: string };

/** Incidents resolved in the last `days`, newest first. Titles are provider text. */
export async function getRecentlyResolvedIncidents(db: Tx, ctx: AuthContext, scope: HealthScope, opts: { days?: number; limit?: number } = {}): Promise<ResolvedIncident[]> {
  const i = schema.incident;
  const r = schema.resource;
  const rows = await db
    .select({ id: i.id, title: i.title, severity: i.severity, startedAt: i.startedAt, resolvedAt: i.resolvedAt, resourceId: i.resourceId, resourceName: r.displayName })
    .from(i)
    .innerJoin(r, eq(r.id, i.resourceId))
    .where(
      and(
        visibleResourceCondition(ctx),
        eq(r.status, "active"),
        scope.organizationId ? eq(r.organizationId, scope.organizationId) : undefined,
        scope.productId ? eq(r.productId, scope.productId) : undefined,
        eq(i.status, "resolved"),
        isNotNull(i.resolvedAt),
        gte(i.resolvedAt, new Date(Date.now() - (opts.days ?? 7) * DAY)),
      ),
    )
    .orderBy(desc(i.resolvedAt))
    .limit(opts.limit ?? 3);
  return rows.map((x) => ({ ...x, startedAt: x.startedAt.toISOString(), resolvedAt: x.resolvedAt!.toISOString() }));
}

/* Dashboards ---------------------------------------------------------------- */

export type DashboardSummary = {
  id: string;
  organizationId: string;
  title: string;
  description: string | null;
  revision: number;
  updatedAt: Date;
  sections: string[];
  widgets: number;
  widgetTypes: Record<string, number>;
  /** Who saved the current revision; "you" is decided by the caller from userId. */
  editedBy: { userId: string | null; name: string | null; via: string } | null;
};

/** Dashboards the viewer can read (optionally in one organization), with what's on them and who last edited them. */
export async function listDashboardSummaries(db: Tx, ctx: AuthContext, organizationId?: string): Promise<DashboardSummary[]> {
  const list = await listDashboards(db, ctx, organizationId);
  if (!list.length) return [];
  const ids = list.map((d) => d.id);
  const [layouts, versions] = await Promise.all([
    db.select({ id: schema.dashboard.id, layout: schema.dashboard.layout }).from(schema.dashboard).where(inArray(schema.dashboard.id, ids)),
    db
      .select({
        dashboardId: schema.dashboardVersion.dashboardId,
        revision: schema.dashboardVersion.revision,
        userId: schema.dashboardVersion.createdByUserId,
        name: schema.user.name,
        via: schema.dashboardVersion.createdVia,
      })
      .from(schema.dashboardVersion)
      .leftJoin(schema.user, eq(schema.user.id, schema.dashboardVersion.createdByUserId))
      .where(inArray(schema.dashboardVersion.dashboardId, ids)),
  ]);
  const layoutById = new Map(layouts.map((l) => [l.id, parseStoredLayout(l.layout)]));
  return list.map((d) => {
    const layout = layoutById.get(d.id);
    const v = versions.find((x) => x.dashboardId === d.id && x.revision === d.revision);
    const widgetTypes: Record<string, number> = {};
    for (const w of layout?.widgets ?? []) widgetTypes[w.type] = (widgetTypes[w.type] ?? 0) + 1;
    return {
      id: d.id,
      organizationId: d.organizationId,
      title: d.title,
      description: d.description,
      revision: d.revision,
      updatedAt: d.updatedAt,
      sections: (layout?.sections ?? []).map((s) => s.title),
      widgets: layout?.widgets.length ?? 0,
      widgetTypes,
      editedBy: v ? { userId: v.userId, name: v.name, via: v.via } : null,
    };
  });
}

/** Who saved a dashboard's current revision. */
export async function getDashboardEditor(db: Tx, ctx: AuthContext, dashboardId: string) {
  const [row] = await db
    .select({ organizationId: schema.dashboard.organizationId, revision: schema.dashboard.revision })
    .from(schema.dashboard)
    .where(eq(schema.dashboard.id, dashboardId));
  if (!row || !ctx.can("dashboard:read", row.organizationId)) throw notFound("Dashboard");
  const [v] = await db
    .select({ userId: schema.dashboardVersion.createdByUserId, name: schema.user.name, via: schema.dashboardVersion.createdVia, at: schema.dashboardVersion.createdAt })
    .from(schema.dashboardVersion)
    .leftJoin(schema.user, eq(schema.user.id, schema.dashboardVersion.createdByUserId))
    .where(and(eq(schema.dashboardVersion.dashboardId, dashboardId), eq(schema.dashboardVersion.revision, row.revision)));
  return v ?? null;
}

/* Members --------------------------------------------------------------------- */

/** People in an organization and their roles (from command.yaml), for anyone who can read the organization. */
export async function listOrgMembers(db: Tx, ctx: AuthContext, organizationId: string) {
  if (!ctx.can("org:read", organizationId)) throw notFound("Organization");
  return db
    .select({ id: schema.member.id, userId: schema.user.id, role: schema.member.role, name: schema.user.name, username: schema.user.username })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.user.id, schema.member.userId))
    .where(eq(schema.member.organizationId, organizationId))
    .orderBy(schema.user.name);
}
