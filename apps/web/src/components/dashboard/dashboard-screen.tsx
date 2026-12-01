import { notFound, redirect } from "next/navigation";
import {
  CommandError,
  describeWidgetTypes,
  getDashboard,
  hiddenWidgetIds,
  getDashboardEditor,
  getPendingByOrg,
  getRecentlyResolvedIncidents,
  getResourceHealthContext,
  listProducts,
  METRICS,
  searchResources,
  type Issues,
  type ResolvedIncident,
  type Uptime,
} from "@command/core";
import { Stat } from "@/components/cmd/primitives";
import { DashboardCanvas } from "@/components/dashboard/canvas";
import { PendingBanner } from "@/components/dashboard/pending-banner";
import type { ProductResource } from "@/components/dashboard/widgets";
import { parseRange } from "@/components/home/range-pills";
import { OrgScope } from "@/components/shell/org-scope";
import { TodayStrip } from "@/components/shell/today-strip";
import { TopBar } from "@/components/shell/top-bar";
import { iconSearchEnabled } from "@/lib/icon-search";
import { getShellData } from "@/lib/shell-data";
import { getViewerTimeZone } from "@/lib/viewer-tz";

/** Widgets whose numbers follow the 7 / 30 / 90 days pills. */
const RANGED = new Set(["uptime", "issues", "metric", "metric-chart", "business-kpis", "ai-usage"]);

function delta(n: number, anyPending: boolean) {
  if (n > 0) return { badge: `+${n}`, tone: "hot" as const };
  return anyPending ? { badge: "±0", tone: "default" as const } : { badge: undefined, tone: "default" as const };
}

/**
 * A dashboard with its editor, data and header. The dashboard page (/d/[id])
 * and the organization and product Overviews (/o/[orgId], /p/[productId]) render it.
 */
