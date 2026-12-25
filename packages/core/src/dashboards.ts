import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { newId, schema, type Tx, type Database } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { getResourcesByIds, listProducts, searchResources, type ResourceRow } from "./catalog";
import { CommandError, notFound } from "./errors";
import { getDomainExpiry, getHosting, getIssues, getUptime, type DomainExpiry, type Hosting, type Issues, type Uptime } from "./health";
import { getActivityFeed } from "./activity";
import { getAiOverview, type AiOverview } from "./ai";
import { deriveKpis, FINANCIAL_KEYS, getBusinessProfile, GROWTH_KEYS, OPERATIONAL_KEYS } from "./business";
import { getContentSchedule, redactContentForShare, type ContentScheduleData } from "./content";
import { zonedDay } from "./tz";
import { getMeetingAnalytics, getUnifiedEvents, type MeetingAnalytics, type UnifiedEvent } from "./calendar";
import { listIntegrations, type IntegrationView } from "./integrations";
import { getMetricKpis, metricDefinition } from "./metrics";
import { isValidTimeZone } from "./tz";
import { EMPTY_LAYOUT, layoutReferences, normalizeLayout, parseStoredLayout, type Layout, type LayoutInput } from "./layout";
import { ensureDefaultWorkspace } from "./orgs";

/**
 * The dashboards people made. An organization's or product's Overview
 * (overview_of) is not in this list: it opens from that organization's or
 * product's page, never as "a dashboard" of its own.
 */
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
    .where(and(inArray(schema.dashboard.organizationId, ids), isNull(schema.dashboard.overviewOf)))
    .orderBy(schema.dashboard.title);
}

export type WidgetData = {
  resources: Record<string, ResourceRow>;
  lists: Record<string, ResourceRow[]>;
  products: Record<string, { id: string; name: string; logo: string | null; counts: Record<string, number> }>;
  /** Per health widget (keyed by widget id): DomainExpiry, Uptime, Issues or Hosting, matching the widget type. */
  health: Record<string, DomainExpiry | Uptime | Issues | Hosting>;
  /** Per connected widget (metrics, calendars, AI, activity, integrations), keyed by widget id. */
  extra: Record<string, unknown>;
  /** A widget whose data failed to load, with a message safe to show. The other widgets still render. */
  errors: Record<string, string>;
};

/** Why a metric widget has no number: nothing reports it, or the viewer may not see financial data. */
export type MetricWidgetData = { kpi: import("./metrics").Kpi | null; reason: "not_connected" | "restricted" | null };

/** What a shared copy of a meeting keeps: when, what it's called, which calendar. */
export function redactEventForShare(e: UnifiedEvent): UnifiedEvent {
  return {
    ...e,
    description: null,
    location: null,
    htmlUrl: null,
    meetingUrl: null,
    organizerEmail: null,
    organizerName: null,
    attendees: [],
    sources: e.sources.map((s) => ({ ...s, htmlUrl: null, connectionName: "" })),
    canEdit: false,
  };
}

/**
 * A share link sees less than a member: meetings without links, places, notes
 * or attendees; integrations and AI providers without raw errors, accounts or
 * internal addresses.
 */
function redactForShare(layout: Layout, data: WidgetData) {
  for (const w of layout.widgets) {
    const x = data.extra[w.id];
    if (x === undefined) continue;
    switch (w.type) {
      case "calendar-agenda": {
        const v = x as { events: UnifiedEvent[] };
        v.events = v.events.map(redactEventForShare);
        break;
      }
      case "meeting-stats": {
        const a = x as MeetingAnalytics;
        a.today.agenda = a.today.agenda.map(redactEventForShare);
        a.today.next = a.today.next ? redactEventForShare(a.today.next) : null;
        a.conflicts = a.conflicts.map((c) => ({ a: redactEventForShare(c.a), b: redactEventForShare(c.b) }));
        break;
      }
      case "content-schedule":
        data.extra[w.id] = redactContentForShare(x as ContentScheduleData);
        break;
      case "integration-health":
        data.extra[w.id] = (x as IntegrationView[]).map((i) => ({ ...i, lastError: i.lastError ? "Sync is failing" : null, manageable: false }));
        break;
      case "ai-usage":
      case "ai-providers": {
        const o = x as AiOverview;
        o.providers = o.providers.map((p) => ({ ...p, lastError: p.lastError ? "Checks are failing" : null, account: null }));
        o.agents = o.agents.map((a) => ({ ...a, url: null }));
        break;
      }
    }
  }
}

