import { notFound } from "next/navigation";
import { CommandError, describeWidgetTypes, getDashboard, listOrganizations, listProducts, searchResources } from "@command/core";
import { DashboardCanvas } from "@/components/dashboard/canvas";
import { iconSearchEnabled } from "@/lib/icon-search";
import { requireContext } from "@/lib/session";

export default async function DashboardPage({ params }: { params: Promise<{ dashboardId: string }> }) {
  const { dashboardId } = await params;
  const { ctx, db } = await requireContext();
  const d = await getDashboard(db, ctx, dashboardId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const orgId = d.dashboard.organizationId;
  const [orgs, products, resources] = await Promise.all([
    listOrganizations(db, ctx),
    listProducts(db, ctx, orgId),
    d.canEdit ? searchResources(db, ctx, { organizationId: orgId, limit: 200 }) : Promise.resolve({ items: [], total: 0 }),
  ]);
  const org = orgs.find((o) => o.id === orgId);
  const widgetDefs = describeWidgetTypes().map(({ config: _config, ...rest }) => rest);

  return (
    <div className="grid gap-2">
      <DashboardCanvas
        dashboard={{ id: d.dashboard.id, title: d.dashboard.title, revision: d.dashboard.revision }}
        org={{ id: orgId, name: org?.name ?? "Organization", logo: org?.logo ?? null, canEditLogo: ctx.can("org:update", orgId) }}
        iconSearch={iconSearchEnabled()}
        layout={d.layout}
        data={d.data}
        canEdit={d.canEdit}
        widgetDefs={widgetDefs}
        orgResources={resources.items}
        products={products.map((p) => ({ id: p.id, name: p.name }))}
      />
    </div>
  );
}
