/**
 * Read models (and one write) for the catalog screens: the product page, the
 * resource page and the Products / Resources lists.
 *
 * Authorization is the same as everywhere else in core: every resource query
 * filters by visibleResourceCondition, anything an organization owns by
 * ctx.can / orgIdsWith, and change sets by their own visibility rule
 * (getChangeSet). Inaccessible ids are "not found". Provider metadata and
 * names stay untrusted text; nothing here interprets them. Moving a resource
 * uses assignResources (organize.ts); getMoveTargets says where it can go.
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { CommandError, notFound } from "./errors";
import { getChangeSet } from "./changesets/apply";
import { parseStoredLayout } from "./layout";
import { looksLikeInstructions } from "./organize";
import { assistantName, clientNames } from "./overview";
import { readFact, ruleMatchSchema, type RuleMatch } from "./rules";
import { RESOURCE_TYPES, WIDGETS } from "./widgets";
import type { ResourceRow } from "./catalog";
import { canChangeResource } from "./resource-admin";
import { providerMetadata, readResourceDetails } from "./resource-details";

const r = schema.resource;
const DAY = 86_400_000;

/* -------------------------------------------------------------------------- */
/* Resources with provenance                                                  */
/* -------------------------------------------------------------------------- */

/** How a resource got where it is, for "Placed here by". */
export type CatalogPlacement =
  | { kind: "unassigned" }
  | { kind: "manual"; by: string | null; at: Date | null }
  | { kind: "rule"; ruleId: string; ruleName: string | null; condition: FactCondition | null }
  | { kind: "ai"; assistant: string; changeSetId: string | null; approvedBy: string | null; approvedByYou: boolean; at: Date | null };

export type FactCondition = { fact: string; op: "equals" | "in"; value: string | string[] };

export type CatalogResource = ResourceRow & {
  externalId: string | null;
  /** The connection's provider ("docker", "cloudflare") for synced resources. */
  provider: string | null;
  hostingProvider: string | null;
  hostingRegion: string | null;
  expiresAt: Date | null;
  assignedAt: Date | null;
  assignedByRuleId: string | null;
  updatedAt: Date;
  createdByUserId: string | null;
  placement: CatalogPlacement;
};

const columns = {
  id: r.id,
  type: r.type,
  displayName: r.displayName,
  url: r.url,
  description: r.description,
  source: r.source,
  status: r.status,
  organizationId: r.organizationId,
  productId: r.productId,
  connectionId: r.connectionId,
  assignedVia: r.assignedVia,
  metadata: r.metadata,
  lastSyncedAt: r.lastSyncedAt,
  createdAt: r.createdAt,
  externalId: r.externalId,
  provider: schema.connection.provider,
  hostingProvider: r.hostingProvider,
  hostingRegion: r.hostingRegion,
  expiresAt: r.expiresAt,
  assignedAt: r.assignedAt,
  assignedByRuleId: r.assignedByRuleId,
  updatedAt: r.updatedAt,
  createdByUserId: r.createdByUserId,
  icon: r.icon,
  productIcon: sql<string | null>`(select "product"."icon" from "product" where "product"."id" = "resource"."product_id")`,
};

type RawResource = Omit<CatalogResource, "placement">;

async function selectResources(db: Tx, where: SQL | undefined, limit = 500): Promise<RawResource[]> {
  return (await db
    .select(columns)
    .from(r)
    .leftJoin(schema.connection, eq(schema.connection.id, r.connectionId))
    .where(where)
    .orderBy(asc(r.type), asc(r.displayName))
    .limit(limit)) as RawResource[];
}

async function userNames(db: Tx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const rows = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, unique));
  return new Map(rows.map((u) => [u.id, u.name]));
}

type ChangeSetInfo = {
  id: string;
  title: string;
  status: string;
  createdAt: Date;
  createdVia: string;
  appliedAt: Date | null;
  reviewedAt: Date | null;
  reviewedByUserId: string | null;
  createdByUserId: string;
  /** "Claude", "ChatGPT", … for AI proposals; null when proposed in the UI. */
  assistant: string | null;
  changes: number;
  operations: unknown[];
  result: { created?: Record<string, string[]>; rulesAssigned?: number } | null;
};

/** Change sets by id, only those the viewer may see (getChangeSet's rule). */
async function visibleChangeSets(db: Tx, ctx: AuthContext, ids: (string | null | undefined)[]): Promise<Map<string, ChangeSetInfo>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, ChangeSetInfo>();
  if (!unique.length) return out;
  const visible: string[] = [];
  for (const id of unique) {
    try {
      await getChangeSet(db, ctx, id);
      visible.push(id);
    } catch (e) {
      if (!(e instanceof CommandError && e.code === "not_found")) throw e;
    }
  }
  if (!visible.length) return out;
  const rows = await db.select().from(schema.changeSet).where(inArray(schema.changeSet.id, visible));
  const names = await clientNames(db, rows.map((row) => row.createdByClientId ?? ""));
  for (const row of rows) {
    const raw = row.createdByClientId ? names.get(row.createdByClientId) ?? null : null;
    out.set(row.id, {
      id: row.id,
      title: row.title,
      status: row.status,
      createdAt: row.createdAt,
      createdVia: row.createdVia,
      appliedAt: row.appliedAt,
      reviewedAt: row.reviewedAt,
      reviewedByUserId: row.reviewedByUserId,
      createdByUserId: row.createdByUserId,
      assistant: row.createdVia === "mcp" ? assistantName(raw) ?? "Your AI" : null,
      changes: Array.isArray(row.operations) ? row.operations.length : 0,
      operations: Array.isArray(row.operations) ? row.operations : [],
      result: (row.result as ChangeSetInfo["result"]) ?? null,
    });
  }
  return out;
}

