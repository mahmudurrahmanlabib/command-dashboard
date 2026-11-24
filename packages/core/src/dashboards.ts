import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { newId, schema, type Tx, type Database } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { getResourcesByIds, listProducts, searchResources, type ResourceRow } from "./catalog";
import { CommandError, notFound } from "./errors";
import { getDomainExpiry, getHosting, getIssues, getUptime, type DomainExpiry, type Hosting, type Issues, type Uptime } from "./health";
import { EMPTY_LAYOUT, layoutReferences, normalizeLayout, parseStoredLayout, type Layout, type LayoutInput } from "./layout";
import { ensureDefaultWorkspace } from "./orgs";

export async function listDashboards(db: Tx, ctx: AuthContext, organizationId?: string) {
  const ids = organizationId ? [organizationId].filter((o) => ctx.can("dashboard:read", o)) : ctx.orgIdsWith("dashboard:read");
  if (!ids.length) return [];
  return db
    .select({
      id: schema.dashboard.id,
      organizationId: schema.dashboard.organizationId,
      workspaceId: schema.dashboard.workspaceId,
      title: schema.dashboard.title,
      description: schema.dashboard.description,
      revision: schema.dashboard.revision,
      updatedAt: schema.dashboard.updatedAt,
    })
    .from(schema.dashboard)
    .where(inArray(schema.dashboard.organizationId, ids))
    .orderBy(schema.dashboard.title);
}

export type WidgetData = {
  resources: Record<string, ResourceRow>;
  lists: Record<string, ResourceRow[]>;
  products: Record<string, { id: string; name: string; logo: string | null; counts: Record<string, number> }>;
  /** Per health widget (keyed by widget id): DomainExpiry, Uptime, Issues or Hosting, matching the widget type. */
  health: Record<string, DomainExpiry | Uptime | Issues | Hosting>;
};

/** A dashboard plus everything its widgets need to render, filtered by what the viewer can see. */
export async function getDashboard(db: Tx, ctx: AuthContext, id: string) {
  const [row] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, id));
  if (!row || !ctx.can("dashboard:read", row.organizationId)) throw notFound("Dashboard");
  const layout = parseStoredLayout(row.layout);
  const refs = layoutReferences(layout);

  const resources = await getResourcesByIds(db, ctx, refs.resourceIds);
  const data: WidgetData = { resources: Object.fromEntries(resources.map((r) => [r.id, r])), lists: {}, products: {}, health: {} };

  const products = refs.productIds.length ? (await listProducts(db, ctx, row.organizationId)).filter((p) => refs.productIds.includes(p.id)) : [];
  for (const p of products) {
    const counts = await db
      .select({ type: schema.resource.type, n: sql<number>`count(*)::int` })
      .from(schema.resource)
      .where(eq(schema.resource.productId, p.id))
      .groupBy(schema.resource.type);
    data.products[p.id] = { id: p.id, name: p.name, logo: p.logo, counts: Object.fromEntries(counts.map((c) => [c.type, c.n])) };
  }
  for (const w of layout.widgets) {
    if (w.type !== "resource-list" && w.type !== "hosts") continue;
    const hosts = w.type === "hosts";
    const cfg = w.config as { productId?: string; resourceType?: ResourceRow["type"]; limit?: number };
    const { items } = await searchResources(db, ctx, {
      organizationId: row.organizationId,
      productId: cfg.productId,
      type: hosts ? "server" : cfg.resourceType,
      limit: cfg.limit ?? (hosts ? 12 : 10),
    });
    data.lists[w.id] = items;
  }
  for (const w of layout.widgets) {
    const cfg = w.config as { productId?: string; limit?: number; warnDays?: number; days?: number };
    const scope = { organizationId: row.organizationId, productId: cfg.productId };
    if (w.type === "domain-expiry") data.health[w.id] = await getDomainExpiry(db, ctx, scope, { limit: cfg.limit, warnDays: cfg.warnDays });
    else if (w.type === "uptime") data.health[w.id] = await getUptime(db, ctx, scope, { days: cfg.days });
    else if (w.type === "issues") data.health[w.id] = await getIssues(db, ctx, scope, { days: cfg.days });
    else if (w.type === "hosting") data.health[w.id] = await getHosting(db, ctx, scope);
  }

  return {
    dashboard: {
      id: row.id,
      organizationId: row.organizationId,
      workspaceId: row.workspaceId,
      title: row.title,
      description: row.description,
      revision: row.revision,
      updatedAt: row.updatedAt,
    },
    layout,
    data,
    canEdit: ctx.can("dashboard:write", row.organizationId),
  };
}

