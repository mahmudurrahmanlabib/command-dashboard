import { notFound } from "next/navigation";
import { CommandError, ensureOverviewDashboard, getBusinessProfile, getProduct, listManualMetrics } from "@command/core";
import { EnterMetricButton, ManualValues } from "@/components/business/business-forms";
import { Crumbs, Stat } from "@/components/cmd/primitives";
import { DashboardScreen } from "@/components/dashboard/dashboard-screen";
import { ProductTabs } from "@/components/shell/product-tabs";
import { metricChoices } from "@/lib/metric-choices";
import { getShellData } from "@/lib/shell-data";

export async function generateMetadata({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  const { ctx, db } = await getShellData();
  try {
    const { product } = await getProduct(db, ctx, productId);
    return { title: product.name };
  } catch {
    return { title: "Product" };
  }
}

/**
 * A product's page: its Overview, a dashboard of its own scoped to the
 * product (metrics, health, activity), shaped like any dashboard. Its
 * resources, rules and costs are the other tab.
 */
export default async function ProductPage({ params, searchParams }: { params: Promise<{ productId: string }>; searchParams: Promise<{ range?: string }> }) {
  const [{ productId }, { range }] = await Promise.all([params, searchParams]);
  const { ctx, db, orgs } = await getShellData();
  const found = await getProduct(db, ctx, productId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const { product, resources } = found;
  const org = orgs.find((o) => o.id === product.organizationId);
  if (!org) notFound();
  const dashboardId = await ensureOverviewDashboard(db, ctx, { organizationId: org.id, productId });
  const canWrite = ctx.can("metrics:write", org.id);
  const [profile, manual] = await Promise.all([
    getBusinessProfile(db, ctx, org.id),
    canWrite ? listManualMetrics(db, ctx, { organizationId: org.id, productId }) : Promise.resolve(null),
  ]);
  const missing = resources.filter((r) => r.status === "missing").length;

  return (
    <DashboardScreen
      dashboardId={dashboardId}
      range={range}
      path={`/p/${productId}`}
      topBar={<Crumbs items={[{ label: org.personal ? "Personal" : org.name, href: `/o/${org.id}` }, { label: "Products", href: `/products?org=${org.id}` }, { label: product.name }]} />}
      entity={{ kind: "product", id: product.id, name: product.name, logo: product.icon, canEditLogo: ctx.can("resource:organize", org.id), href: `/p/${product.id}` }}
      subtitle={<span className="truncate">{product.description || `Product of ${org.personal ? "your personal space" : org.name}`}</span>}
      tabs={<ProductTabs productId={product.id} active="overview" />}
      stats={
        <>
          <Stat value={resources.length} label={resources.length === 1 ? "Resource" : "Resources"} />
          <Stat value={missing} badge={missing ? "check" : "all active"} tone={missing ? "bad" : "ok"} label="Missing" />
        </>
      }
      actions={
        manual && (
          <EnterMetricButton
            organizationId={org.id}
            products={[{ id: product.id, name: product.name }]}
            metrics={metricChoices()}
            currency={profile.currency ?? "USD"}
            canFinance={ctx.can("finance:read", org.id)}
            defaultProductId={product.id}
          />
        )
      }
      footer={
        manual && manual.length > 0 ? (
          <details className="card p-5">
            <summary className="cursor-pointer font-medium">Values entered by hand</summary>
            <div className="pt-3">
              <ManualValues series={manual} />
            </div>
          </details>
        ) : undefined
      }
    />
  );
}