/** Rules by id, only in organizations the viewer can read. */
async function visibleRules(db: Tx, ctx: AuthContext, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const readable = ctx.orgIdsWith("resource:read");
  if (!unique.length || !readable.length) return new Map<string, typeof schema.rule.$inferSelect>();
  const rows = await db
    .select()
    .from(schema.rule)
    .where(and(inArray(schema.rule.id, unique), inArray(schema.rule.organizationId, readable)));
  return new Map(rows.map((row) => [row.id, row]));
}

export function firstCondition(match: unknown): FactCondition | null {
  const parsed = ruleMatchSchema.safeParse(match);
  const c = parsed.success ? parsed.data.conditions[0] : undefined;
  return c ? { fact: c.fact, op: c.op, value: c.value } : null;
}

async function withPlacements(db: Tx, ctx: AuthContext, rows: RawResource[]): Promise<CatalogResource[]> {
  if (!rows.length) return [];
  const ids = rows.map((x) => x.id);
  // The latest assignment / registration event per resource: who did it, and through which change set.
  const events = await db
    .selectDistinctOn([schema.auditEvent.targetId], {
      targetId: schema.auditEvent.targetId,
      at: schema.auditEvent.at,
      actorUserId: schema.auditEvent.actorUserId,
      via: schema.auditEvent.via,
      details: schema.auditEvent.details,
    })
    .from(schema.auditEvent)
    .where(
      and(
        eq(schema.auditEvent.targetType, "resource"),
        inArray(schema.auditEvent.targetId, ids),
        inArray(schema.auditEvent.action, ["resource.assigned", "resource.registered"]),
      ),
    )
    .orderBy(schema.auditEvent.targetId, desc(schema.auditEvent.at));
  const eventFor = new Map(events.map((e) => [e.targetId!, e]));
  const changeSetIdOf = (id: string) => {
    const v = eventFor.get(id)?.details?.changeSetId;
    return typeof v === "string" ? v : null;
  };
  const [rules, sets] = await Promise.all([
    visibleRules(db, ctx, rows.map((x) => x.assignedByRuleId)),
    visibleChangeSets(db, ctx, rows.map((x) => changeSetIdOf(x.id))),
  ]);
  const names = await userNames(db, [
    ...events.map((e) => e.actorUserId),
    ...rows.map((x) => x.createdByUserId),
    ...[...sets.values()].map((s) => s.reviewedByUserId),
  ]);

  return rows.map((x) => {
    let placement: CatalogPlacement;
    const event = eventFor.get(x.id);
    if (!x.organizationId) placement = { kind: "unassigned" };
    else if (x.assignedVia === "rule" && x.assignedByRuleId) {
      const rule = rules.get(x.assignedByRuleId);
      placement = { kind: "rule", ruleId: x.assignedByRuleId, ruleName: rule?.name ?? null, condition: rule ? firstCondition(rule.match) : null };
    } else if (x.assignedVia === "ai") {
      const cs = sets.get(changeSetIdOf(x.id) ?? "");
      placement = {
        kind: "ai",
        assistant: cs?.assistant ?? "Your AI",
        changeSetId: cs?.id ?? null,
        approvedBy: cs?.reviewedByUserId ? names.get(cs.reviewedByUserId) ?? null : null,
        approvedByYou: !!cs && cs.reviewedByUserId === ctx.principal.userId,
        at: cs?.appliedAt ?? x.assignedAt,
      };
    } else {
      const actor = event?.actorUserId ?? x.createdByUserId;
      placement = { kind: "manual", by: actor ? names.get(actor) ?? null : null, at: event?.at ?? x.assignedAt ?? x.createdAt };
    }
    return { ...x, placement };
  });
}

/* -------------------------------------------------------------------------- */
/* Resources list                                                             */
/* -------------------------------------------------------------------------- */

export const catalogFilterSchema = z.object({
  /** undefined = every organization the viewer can see, plus Unassigned. */
  organizationId: z.string().max(64).optional(),
  productId: z.string().startsWith("prd_").optional(),
  type: z.enum(RESOURCE_TYPES).optional(),
  status: z.enum(["active", "missing"]).optional(),
  query: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(500).default(300),
});
export type CatalogFilter = z.input<typeof catalogFilterSchema>;

/**
 * Resources for the Resources page, with provenance, plus counts by type and
 * status (ignoring the type/status filters, so the filter pills can show them).
 */