/** A dashboard plus everything its widgets need to render, filtered by what the viewer can see. */
export async function getDashboard(db: Tx, ctx: AuthContext, id: string, opts: { timeZone?: string; days?: number } = {}) {
  // A share link opens its own dashboard and no other.
  if (ctx.principal.share && ctx.principal.share.dashboardId !== id) throw notFound("Dashboard");
  const [row] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, id));
  if (!row || !ctx.can("dashboard:read", row.organizationId)) throw notFound("Dashboard");
  const layout = parseStoredLayout(row.layout);
  const refs = layoutReferences(layout);

  const resources = await getResourcesByIds(db, ctx, refs.resourceIds);
  const data: WidgetData = { resources: Object.fromEntries(resources.map((r) => [r.id, r])), lists: {}, products: {}, health: {}, extra: {}, errors: {} };

  const products = refs.productIds.length ? (await listProducts(db, ctx, row.organizationId)).filter((p) => refs.productIds.includes(p.id)) : [];
  for (const p of products) {
    const counts = await db
      .select({ type: schema.resource.type, n: sql<number>`count(*)::int` })
      .from(schema.resource)
      .where(and(eq(schema.resource.productId, p.id), visibleResourceCondition(ctx)))
      .groupBy(schema.resource.type);
    data.products[p.id] = { id: p.id, name: p.name, logo: p.logo, counts: Object.fromEntries(counts.map((c) => [c.type, c.n])) };
  }

  // Each widget loads its own data and fails alone: one broken source never blanks the dashboard.
  const load = async (widgetId: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      data.errors[widgetId] = e instanceof CommandError ? e.message : "This widget couldn't load its data";
      console.error(`[dashboard] widget ${widgetId} failed`, e);
    }
  };
  const [settings] = await db.select({ personal: schema.organizationSettings.personalForUserId }).from(schema.organizationSettings).where(eq(schema.organizationSettings.organizationId, row.organizationId));
  // A personal dashboard shows everything its owner connected; an organization's shows what's about it.
  const personal = !!settings?.personal;
  const timeZone = opts.timeZone && isValidTimeZone(opts.timeZone) ? opts.timeZone : "UTC";
  // Money in the organization's own currency, the same everywhere it's shown.
  const currency = await getBusinessProfile(db, ctx, row.organizationId).then((p) => p.currency, () => undefined);
  for (const w of layout.widgets) {
    if (w.type !== "resource-list" && w.type !== "hosts") continue;
    const hosts = w.type === "hosts";
    const cfg = w.config as { productId?: string; resourceType?: ResourceRow["type"]; limit?: number };
    await load(w.id, async () => {
      const { items } = await searchResources(db, ctx, {
        organizationId: row.organizationId,
        productId: cfg.productId,
        type: hosts ? "server" : cfg.resourceType,
        limit: cfg.limit ?? (hosts ? 12 : 10),
      });
      data.lists[w.id] = items;
    });
  }
  for (const w of layout.widgets) {
    const cfg = w.config as { productId?: string; limit?: number; warnDays?: number; days?: number; metric?: string; metrics?: string[]; groups?: string[]; category?: string };
    const scope = { organizationId: row.organizationId, productId: cfg.productId };
    const days = opts.days ?? cfg.days;
    await load(w.id, async () => {
      switch (w.type) {
        case "domain-expiry":
          data.health[w.id] = await getDomainExpiry(db, ctx, scope, { limit: cfg.limit, warnDays: cfg.warnDays });
          break;
        case "uptime":
          data.health[w.id] = await getUptime(db, ctx, scope, { days: opts.days ?? cfg.days });
          break;
        case "issues":
          data.health[w.id] = await getIssues(db, ctx, scope, { days: opts.days ?? cfg.days });
          break;
        case "hosting":
          data.health[w.id] = await getHosting(db, ctx, scope);
          break;
        case "metric": {
          const key = cfg.metric!;
          const kpis = await getMetricKpis(db, ctx, scope, { keys: [key], days: days ?? 30, currency });
          const def = metricDefinition(key);
          const restricted = !kpis[key] && !!def?.sensitive && !ctx.can("finance:read", row.organizationId);
          data.extra[w.id] = { kpi: kpis[key] ?? null, reason: kpis[key] ? null : restricted ? "restricted" : "not_connected" } satisfies MetricWidgetData;
          break;
        }
        case "metric-chart": {
          const kpis = await getMetricKpis(db, ctx, scope, { keys: cfg.metrics ?? [], days: days ?? 30, currency });
          data.extra[w.id] = { kpis: (cfg.metrics ?? []).map((k) => kpis[k] ?? null), keys: cfg.metrics ?? [], canSeeFinance: ctx.can("finance:read", row.organizationId) };
          break;
        }
        case "business-kpis": {
          const kpis = deriveKpis(await getMetricKpis(db, ctx, scope, { keys: [...FINANCIAL_KEYS, ...GROWTH_KEYS, ...OPERATIONAL_KEYS], days: days ?? 30, currency }));
          data.extra[w.id] = { kpis, canSeeFinance: ctx.can("finance:read", row.organizationId), days: days ?? 30 };
          break;
        }
        case "activity-feed":
          data.extra[w.id] = await getActivityFeed(db, ctx, {
            organizationId: personal ? undefined : row.organizationId,
            productId: cfg.productId,
            groups: cfg.groups as never,
            limit: cfg.limit ?? 10,
          });
          break;
        case "calendar-agenda": {
          const now = new Date();
          const { events } = await getUnifiedEvents(db, ctx, {
            from: new Date(now.getTime() - 3_600_000),
            to: new Date(now.getTime() + (cfg.days ?? 7) * 86_400_000),
            organizationId: personal ? undefined : row.organizationId,
            productId: cfg.productId,
          });
          data.extra[w.id] = { events: events.filter((e) => e.endsAt > now.toISOString()).slice(0, 40), days: cfg.days ?? 7, timeZone };
          break;
        }
        case "content-schedule":
          data.extra[w.id] = await getContentSchedule(db, ctx, { organizationId: personal ? undefined : row.organizationId, today: zonedDay(new Date(), timeZone), days: cfg.days ?? 7 });
          break;
        case "meeting-stats":
          data.extra[w.id] = await getMeetingAnalytics(db, ctx, { timeZone, organizationId: personal ? undefined : row.organizationId, productId: cfg.productId });
          break;
        case "ai-usage":
        case "ai-providers":
          data.extra[w.id] = await getAiOverview(db, ctx, { days: days ?? 30, organizationId: personal ? undefined : row.organizationId });
          break;
        case "integration-health":
          data.extra[w.id] = await listIntegrations(db, ctx, { organizationId: personal ? undefined : row.organizationId, category: cfg.category as never });
          break;
      }
    });
  }

  if (ctx.principal.share) redactForShare(layout, data);

  return {
    dashboard: {
      id: row.id,
      organizationId: row.organizationId,
      workspaceId: row.workspaceId,
      title: row.title,
      description: row.description,
      revision: row.revision,
      updatedAt: row.updatedAt,
      /** Set when this is an organization's or product's Overview: its id. */
      overviewOf: row.overviewOf,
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

export type DashboardTemplate = "blank" | "launcher" | "products" | "business" | "personal" | "infrastructure" | "ai";

export const DASHBOARD_TEMPLATES: { id: DashboardTemplate; title: string; description: string }[] = [
  { id: "blank", title: "Blank", description: "An empty canvas." },
  { id: "business", title: "Business overview", description: "Revenue, MRR and growth, product health, activity, meetings and AI cost." },
  { id: "personal", title: "My day", description: "Agenda and meeting stats, unread email and messages, and what needs attention." },
  { id: "infrastructure", title: "Infrastructure", description: "Uptime, issues, domains, hosting, servers and the health of every integration." },
  { id: "ai", title: "AI", description: "AI providers and agents, usage and cost, and recent agent sessions." },
  { id: "launcher", title: "App launcher", description: "A shortcut tile for each application and service in this organization." },
  { id: "products", title: "Product overview", description: "Health charts first, then one section per product with its summary, apps and domains." },
];

const CONNECTED_TEMPLATES: Partial<Record<DashboardTemplate, LayoutInput>> = {
  business: {
    schemaVersion: 1,
    sections: [{ title: "Business" }, { title: "Growth" }, { title: "Operations" }, { title: "AI" }],
    widgets: [
      { section: "Business", type: "business-kpis", config: { days: 30 }, position: { x: 0, y: 0, w: 12, h: 3 } },
      { section: "Growth", type: "metric-chart", title: "Revenue", config: { metrics: ["revenue", "net_revenue"], days: 30 }, position: { x: 0, y: 0, w: 6, h: 5 } },
      { section: "Growth", type: "metric-chart", title: "Customers and traffic", config: { metrics: ["customers_new", "visitors"], days: 30 }, position: { x: 6, y: 0, w: 6, h: 5 } },
      { section: "Operations", type: "uptime", config: { days: 30 }, position: { x: 0, y: 0, w: 6, h: 6 } },
      { section: "Operations", type: "issues", config: { days: 7 }, position: { x: 6, y: 0, w: 6, h: 6 } },
      { section: "Operations", type: "activity-feed", config: { limit: 10 }, position: { x: 0, y: 6, w: 6, h: 6 } },
      { section: "Operations", type: "calendar-agenda", config: { days: 7 }, position: { x: 6, y: 6, w: 6, h: 6 } },
      { section: "AI", type: "ai-usage", config: { days: 30 }, position: { x: 0, y: 0, w: 12, h: 6 } },
    ],
  },
  personal: {
    schemaVersion: 1,
    sections: [{ title: "Today" }, { title: "Inbox" }, { title: "Health" }],
    widgets: [
      { section: "Today", type: "calendar-agenda", config: { days: 1 }, position: { x: 0, y: 0, w: 6, h: 6 } },
      { section: "Today", type: "meeting-stats", config: {}, position: { x: 6, y: 0, w: 6, h: 6 } },
      { section: "Inbox", type: "metric", title: "Unread email", config: { metric: "email_unread", days: 7 }, position: { x: 0, y: 0, w: 3, h: 3 } },
      { section: "Inbox", type: "metric", title: "Messages", config: { metric: "messages", days: 7 }, position: { x: 3, y: 0, w: 3, h: 3 } },
      { section: "Inbox", type: "activity-feed", title: "Messages and notifications", config: { groups: ["communication", "agents"], limit: 10 }, position: { x: 6, y: 0, w: 6, h: 6 } },
      { section: "Inbox", type: "integration-health", config: {}, position: { x: 0, y: 3, w: 6, h: 3 } },
      { section: "Health", type: "uptime", config: { days: 7 }, position: { x: 0, y: 0, w: 6, h: 6 } },
      { section: "Health", type: "issues", config: { days: 7 }, position: { x: 6, y: 0, w: 6, h: 6 } },
    ],
  },
  infrastructure: {
    schemaVersion: 1,
    sections: [{ title: "Health" }, { title: "Servers" }, { title: "Integrations" }],
    widgets: [
      { section: "Health", type: "uptime", config: { days: 30 }, position: { x: 0, y: 0, w: 6, h: 6 } },
      { section: "Health", type: "issues", config: { days: 7 }, position: { x: 6, y: 0, w: 6, h: 6 } },
      { section: "Health", type: "domain-expiry", config: {}, position: { x: 0, y: 6, w: 6, h: 6 } },
      { section: "Health", type: "hosting", config: {}, position: { x: 6, y: 6, w: 6, h: 6 } },
      { section: "Servers", type: "hosts", config: { limit: 12 }, position: { x: 0, y: 0, w: 12, h: 3 } },
      { section: "Integrations", type: "integration-health", title: "Monitoring", config: { category: "monitoring" }, position: { x: 0, y: 0, w: 6, h: 5 } },
      { section: "Integrations", type: "integration-health", title: "Infrastructure", config: { category: "infrastructure" }, position: { x: 6, y: 0, w: 6, h: 5 } },
    ],
  },
  ai: {
    schemaVersion: 1,
    sections: [{ title: "AI" }, { title: "Agents" }],
    widgets: [
      { section: "AI", type: "ai-providers", config: {}, position: { x: 0, y: 0, w: 6, h: 6 } },
      { section: "AI", type: "ai-usage", config: { days: 30 }, position: { x: 6, y: 0, w: 6, h: 6 } },
      { section: "Agents", type: "activity-feed", title: "Agent sessions", config: { groups: ["agents"], limit: 15 }, position: { x: 0, y: 0, w: 12, h: 6 } },
    ],
  },
};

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
  const connected = CONNECTED_TEMPLATES[template];
  if (connected) return structuredClone(connected);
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

/* Organization and product overviews ---------------------------------------- */

/**
 * The starting layout of an organization's (or one product's) overview page.
 * Each group of numbers is its own widget, so people keep what they use and
 * remove, resize, reorder or add the rest. The page lists the products and
 * resources under the dashboard, so the layout doesn't repeat them. A personal
 * space starts from its health and schedule, not a company's money and growth.
 */
export function overviewLayout(opts: { productId?: string; personal?: boolean } = {}): LayoutInput {
  const p = opts.productId ? { productId: opts.productId } : {};
  if (opts.personal) {
    // Your own space and its products: health and schedule, no company money or growth.
    return {
      schemaVersion: 1,
      sections: [{ title: "Health" }, { title: "Schedule and activity" }],
      widgets: [
        { section: "Health", type: "uptime", config: { days: 30, ...p }, position: { x: 0, y: 0, w: 6, h: 6 } },
        { section: "Health", type: "issues", config: { days: 7, ...p }, position: { x: 6, y: 0, w: 6, h: 6 } },
        { section: "Health", type: "domain-expiry", config: { ...p }, position: { x: 0, y: 6, w: 6, h: 6 } },
        { section: "Health", type: "hosting", config: { ...p }, position: { x: 6, y: 6, w: 6, h: 6 } },
        { section: "Schedule and activity", type: "calendar-agenda", config: { days: 7, ...p }, position: { x: 0, y: 0, w: 6, h: 6 } },
        { section: "Schedule and activity", type: "activity-feed", config: { limit: 10, ...p }, position: { x: 6, y: 0, w: 6, h: 6 } },
      ],
    };
  }
  return {
    schemaVersion: 1,
    sections: [{ title: "Money" }, { title: "Growth" }, { title: "Operations" }, { title: "Schedule and activity" }],
    widgets: [
      { section: "Money", type: "business-kpis", title: "Money", config: { kpis: ["revenue", "mrr", "arr", "profit"], days: 30, ...p }, position: { x: 0, y: 0, w: 12, h: 2 } },
      { section: "Money", type: "metric-chart", title: "Money in and out", config: { metrics: ["revenue", "net_revenue", "expenses"], days: 30, ...p }, position: { x: 0, y: 2, w: 12, h: 5 } },
      { section: "Growth", type: "business-kpis", title: "Growth", config: { kpis: ["customers_total", "customers_new", "churn_rate", "visitors"], days: 30, ...p }, position: { x: 0, y: 0, w: 12, h: 2 } },
      { section: "Growth", type: "metric-chart", title: "Traffic", config: { metrics: ["visitors", "sessions"], days: 30, ...p }, position: { x: 0, y: 2, w: 6, h: 5 } },
      { section: "Growth", type: "metric-chart", title: "New customers", config: { metrics: ["customers_new"], days: 30, ...p }, position: { x: 6, y: 2, w: 6, h: 5 } },
      { section: "Operations", type: "business-kpis", title: "Operations", config: { kpis: ["support_tickets_open", "support_tickets_new", "deployments", "pull_requests_merged"], days: 30, ...p }, position: { x: 0, y: 0, w: 12, h: 2 } },
      { section: "Operations", type: "uptime", config: { days: 30, ...p }, position: { x: 0, y: 2, w: 6, h: 6 } },
      { section: "Operations", type: "issues", config: { days: 7, ...p }, position: { x: 6, y: 2, w: 6, h: 6 } },
      { section: "Schedule and activity", type: "calendar-agenda", config: { days: 7, ...p }, position: { x: 0, y: 0, w: 6, h: 6 } },
      { section: "Schedule and activity", type: "activity-feed", config: { limit: 10, ...p }, position: { x: 6, y: 0, w: 6, h: 6 } },
      { section: "Schedule and activity", type: "integration-health", title: "Sources", config: {}, position: { x: 0, y: 6, w: 12, h: 4 } },
    ],
  };
}

/**
 * The dashboard an organization's page (or one product's) shows, created from
 * overviewLayout the first time anyone who can see the organization opens it.
 * After that it is an ordinary dashboard: people with dashboard:write change
 * it in the editor, and AI clients propose changes to it.
 */
export async function ensureOverviewDashboard(db: Database, ctx: AuthContext, input: { organizationId: string; productId?: string }): Promise<string> {
  const { organizationId, productId } = input;
  if (!ctx.can("dashboard:read", organizationId)) throw notFound("Organization");
  const products = await listProducts(db, ctx, organizationId);
  const product = productId ? products.find((p) => p.id === productId) : undefined;
  if (productId && !product) throw notFound("Product");
  const key = productId ?? organizationId;
  const find = async () =>
    (await db.select({ id: schema.dashboard.id }).from(schema.dashboard).where(and(eq(schema.dashboard.overviewOf, key), eq(schema.dashboard.organizationId, organizationId))))[0]?.id;
  const existing = await find();
  if (existing) return existing;

  const [settings] = await db.select({ personal: schema.organizationSettings.personalForUserId }).from(schema.organizationSettings).where(eq(schema.organizationSettings.organizationId, organizationId));
  const { layout } = normalizeLayout(overviewLayout({ productId, personal: !!settings?.personal }));
  const title = product ? `${product.name} overview` : "Overview";
  const id = newId("dashboard");
  const created = await db.transaction(async (tx) => {
    const workspaceId = await ensureDefaultWorkspace(tx, organizationId);
    const rows = await tx
      .insert(schema.dashboard)
      .values({ id, organizationId, workspaceId, title, layout: layout ?? EMPTY_LAYOUT, revision: 1, overviewOf: key, createdByUserId: ctx.principal.userId })
      .onConflictDoNothing({ target: schema.dashboard.overviewOf })
      .returning({ id: schema.dashboard.id });
    if (!rows.length) return false;
    await tx.insert(schema.dashboardVersion).values({
      id: newId("dashboardVersion"),
      dashboardId: id,
      revision: 1,
      layout: layout ?? EMPTY_LAYOUT,
      title,
      createdByUserId: ctx.principal.userId,
      createdVia: ctx.principal.via,
    });
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId,
      action: "dashboard.created",
      targetType: "dashboard",
      targetId: id,
      result: "success",
      details: { template: "overview", ...(productId ? { productId } : {}) },
    });
    return true;
  });
  if (created) return id;
  const raced = await find();
  if (!raced) throw notFound("Dashboard");
  return raced;
}