/**
 * Direct save from the dashboard editor (a human in the UI). It uses
 * optimistic concurrency: saving against a stale revision is a conflict,
 * never a silent overwrite.
 */
export async function saveDashboardLayout(
  db: Database,
  ctx: AuthContext,
  input: { dashboardId: string; baseRevision: number; layout: LayoutInput; title?: string },
) {
  const { layout, issues } = normalizeLayout(input.layout);
  if (!layout) throw new CommandError("invalid", "The layout isn't valid", { issues });

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(schema.dashboard).where(eq(schema.dashboard.id, input.dashboardId)).for("update");
    if (!current || !ctx.can("dashboard:read", current.organizationId)) throw notFound("Dashboard");
    ctx.assert("dashboard:write", current.organizationId);
    if (current.revision !== input.baseRevision) {
      throw new CommandError("conflict", `Someone else changed this dashboard (now at revision ${current.revision}). Reload to see their changes.`, {
        currentRevision: current.revision,
      });
    }
    await assertLayoutRefsInOrg(tx, ctx, layout, current.organizationId);
    const revision = current.revision + 1;
    const title = input.title?.trim() || current.title;
    await tx.update(schema.dashboard).set({ layout, revision, title, updatedAt: new Date() }).where(eq(schema.dashboard.id, current.id));
    await tx.insert(schema.dashboardVersion).values({
      id: newId("dashboardVersion"),
      dashboardId: current.id,
      revision,
      layout,
      title,
      createdByUserId: ctx.principal.userId,
      createdVia: ctx.principal.via,
    });
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: current.organizationId,
      action: "dashboard.updated",
      targetType: "dashboard",
      targetId: current.id,
      result: "success",
      details: { revision },
    });
    return { revision, layout };
  });
}

async function assertLayoutRefsInOrg(tx: Tx, ctx: AuthContext, layout: Layout, organizationId: string) {
  const refs = layoutReferences(layout);
  const resources = await getResourcesByIds(tx, ctx, refs.resourceIds);
  if (resources.length !== refs.resourceIds.length || resources.some((r) => r.organizationId !== organizationId)) {
    throw new CommandError("invalid", "A widget refers to a resource outside this dashboard's organization");
  }
  if (refs.productIds.length) {
    const products = await tx
      .select({ id: schema.product.id })
      .from(schema.product)
      .where(and(inArray(schema.product.id, refs.productIds), eq(schema.product.organizationId, organizationId)));
    if (products.length !== refs.productIds.length) throw new CommandError("invalid", "A widget refers to a product outside this dashboard's organization");
  }
}

export type DashboardTemplate = "blank" | "launcher" | "products";

export const DASHBOARD_TEMPLATES: { id: DashboardTemplate; title: string; description: string }[] = [
  { id: "blank", title: "Blank", description: "An empty canvas." },
  { id: "launcher", title: "App launcher", description: "A shortcut tile for each application and service in this organization." },
  { id: "products", title: "Product overview", description: "Health charts first, then one section per product with its summary, apps and domains." },
];

const HEALTH_SECTION: LayoutInput = {
  schemaVersion: 1,
  sections: [{ title: "Health" }],
  widgets: [
    { section: "Health", type: "uptime", config: { days: 30 } },
    { section: "Health", type: "issues", config: { days: 7 } },
    { section: "Health", type: "domain-expiry", config: {} },
    { section: "Health", type: "hosting", config: {} },
  ],
};