export async function listCatalogResources(db: Tx, ctx: AuthContext, input: CatalogFilter = {}) {
  const f = catalogFilterSchema.parse(input);
  const base: SQL[] = [visibleResourceCondition(ctx)];
  if (f.organizationId) base.push(eq(r.organizationId, f.organizationId));
  if (f.productId) base.push(eq(r.productId, f.productId));
  if (f.query) {
    const like = `%${f.query.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    base.push(or(ilike(r.displayName, like), ilike(r.url, like), ilike(r.description, like), ilike(r.externalId, like))!);
  }
  const filtered = [...base];
  if (f.type) filtered.push(eq(r.type, f.type));
  if (f.status) filtered.push(eq(r.status, f.status));

  const [rows, groups] = await Promise.all([
    selectResources(db, and(...filtered), f.limit),
    db
      .select({ type: r.type, status: r.status, n: sql<number>`count(*)::int` })
      .from(r)
      .where(and(...base))
      .groupBy(r.type, r.status),
  ]);
  const byType: Record<string, number> = {};
  const byStatus = { active: 0, missing: 0 };
  /** Everything in scope (organization and search), ignoring the type and status filters. */
  const scope = { total: 0, missing: 0, unassigned: 0 };
  for (const g of groups) {
    if (!f.status || g.status === f.status) byType[g.type] = (byType[g.type] ?? 0) + g.n;
    if (!f.type || g.type === f.type) byStatus[g.status] += g.n;
    scope.total += g.n;
    if (g.status === "missing") scope.missing += g.n;
  }
  if (!f.organizationId) {
    const [u] = await db.select({ n: sql<number>`count(*)::int` }).from(r).where(and(...base, isNull(r.organizationId)));
    scope.unassigned = u?.n ?? 0;
  }
  /** How many match every filter (items holds at most `limit` of them). */
  const total = Object.entries(byStatus).reduce((n, [k, v]) => n + (!f.status || k === f.status ? v : 0), 0);
  return { items: await withPlacements(db, ctx, rows), total, byType, byStatus, scope };
}

/* -------------------------------------------------------------------------- */
/* Products list                                                              */
/* -------------------------------------------------------------------------- */

export type ProductCard = {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  logo: string | null;
  /** The product's own app or site, opened from its card. */
  url: string | null;
  canOrganize: boolean;
  resources: { id: string; name: string; type: string; status: "active" | "missing"; issue: "critical" | "warning" | "info" | null }[];
  counts: Record<string, number>;
  missing: number;
  openIssues: number;
};

/**
 * Products the viewer can see (optionally in one organization), with their
 * resources and open issues, plus the organizations where they may create one.
 */
export async function listProductCards(db: Tx, ctx: AuthContext, organizationId?: string): Promise<{ products: ProductCard[]; canCreateIn: string[] }> {
  const orgIds = ctx.orgIdsWith("resource:read").filter((id) => !organizationId || id === organizationId);
  const canCreateIn = ctx.principal.via === "mcp" ? [] : orgIds.filter((id) => ctx.can("resource:organize", id));
  return { products: await productCards(db, ctx, orgIds), canCreateIn };
}

async function productCards(db: Tx, ctx: AuthContext, orgIds: string[]): Promise<ProductCard[]> {
  if (!orgIds.length) return [];
  const products = await db
    .select({
      id: schema.product.id,
      organizationId: schema.product.organizationId,
      name: schema.product.name,
      description: schema.product.description,
      logo: schema.product.icon,
      url: schema.product.url,
    })
    .from(schema.product)
    .where(inArray(schema.product.organizationId, orgIds))
    .orderBy(asc(schema.product.name));
  if (!products.length) return [];
  const productIds = products.map((p) => p.id);
  const resources = await db
    .select({ id: r.id, productId: r.productId, name: r.displayName, type: r.type, status: r.status })
    .from(r)
    .where(and(visibleResourceCondition(ctx), inArray(r.productId, productIds)))
    .orderBy(asc(r.type), asc(r.displayName));
  const incidents = resources.length
    ? await db
        .select({ resourceId: schema.incident.resourceId, severity: schema.incident.severity })
        .from(schema.incident)
        .where(and(eq(schema.incident.status, "open"), inArray(schema.incident.resourceId, resources.map((x) => x.id))))
    : [];
  const rank = { critical: 3, warning: 2, info: 1 } as const;
  const worst = new Map<string, "critical" | "warning" | "info">();
  for (const i of incidents) {
    const prev = worst.get(i.resourceId);
    if (!prev || rank[i.severity] > rank[prev]) worst.set(i.resourceId, i.severity);
  }
  return products.map((p) => {
    const mine = resources.filter((x) => x.productId === p.id);
    const counts: Record<string, number> = {};
    for (const x of mine) counts[x.type] = (counts[x.type] ?? 0) + 1;
    return {
      ...p,
      canOrganize: ctx.can("resource:organize", p.organizationId),
      resources: mine.map((x) => ({ id: x.id, name: x.name, type: x.type, status: x.status, issue: worst.get(x.id) ?? null })),
      counts,
      missing: mine.filter((x) => x.status === "missing").length,
      openIssues: incidents.filter((i) => mine.some((x) => x.id === i.resourceId)).length,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Dashboards that show a product or resource                                 */
/* -------------------------------------------------------------------------- */

export type DashboardMention = { id: string; title: string; sections: string[] };

/**
 * Dashboards in an organization whose layout refers to the product, or shows
 * the resource (directly, through its product, or in a resource list whose
 * filter matches it). Each with the section titles where it appears.
 */
export async function dashboardsShowing(
  db: Tx,
  ctx: AuthContext,
  organizationId: string | null,
  target: { productId?: string | null; resource?: { id: string; type: string; productId: string | null } },
): Promise<DashboardMention[]> {
  if (!organizationId || !ctx.can("dashboard:read", organizationId)) return [];
  const rows = await db
    .select({ id: schema.dashboard.id, title: schema.dashboard.title, layout: schema.dashboard.layout })
    .from(schema.dashboard)
    .where(eq(schema.dashboard.organizationId, organizationId))
    .orderBy(asc(schema.dashboard.title));
  const productId = target.productId ?? target.resource?.productId ?? null;
  const out: DashboardMention[] = [];
  for (const d of rows) {
    const layout = parseStoredLayout(d.layout);
    const sections = new Set<string>();
    for (const w of layout.widgets) {
      const refs = WIDGETS.get(w.type)?.referencedIds(w.config) ?? { productIds: [], resourceIds: [] };
      let hit = false;
      if (productId && refs.productIds.includes(productId)) hit = true;
      if (target.resource) {
        const res = target.resource;
        if (w.resourceId === res.id || refs.resourceIds.includes(res.id)) hit = true;
        if (w.type === "resource-list") {
          const cfg = w.config as { productId?: string; resourceType?: string };
          if ((!cfg.productId || cfg.productId === res.productId) && (!cfg.resourceType || cfg.resourceType === res.type)) hit = true;
        }
      }
      if (hit) sections.add(layout.sections.find((s) => s.id === w.sectionId)?.title ?? "");
    }
    if (sections.size) out.push({ id: d.id, title: d.title, sections: [...sections].filter(Boolean) });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Product page                                                               */
/* -------------------------------------------------------------------------- */

export type ProductRule = {
  id: string;
  name: string;
  enabled: boolean;
  match: RuleMatch | null;
  provider: string | null;
  placed: number;
  createdVia: string;
  /** Who wrote it: a person's name, or the assistant's for AI proposals. */
  author: string | null;
  approvedBy: string | null;
  approvedByYou: boolean;
  changeSetId: string | null;
};

export type ActivityItem =
  | { kind: "approved"; at: Date; changeSetId: string; assistant: string | null; by: string | null; byYou: boolean }
  | { kind: "proposed"; at: Date; changeSetId: string; assistant: string | null; changes: number; via: string; status: string }
  | { kind: "sync"; at: Date; provider: string; connectionName: string; detail: string | null; found: { type: string; count: number }[] }
  | { kind: "created"; at: Date; by: string | null; name: string }
  | { kind: "added"; at: Date; by: string | null; resourceId: string; resourceName: string }
  | { kind: "moved"; at: Date; by: string | null; resourceId: string; resourceName: string }
  | { kind: "rule-placed"; at: Date; resourceId: string; resourceName: string; ruleName: string | null }
  | { kind: "logo"; at: Date; by: string | null; removed: boolean };

export type AppliedBanner = {
  changeSetId: string;
  at: Date;
  assistant: string | null;
  changes: number;
  joined: number;
  newRules: { condition: FactCondition | null; resourceType: string | null }[];
};

function connectionDetail(provider: string, config: unknown, resources: { metadata: Record<string, unknown> }[]): string | null {
  const cfg = (config ?? {}) as Record<string, unknown>;
  if (typeof cfg.host === "string") return cfg.host;
  if (provider === "cloudflare") {
    const names = [...new Set(resources.map((x) => readFact(x.metadata, "cloudflare.accountName")).filter(Boolean))];
    if (names.length === 1) return `account ${names[0]}`;
  }
  if (provider === "docker") {
    const hosts = [...new Set(resources.map((x) => readFact(x.metadata, "docker.host")).filter(Boolean))];
    if (hosts.length === 1) return hosts[0]!;
  }
  return null;
}

function opTouchesProduct(op: unknown, productId: string, created: Record<string, string[]> | undefined) {
  const o = op as { op?: string; productId?: string | null };
  if ((o.op === "assign_resource" || o.op === "create_rule" || o.op === "register_resource") && o.productId === productId) return true;
  return o.op === "create_product" && !!created?.product?.includes(productId);
}

/** Everything the product page shows besides health: resources with provenance, rules, dashboards, activity. */
export async function getProductOverview(db: Tx, ctx: AuthContext, productId: string) {
  const [product] = await db.select().from(schema.product).where(eq(schema.product.id, productId));
  if (!product || !ctx.can("resource:read", product.organizationId)) throw notFound("Product");
  const [org] = await db
    .select({ id: schema.organization.id, name: schema.organization.name, logo: schema.organization.logo })
    .from(schema.organization)
    .where(eq(schema.organization.id, product.organizationId));

  const raw = await selectResources(db, and(visibleResourceCondition(ctx), eq(r.productId, productId)));
  const resources = await withPlacements(db, ctx, raw);
  const resourceIds = resources.map((x) => x.id);

  // Rules that place resources in this product.
  const ruleRows = await db
    .select()
    .from(schema.rule)
    .where(and(eq(schema.rule.productId, productId), eq(schema.rule.organizationId, product.organizationId)))
    .orderBy(asc(schema.rule.priority), asc(schema.rule.createdAt));
  const placed = ruleRows.length
    ? await db
        .select({ ruleId: r.assignedByRuleId, n: sql<number>`count(*)::int` })
        .from(r)
        .where(and(visibleResourceCondition(ctx), inArray(r.assignedByRuleId, ruleRows.map((x) => x.id))))
        .groupBy(r.assignedByRuleId)
    : [];
  const matches = ruleRows.map((x) => ruleMatchSchema.safeParse(x.match).data ?? null);
  const connIds = [...new Set([...matches.map((m) => m?.connectionId), ...resources.map((x) => x.connectionId)].filter((x): x is string => !!x))];
  const connections = connIds.length
    ? await db
        .select({ id: schema.connection.id, provider: schema.connection.provider, name: schema.connection.name, config: schema.connection.config, lastSyncAt: schema.connection.lastSyncAt })
        .from(schema.connection)
        .where(inArray(schema.connection.id, connIds))
    : [];
  const connById = new Map(connections.map((c) => [c.id, c]));

  // Audit events about the product and its resources, in its organization.
  const audit = await db
    .select()
    .from(schema.auditEvent)
    .where(
      and(
        eq(schema.auditEvent.organizationId, product.organizationId),
        or(
          and(eq(schema.auditEvent.targetType, "product"), eq(schema.auditEvent.targetId, productId)),
          resourceIds.length
            ? and(
                eq(schema.auditEvent.targetType, "resource"),
                inArray(schema.auditEvent.targetId, resourceIds),
                inArray(schema.auditEvent.action, ["resource.registered", "resource.assigned", "resource.assigned_by_rule"]),
              )
            : undefined,
        ),
      ),
    )
    .orderBy(desc(schema.auditEvent.at))
    .limit(100);

  // Change sets that touched this product: from rules, assignments and the audit trail.
  const candidateSets = await db
    .select({ id: schema.changeSet.id, operations: schema.changeSet.operations, result: schema.changeSet.result })
    .from(schema.changeSet)
    .where(sql`${product.organizationId} = any(${schema.changeSet.organizationIds})`)
    .orderBy(desc(schema.changeSet.createdAt))
    .limit(100);
  const touching = candidateSets
    .filter((cs) => (cs.operations ?? []).some((op) => opTouchesProduct(op, productId, (cs.result as ChangeSetInfo["result"])?.created)))
    .map((cs) => cs.id);
  const sets = await visibleChangeSets(db, ctx, [...touching, ...ruleRows.map((x) => x.changeSetId)]);

  const names = await userNames(db, [
    ...ruleRows.map((x) => x.createdByUserId),
    ...audit.map((a) => a.actorUserId),
    ...[...sets.values()].flatMap((s) => [s.reviewedByUserId, s.createdByUserId]),
  ]);

  const rules: ProductRule[] = ruleRows.map((x, i) => {
    const cs = x.changeSetId ? sets.get(x.changeSetId) : undefined;
    const match = matches[i] ?? null;
    return {
      id: x.id,
      name: x.name,
      enabled: x.enabled,
      match,
      provider: match ? connById.get(match.connectionId)?.provider ?? null : null,
      placed: placed.find((p) => p.ruleId === x.id)?.n ?? 0,
      createdVia: x.createdVia,
      author: cs?.assistant ?? (x.createdByUserId ? names.get(x.createdByUserId) ?? null : null),
      approvedBy: cs?.reviewedByUserId ? names.get(cs.reviewedByUserId) ?? null : null,
      approvedByYou: !!cs && cs.reviewedByUserId === ctx.principal.userId,
      changeSetId: cs?.id ?? null,
    };
  });

  // The applied banner: the latest change set applied here in the last day.
  let applied: AppliedBanner | null = null;
  const recent = [...sets.values()]
    .filter((s) => s.status === "applied" && s.appliedAt && Date.now() - s.appliedAt.getTime() < DAY && touching.includes(s.id))
    .sort((a, b) => b.appliedAt!.getTime() - a.appliedAt!.getTime())[0];
  if (recent) {
    const createdRules = recent.result?.created?.rule ?? [];
    const directly = recent.operations.filter((op) => {
      const o = op as { op?: string; productId?: string | null };
      return (o.op === "assign_resource" || o.op === "register_resource") && o.productId === productId;
    }).length;
    const byRules = resources.filter((x) => x.assignedByRuleId && createdRules.includes(x.assignedByRuleId)).length;
    applied = {
      changeSetId: recent.id,
      at: recent.appliedAt!,
      assistant: recent.assistant,
      changes: recent.changes,
      joined: directly + byRules,
      newRules: recent.operations
        .filter((op) => (op as { op?: string; productId?: string }).op === "create_rule" && (op as { productId?: string }).productId === productId)
        .map((op) => {
          const m = ruleMatchSchema.safeParse((op as { match?: unknown }).match).data;
          return { condition: m ? firstCondition(m) : null, resourceType: m?.resourceType ?? null };
        }),
    };
  }

  // Activity: change sets, syncs, and the audit trail, newest first.
  const activity: ActivityItem[] = [];
  for (const cs of sets.values()) {
    if (!touching.includes(cs.id)) continue;
    activity.push({ kind: "proposed", at: cs.createdAt, changeSetId: cs.id, assistant: cs.assistant, changes: cs.changes, via: cs.createdVia, status: cs.status });
    if (cs.status === "applied" && (cs.appliedAt ?? cs.reviewedAt)) {
      activity.push({
        kind: "approved",
        at: (cs.appliedAt ?? cs.reviewedAt)!,
        changeSetId: cs.id,
        assistant: cs.assistant,
        by: cs.reviewedByUserId ? names.get(cs.reviewedByUserId) ?? null : null,
        byYou: cs.reviewedByUserId === ctx.principal.userId,
      });
    }
  }
  for (const c of connections) {
    const mine = resources.filter((x) => x.connectionId === c.id && x.status === "active");
    if (!c.lastSyncAt || !mine.length) continue;
    const found: Record<string, number> = {};
    for (const x of mine) found[x.type] = (found[x.type] ?? 0) + 1;
    activity.push({
      kind: "sync",
      at: c.lastSyncAt,
      provider: c.provider,
      connectionName: c.name,
      detail: connectionDetail(c.provider, c.config, mine),
      found: Object.entries(found).map(([type, n]) => ({ type, count: n })),
    });
  }
  const nameOf = (id: string | null | undefined) => resources.find((x) => x.id === id)?.displayName ?? "A resource";
  let sawCreated = false;
  for (const a of audit) {
    const details = a.details ?? {};
    const by = a.actorUserId ? names.get(a.actorUserId) ?? null : null;
    const inChangeSet = typeof details.changeSetId === "string";
    switch (a.action) {
      case "product.created":
        if (!inChangeSet) activity.push({ kind: "created", at: a.at, by, name: product.name });
        sawCreated = true;
        break;
      case "product.logo_changed":
      case "product.logo_removed":
        activity.push({ kind: "logo", at: a.at, by, removed: a.action.endsWith("removed") });
        break;
      case "resource.registered":
        if (!inChangeSet) activity.push({ kind: "added", at: a.at, by, resourceId: a.targetId!, resourceName: nameOf(a.targetId) });
        break;
      case "resource.assigned":
        if (!inChangeSet && details.productId === productId) activity.push({ kind: "moved", at: a.at, by, resourceId: a.targetId!, resourceName: nameOf(a.targetId) });
        break;
      case "resource.assigned_by_rule":
        if (details.productId === productId) {
          const rule = ruleRows.find((x) => x.id === details.ruleId);
          activity.push({ kind: "rule-placed", at: a.at, resourceId: a.targetId!, resourceName: nameOf(a.targetId), ruleName: rule?.name ?? null });
        }
        break;
    }
  }
  if (!sawCreated) activity.push({ kind: "created", at: product.createdAt, by: null, name: product.name });
  // Newest first. Events of one approval share a transaction, so their clocks can be a moment
  // apart in either direction: within a few seconds, order by cause instead (proposed, approved, placed).
  activity.sort((a, b) => (Math.abs(b.at.getTime() - a.at.getTime()) < 5000 ? order(a) - order(b) : b.at.getTime() - a.at.getTime()));

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  return {
    product: { id: product.id, organizationId: product.organizationId, name: product.name, description: product.description, logo: product.icon, createdAt: product.createdAt },
    organization: org ?? { id: product.organizationId, name: "", logo: null },
    resources,
    joinedToday: resources.filter((x) => (x.assignedAt ?? x.createdAt) >= startOfToday).length,
    rules,
    applied,
    dashboards: await dashboardsShowing(db, ctx, product.organizationId, { productId }),
    activity: activity.slice(0, 10),
    canOrganize: ctx.can("resource:organize", product.organizationId),
  };
}

/** Newest-first rank for events at (almost) the same moment: effects above their causes. */
function order(a: ActivityItem) {
  return { "rule-placed": 0, moved: 0, approved: 1, proposed: 2, added: 3, logo: 3, sync: 4, created: 5 }[a.kind];
}

/* -------------------------------------------------------------------------- */
/* Resource page                                                              */
/* -------------------------------------------------------------------------- */

/** One provider fact. `instructionLike` marks text that reads like a prompt injection (it's still only text). */
export type Fact = { key: string; value: string; rules: number; instructionLike: boolean };

/** Provider metadata flattened to dotted keys ("docker.labels.com.docker.compose.project"), values as plain text. */
export function flattenFacts(metadata: Record<string, unknown>, limit = 200): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const walk = (value: unknown, path: string, depth: number) => {
    if (out.length >= limit) return;
    if (value && typeof value === "object" && !Array.isArray(value) && depth < 6) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, path ? `${path}.${k}` : k, depth + 1);
      return;
    }
    let text: string;
    if (Array.isArray(value)) text = value.every((v) => v === null || typeof v !== "object") ? value.map(String).join(", ") : JSON.stringify(value);
    else if (value === null || value === undefined) text = "";
    else if (typeof value === "object") text = JSON.stringify(value);
    else text = String(value);
    out.push({ key: path, value: text.length > 500 ? `${text.slice(0, 500)}…` : text });
  };
  walk(metadata ?? {}, "", 0);
  return out;
}

export type HistoryItem =
  | { kind: "found"; at: Date; provider: string | null; detail: string | null }
  | { kind: "added"; at: Date; by: string | null; assistant: string | null; changeSetId: string | null }
  | { kind: "waited"; from: Date; to: Date | null }
  | { kind: "proposed"; at: Date; assistant: string | null; changeSetId: string; rule: FactCondition | null; reason: string | null }
  | { kind: "approved"; at: Date; changeSetId: string; by: string | null; byYou: boolean }
  | { kind: "rule-created"; at: Date; by: string | null; rule: FactCondition | null }
  | { kind: "placed"; at: Date; by: string | null; how: "rule" | "ai" | "manual"; target: string }
  | { kind: "missing"; at: Date; provider: string | null };

export async function getResourceOverview(db: Tx, ctx: AuthContext, resourceId: string) {
  const [raw] = await selectResources(db, and(eq(r.id, resourceId), visibleResourceCondition(ctx)), 1);
  if (!raw) throw notFound("Resource");
  const [resource] = await withPlacements(db, ctx, [raw]);
  const res = resource!;

  const [org] = res.organizationId
    ? await db.select({ id: schema.organization.id, name: schema.organization.name, logo: schema.organization.logo }).from(schema.organization).where(eq(schema.organization.id, res.organizationId))
    : [];
  const [product] = res.productId
    ? await db.select({ id: schema.product.id, name: schema.product.name, logo: schema.product.icon }).from(schema.product).where(eq(schema.product.id, res.productId))
    : [];
  const [conn] = res.connectionId
    ? await db
        .select({ id: schema.connection.id, provider: schema.connection.provider, name: schema.connection.name, config: schema.connection.config, lastSyncAt: schema.connection.lastSyncAt, ownerOrganizationId: schema.connection.ownerOrganizationId })
        .from(schema.connection)
        .where(eq(schema.connection.id, res.connectionId))
    : [];
  // The connection's name is shown to people who can see the connection; everyone else sees only its provider.
  const connectionVisible =
    !!conn && (ctx.canManageConnection(conn.id) || (!!conn.ownerOrganizationId && ctx.can("connection:read", conn.ownerOrganizationId)));
  const connection = conn
    ? { id: conn.id, provider: conn.provider, name: connectionVisible ? conn.name : null, detail: connectionDetail(conn.provider, conn.config, [res]), lastSyncAt: conn.lastSyncAt }
    : null;

  // Facts, and which visible rules match on each one.
  const readable = ctx.orgIdsWith("resource:read");
  const allRules = res.connectionId && readable.length
    ? await db.select().from(schema.rule).where(and(inArray(schema.rule.organizationId, readable), eq(schema.rule.enabled, true)))
    : [];
  const usage = new Map<string, number>();
  for (const rule of allRules) {
    const m = ruleMatchSchema.safeParse(rule.match).data;
    if (!m || m.connectionId !== res.connectionId || (m.resourceType && m.resourceType !== res.type)) continue;
    for (const c of m.conditions) {
      const actual = readFact(res.metadata, c.fact);
      if (actual !== undefined && (c.op === "equals" ? actual === c.value : c.value.includes(actual))) usage.set(c.fact, (usage.get(c.fact) ?? 0) + 1);
    }
  }
  const facts: Fact[] = flattenFacts(providerMetadata(res.metadata)).map((f) => ({ ...f, rules: usage.get(f.key) ?? 0, instructionLike: looksLikeInstructions(f.value) }));
  if (res.externalId) facts.push({ key: "externalId", value: res.externalId, rules: 0, instructionLike: looksLikeInstructions(res.externalId) });

  // History: the audit trail about this resource, in organizations the viewer can read (or system events).
  const audit = await db
    .select()
    .from(schema.auditEvent)
    .where(
      and(
        eq(schema.auditEvent.targetType, "resource"),
        eq(schema.auditEvent.targetId, res.id),
        readable.length ? or(isNull(schema.auditEvent.organizationId), inArray(schema.auditEvent.organizationId, readable)) : isNull(schema.auditEvent.organizationId),
      ),
    )
    .orderBy(asc(schema.auditEvent.at))
    .limit(50);
  const ruleIds = audit.map((a) => a.details?.ruleId).filter((x): x is string => typeof x === "string");
  const rules = await visibleRules(db, ctx, [...ruleIds, res.assignedByRuleId]);
  const sets = await visibleChangeSets(db, ctx, [
    ...audit.map((a) => (typeof a.details?.changeSetId === "string" ? a.details.changeSetId : null)),
    ...[...rules.values()].map((x) => x.changeSetId),
  ]);
  const names = await userNames(db, [
    ...audit.map((a) => a.actorUserId),
    ...[...sets.values()].map((s) => s.reviewedByUserId),
    ...[...rules.values()].map((x) => x.createdByUserId),
    res.createdByUserId,
  ]);
  const targetNames = await placeNames(db, ctx, audit);

  const history: HistoryItem[] = [];
  const emittedSets = new Set<string>();
  const emitChangeSet = (cs: ChangeSetInfo, rule: FactCondition | null, reason: string | null) => {
    if (emittedSets.has(cs.id)) return;
    emittedSets.add(cs.id);
    history.push({ kind: "proposed", at: cs.createdAt, assistant: cs.assistant, changeSetId: cs.id, rule, reason });
    if (cs.reviewedAt || cs.appliedAt) {
      history.push({
        kind: "approved",
        at: (cs.appliedAt ?? cs.reviewedAt)!,
        changeSetId: cs.id,
        by: cs.reviewedByUserId ? names.get(cs.reviewedByUserId) ?? null : null,
        byYou: cs.reviewedByUserId === ctx.principal.userId,
      });
    }
  };

  const registered = audit.find((a) => a.action === "resource.registered");
  if (res.source === "connector") history.push({ kind: "found", at: res.createdAt, provider: res.provider, detail: connection?.detail ?? null });
  else {
    const csId = typeof registered?.details?.changeSetId === "string" ? registered.details.changeSetId : null;
    const cs = csId ? sets.get(csId) : undefined;
    if (cs) emitChangeSet(cs, null, null);
    history.push({
      kind: "added",
      at: registered?.at ?? res.createdAt,
      by: (registered?.actorUserId ?? res.createdByUserId) ? names.get((registered?.actorUserId ?? res.createdByUserId)!) ?? null : null,
      assistant: res.source === "ai" ? cs?.assistant ?? "Your AI" : null,
      changeSetId: cs?.id ?? null,
    });
  }

  const placements = audit.filter((a) => a.action === "resource.assigned" || a.action === "resource.assigned_by_rule");
  if (res.source === "connector") {
    const first = placements[0];
    history.push({ kind: "waited", from: res.createdAt, to: first ? first.at : res.organizationId ? res.assignedAt : null });
  }
  for (const a of placements) {
    const target = targetNames.get(a.id) ?? "an organization";
    if (a.action === "resource.assigned_by_rule") {
      const rule = rules.get(String(a.details?.ruleId ?? ""));
      const cond = rule ? firstCondition(rule.match) : null;
      const cs = rule?.changeSetId ? sets.get(rule.changeSetId) : undefined;
      if (cs) emitChangeSet(cs, cond, null);
      else if (rule) history.push({ kind: "rule-created", at: rule.createdAt, by: rule.createdByUserId ? names.get(rule.createdByUserId) ?? null : null, rule: cond });
      history.push({ kind: "placed", at: a.at, by: null, how: "rule", target });
    } else {
      const csId = typeof a.details?.changeSetId === "string" ? a.details.changeSetId : null;
      const cs = csId ? sets.get(csId) : undefined;
      const reason = typeof a.details?.reason === "string" ? a.details.reason : null;
      if (cs) emitChangeSet(cs, null, reason);
      history.push({
        kind: "placed",
        at: a.at,
        by: cs?.assistant ?? (a.actorUserId ? names.get(a.actorUserId) ?? null : null),
        how: cs?.assistant ? "ai" : "manual",
        target,
      });
    }
  }
  if (res.status === "missing") history.push({ kind: "missing", at: res.updatedAt, provider: res.provider });
  // Built in causal order on purpose (found, waited, proposed, approved, placed): the clocks of
  // one approval's events can disagree by a moment, so sorting by time would misorder them.

  return {
    resource: res,
    organization: org ?? null,
    product: product ?? null,
    connection,
    facts,
    /** What a person wrote about it: address, sign-in, cost, tags. Never provider text. */
    details: readResourceDetails(res.metadata),
    canChange: canChangeResource(ctx, res),
    history,
    dashboards: await dashboardsShowing(db, ctx, res.organizationId, { resource: { id: res.id, type: res.type, productId: res.productId } }),
    move: await getMoveTargets(db, ctx, res),
  };
}

/** "SovereignML / AtlasAgents" for each placement event, from its details, limited to what the viewer can read. */
async function placeNames(db: Tx, ctx: AuthContext, audit: (typeof schema.auditEvent.$inferSelect)[]) {
  const out = new Map<string, string>();
  const productIds = audit.map((a) => a.details?.productId).filter((x): x is string => typeof x === "string");
  const orgIds = [...new Set(audit.map((a) => a.organizationId).filter((x): x is string => !!x && ctx.can("org:read", x)))];
  const [orgs, products] = await Promise.all([
    orgIds.length ? db.select({ id: schema.organization.id, name: schema.organization.name }).from(schema.organization).where(inArray(schema.organization.id, orgIds)) : [],
    productIds.length
      ? db.select({ id: schema.product.id, name: schema.product.name, organizationId: schema.product.organizationId }).from(schema.product).where(inArray(schema.product.id, productIds))
      : [],
  ]);
  for (const a of audit) {
    const p = products.find((x) => x.id === a.details?.productId && ctx.can("resource:read", x.organizationId));
    const o = orgs.find((x) => x.id === a.organizationId);
    if (p) out.set(a.id, p.name);
    else if (o) out.set(a.id, o.name);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Moving a resource: where to (the write is organize.ts assignResources)    */
/* -------------------------------------------------------------------------- */

export type MoveTargets = {
  canMove: boolean;
  /** Why not, when canMove is false. */
  reason: string | null;
  targets: { id: string; name: string; logo: string | null; products: { id: string; name: string }[] }[];
};

/** Where the viewer may move this resource to. */
export async function getMoveTargets(
  db: Tx,
  ctx: AuthContext,
  res: { organizationId: string | null; connectionId: string | null },
): Promise<MoveTargets> {
  const orgIds = ctx.principal.via === "mcp" ? [] : ctx.orgIdsWith("resource:organize");
  let reason: string | null = null;
  if (ctx.principal.via === "mcp") reason = "AI clients propose moves in a change set.";
  else if (res.organizationId && !ctx.can("resource:organize", res.organizationId)) reason = "You can view this resource, but only editors and owners of its organization can move it.";
  else if (!res.organizationId && !ctx.canManageConnection(res.connectionId)) reason = "Only people who manage this resource's connection can place it.";
  else if (!orgIds.length) reason = "You aren't an editor in any organization.";
  if (reason) return { canMove: false, reason, targets: [] };
  const [orgs, products] = await Promise.all([
    db.select({ id: schema.organization.id, name: schema.organization.name, logo: schema.organization.logo }).from(schema.organization).where(inArray(schema.organization.id, orgIds)).orderBy(asc(schema.organization.name)),
    db.select({ id: schema.product.id, name: schema.product.name, organizationId: schema.product.organizationId }).from(schema.product).where(inArray(schema.product.organizationId, orgIds)).orderBy(asc(schema.product.name)),
  ]);
  return {
    canMove: true,
    reason: null,
    targets: orgs.map((o) => ({ ...o, products: products.filter((p) => p.organizationId === o.id).map((p) => ({ id: p.id, name: p.name })) })),
  };
}