export async function DashboardScreen({
  dashboardId,
  range,
  path,
  footer,
  top,
  topBar,
  actions,
  subtitle,
  tabs,
  stats,
  entity,
  asDashboard,
}: {
  dashboardId: string;
  /** Opened as /d/[id]: an Overview goes to its organization's or product's page instead, its one address. */
  asDashboard?: boolean;
  tabs?: React.ReactNode;
  /** Replaces the organization's Resources / Products / Rules counts (a product shows its own). */
  stats?: React.ReactNode;
  entity?: React.ComponentProps<typeof DashboardCanvas>["entity"];
  range?: string;
  /** Where the 7 / 30 / 90 days pills link. */
  path: string;
  topBar?: React.ReactNode;
  actions?: React.ReactNode;
  subtitle?: React.ReactNode;
  footer?: React.ReactNode;
  /** Above the dashboard (an organization's products). */
  top?: React.ReactNode;
}) {
  const [{ ctx, db, session, orgs, summary, features }, timeZone] = await Promise.all([getShellData(), getViewerTimeZone()]);
  // The range pills re-read every ranged widget (uptime, issues, metrics, AI usage) for 7, 30 or 90 days.
  const d = await getDashboard(db, ctx, dashboardId, { timeZone, days: range ? parseRange(range) : undefined }).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const orgId = d.dashboard.organizationId;
  if (asDashboard && d.dashboard.overviewOf) redirect(d.dashboard.overviewOf === orgId ? `/o/${orgId}` : `/p/${d.dashboard.overviewOf}`);
  const org = orgs.find((o) => o.id === orgId);
  const { layout, data } = d;
  const firstRanged = layout.widgets.find((w) => RANGED.has(w.type));
  const days = range ? parseRange(range) : parseRange(String((firstRanged?.config as { days?: number } | undefined)?.days ?? 30));

  const issueWidgets = layout.widgets.filter((w) => w.type === "issues");
  const [products, resources, pendingAll, editor, resolvedLists] = await Promise.all([
    listProducts(db, ctx, orgId),
    searchResources(db, ctx, { organizationId: orgId, limit: 200 }),
    getPendingByOrg(db, ctx),
    getDashboardEditor(db, ctx, dashboardId),
    Promise.all(
      issueWidgets.map((w) =>
        getRecentlyResolvedIncidents(db, ctx, { organizationId: orgId, productId: (w.config as { productId?: string }).productId }, { days: (data.health[w.id] as Issues | undefined)?.days ?? 7, limit: 3 }),
      ),
    ),
  ]);
  const resolved: Record<string, ResolvedIncident[]> = Object.fromEntries(issueWidgets.map((w, i) => [w.id, resolvedLists[i]!]));
  const downIds = layout.widgets.flatMap((w) => (w.type === "uptime" ? ((data.health[w.id] as Uptime | undefined)?.resources ?? []).filter((r) => !r.lastOk).map((r) => r.id) : []));
  const healthContext = await getResourceHealthContext(db, ctx, downIds);

  const productResources: Record<string, ProductResource[]> = {};
  for (const r of resources.items) {
    if (r.productId) (productResources[r.productId] ??= []).push({ id: r.id, name: r.displayName, type: r.type, status: r.status });
  }
  const pending = pendingAll[orgId];
  const counts = summary.orgs[orgId] ?? { resources: resources.total, products: products.length, rules: 0, dashboards: 0, connections: 0 };
  const anyPending = !!pending?.proposals.length;
  const res = delta(pending?.newResources ?? 0, anyPending);
  const prd = delta(pending?.products ?? 0, anyPending);
  const rul = delta(pending?.rules ?? 0, anyPending);
  const editedBy = editor ? (editor.userId === session.user.id ? "you" : editor.via === "mcp" ? `${editor.name ?? "someone"} via AI` : editor.name ?? "someone") : null;
  const widgetDefs = describeWidgetTypes().map(({ config: _config, ...rest }) => rest);
  const orgName = org?.name ?? "Organization";

  return (
    <>
      <OrgScope orgId={orgId} />
      <TopBar>{topBar ?? <TodayStrip organizationId={orgId} />}</TopBar>
      <DashboardCanvas
        dashboard={{ id: d.dashboard.id, title: d.dashboard.title, revision: d.dashboard.revision }}
        org={{ id: orgId, name: orgName, logo: org?.logo ?? null, canEditLogo: ctx.can("org:update", orgId) }}
        iconSearch={iconSearchEnabled()}
        layout={layout}
        hiddenWidgetIds={hiddenWidgetIds(layout, features.features)}
        data={data}
        canEdit={d.canEdit}
        widgetDefs={widgetDefs}
        orgResources={d.canEdit ? resources.items : []}
        products={products.map((p) => ({ id: p.id, name: p.name }))}
        metrics={METRICS.map((m) => ({ key: m.key, label: m.label, unit: m.unit, category: m.category, sensitive: m.sensitive }))}
        share={{ canShare: ctx.can("dashboard:share", orgId), canShareFinancial: ctx.can("finance:read", orgId) }}
        editedBy={editedBy}
        range={{ days, path }}
        actions={actions}
        subtitle={subtitle}
        footer={footer}
        top={top}
        tabs={tabs}
        entity={entity}
        extras={{
          orgId,
          orgName,
          canEditProductLogos: ctx.can("resource:organize", orgId),
          iconSearch: iconSearchEnabled(),
          productResources,
          proposed: pending?.resources ?? [],
          healthContext,
          resolved,
          metricLabels: Object.fromEntries(METRICS.map((m) => [m.key, m.label])),
        }}
        stats={
          stats ?? <>
            <Stat value={counts.resources} badge={res.badge} tone={res.tone} label="Resources" />
            <Stat value={counts.products} badge={prd.badge} tone={prd.tone} label="Products" />
            <Stat value={counts.rules} badge={rul.badge} tone={rul.tone} label="Rules" />
          </>
        }
        banner={pending ? <PendingBanner pending={pending} orgName={orgName} productIds={new Set(products.map((p) => p.id))} /> : undefined}
      />
    </>
  );
}
