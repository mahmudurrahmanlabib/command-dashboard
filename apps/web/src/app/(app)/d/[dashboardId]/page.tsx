import { notFound } from "next/navigation";
import {
  CommandError,
  describeWidgetTypes,
  getDashboard,
  getDashboardEditor,
  getIssues,
  getPendingByOrg,
  getRecentlyResolvedIncidents,
  getResourceHealthContext,
  getUptime,
  listProducts,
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

function delta(n: number, anyPending: boolean) {
  if (n > 0) return { badge: `+${n}`, tone: "hot" as const };
  return anyPending ? { badge: "±0", tone: "default" as const } : { badge: undefined, tone: "default" as const };
}

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ dashboardId: string }>; searchParams: Promise<{ range?: string }> }) {
  const [{ dashboardId }, { range }] = await Promise.all([params, searchParams]);
  const { ctx, db, session, orgs, summary } = await getShellData();
  const d = await getDashboard(db, ctx, dashboardId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const orgId = d.dashboard.organizationId;
  const org = orgs.find((o) => o.id === orgId);
  const { layout, data } = d;

  // The range pills re-read uptime and issues widgets for 7, 30 or 90 days.
  const firstUptime = layout.widgets.find((w) => w.type === "uptime");
  const days = range ? parseRange(range) : parseRange(String((firstUptime?.config as { days?: number } | undefined)?.days ?? 30));
  if (range) {
    for (const w of layout.widgets) {
      const cfg = w.config as { productId?: string };
      const scope = { organizationId: orgId, productId: cfg.productId };
      if (w.type === "uptime") data.health[w.id] = await getUptime(db, ctx, scope, { days });
      else if (w.type === "issues") data.health[w.id] = await getIssues(db, ctx, scope, { days });
    }
  }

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
      <TopBar>
        <TodayStrip organizationId={orgId} />
      </TopBar>
      <DashboardCanvas
        dashboard={{ id: d.dashboard.id, title: d.dashboard.title, revision: d.dashboard.revision }}
        org={{ id: orgId, name: orgName, logo: org?.logo ?? null, canEditLogo: ctx.can("org:update", orgId) }}
        iconSearch={iconSearchEnabled()}
        layout={layout}
        data={data}
        canEdit={d.canEdit}
        widgetDefs={widgetDefs}
        orgResources={d.canEdit ? resources.items : []}
        products={products.map((p) => ({ id: p.id, name: p.name }))}
        editedBy={editedBy}
        range={{ days, path: `/d/${dashboardId}` }}
        extras={{
          orgId,
          orgName,
          canEditProductLogos: ctx.can("resource:organize", orgId),
          iconSearch: iconSearchEnabled(),
          productResources,
          proposed: pending?.resources ?? [],
          healthContext,
          resolved,
        }}
        stats={
          <>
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