/** Build a starting layout from the organization's catalog (FR-DASH-005). */
export async function buildTemplateLayout(db: Tx, ctx: AuthContext, organizationId: string, template: DashboardTemplate): Promise<LayoutInput> {
  if (template === "blank") return { schemaVersion: 1, sections: [{ title: "Overview" }], widgets: [{ section: "Overview", type: "clock", config: {} }] };
  const { items } = await searchResources(db, ctx, { organizationId, limit: 200 });
  const launchable = items.filter((r) => r.url && ["application", "website", "service", "url"].includes(r.type));
  if (template === "launcher") {
    return {
      schemaVersion: 1,
      sections: [{ title: "Applications" }],
      widgets: launchable.slice(0, 48).map((r) => ({ section: "Applications", type: "app-link", resourceId: r.id, config: {} })),
    };
  }
  const products = await listProducts(db, ctx, organizationId);
  const sections = [...HEALTH_SECTION.sections, ...products.slice(0, 20).map((p) => ({ title: p.name }))];
  const widgets: LayoutInput["widgets"] = [...HEALTH_SECTION.widgets];
  for (const p of products.slice(0, 20)) {
    widgets.push({ section: p.name, type: "product-summary", config: { productId: p.id } });
    for (const r of launchable.filter((x) => x.productId === p.id).slice(0, 4)) {
      widgets.push({ section: p.name, type: "app-link", resourceId: r.id, config: {} });
    }
    if (items.some((x) => x.productId === p.id && x.type === "domain")) {
      widgets.push({ section: p.name, type: "resource-list", config: { productId: p.id, resourceType: "domain", limit: 8 } });
    }
  }
  return { schemaVersion: 1, sections, widgets };
}

export async function createDashboard(
  db: Database,
  ctx: AuthContext,
  input: { organizationId: string; title: string; description?: string; template?: DashboardTemplate },
) {
  ctx.assert("dashboard:write", input.organizationId);
  const layoutInput = await buildTemplateLayout(db, ctx, input.organizationId, input.template ?? "blank");
  const { layout } = normalizeLayout(layoutInput);
  const id = newId("dashboard");
  await db.transaction(async (tx) => {
    const workspaceId = await ensureDefaultWorkspace(tx, input.organizationId);
    await tx.insert(schema.dashboard).values({
      id,
      organizationId: input.organizationId,
      workspaceId,
      title: input.title.trim(),
      description: input.description,
      layout: layout ?? EMPTY_LAYOUT,
      revision: 1,
      createdByUserId: ctx.principal.userId,
    });
    await tx.insert(schema.dashboardVersion).values({
      id: newId("dashboardVersion"),
      dashboardId: id,
      revision: 1,
      layout: layout ?? EMPTY_LAYOUT,
      title: input.title.trim(),
      createdByUserId: ctx.principal.userId,
      createdVia: ctx.principal.via,
    });
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: input.organizationId,
      action: "dashboard.created",
      targetType: "dashboard",
      targetId: id,
      result: "success",
      details: { template: input.template ?? "blank" },
    });
  });
  return id;
}

export async function listDashboardVersions(db: Tx, ctx: AuthContext, dashboardId: string) {
  const [row] = await db.select({ organizationId: schema.dashboard.organizationId }).from(schema.dashboard).where(eq(schema.dashboard.id, dashboardId));
  if (!row || !ctx.can("dashboard:read", row.organizationId)) throw notFound("Dashboard");
  return db
    .select({
      revision: schema.dashboardVersion.revision,
      createdVia: schema.dashboardVersion.createdVia,
      changeSetId: schema.dashboardVersion.changeSetId,
      createdAt: schema.dashboardVersion.createdAt,
    })
    .from(schema.dashboardVersion)
    .where(eq(schema.dashboardVersion.dashboardId, dashboardId))
    .orderBy(desc(schema.dashboardVersion.revision))
    .limit(50);
}
