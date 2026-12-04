import { notFound } from "next/navigation";
import { CommandError, accountHoldings, ensureOverviewDashboard, getBusinessProfile, getMonthlyCost, getProduct, listAccountOptions, listCatalogResources, listManualMetrics } from "@command/core";
import { EnterMetricButton, ManualValues } from "@/components/business/business-forms";
import { AddResourceButton, EditProductButton } from "@/components/catalog/catalog-dialogs";
import { ProductAppLink } from "@/components/catalog/product-card";
import { money } from "@/components/catalog/resource-facts";
import { ResourceViews, parseSort } from "@/components/catalog/resource-table";
import { Crumbs, SectionHead, Stat } from "@/components/cmd/primitives";
import { DashboardScreen } from "@/components/dashboard/dashboard-screen";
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
 * A product's page: every resource in the product first, then its dashboard
 * (scoped to the product, shaped like any dashboard).
 */
export default async function ProductPage({ params, searchParams }: { params: Promise<{ productId: string }>; searchParams: Promise<{ range?: string; sort?: string; dir?: string }> }) {
  const [{ productId }, { range, sort, dir }] = await Promise.all([params, searchParams]);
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
  const [profile, manual, catalog, cost, accounts] = await Promise.all([
    getBusinessProfile(db, ctx, org.id),
    canWrite ? listManualMetrics(db, ctx, { organizationId: org.id, productId }) : Promise.resolve(null),
    listCatalogResources(db, ctx, { organizationId: org.id, productId, limit: 500 }),
    getMonthlyCost(db, ctx, { productId }),
    listAccountOptions(db, ctx),
  ]);
  const holdings = await accountHoldings(db, ctx, catalog.items.filter((r) => r.type === "account").map((r) => r.id));
  const canOrganize = ctx.can("resource:organize", org.id);
  const missing = resources.filter((r) => r.status === "missing").length;

  return (
    <DashboardScreen
      dashboardId={dashboardId}
      range={range}
      path={`/p/${productId}`}
      topBar={<Crumbs items={[{ label: org.personal ? "Personal" : org.name, href: `/o/${org.id}` }, { label: product.name }]} />}
      entity={{ kind: "product", id: product.id, name: product.name, logo: product.icon, canEditLogo: ctx.can("resource:organize", org.id), href: `/p/${product.id}` }}
      subtitle={
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="truncate">{product.description || `Product of ${org.personal ? "your personal space" : org.name}`}</span>
          {product.url && <ProductAppLink url={product.url} name={product.name} className="lnk inline-flex items-center gap-1.5" />}
        </span>
      }
      stats={
        <>
          <Stat value={resources.length} label={resources.length === 1 ? "Resource" : "Resources"} />
          <Stat value={missing} badge={missing ? "check" : "all active"} tone={missing ? "bad" : "ok"} label="Missing" />
          {cost.totals[0] && <Stat value={money(cost.totals[0].amount, cost.totals[0].currency)} badge={`${cost.resources} with a cost`} label="Per month" />}
        </>
      }
      actions={
        <>
        {canOrganize && <EditProductButton product={{ id: product.id, name: product.name, description: product.description, url: product.url }} />}
        {manual && (
          <EnterMetricButton
            organizationId={org.id}
            products={[{ id: product.id, name: product.name }]}
            metrics={metricChoices()}
            currency={profile.currency ?? "USD"}
            canFinance={ctx.can("finance:read", org.id)}
            defaultProductId={product.id}
          />
        )}
        </>
      }
      tabs={
        <>
          <section aria-labelledby="sec-resources" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <SectionHead id="sec-resources" count={catalog.total || undefined}>Resources</SectionHead>
              <span className="text-[13px]" style={{ color: "var(--muted)" }}>Everything that belongs to {product.name}</span>
              {canOrganize && <span className="ml-auto"><AddResourceButton organizationId={org.id} productId={product.id} productName={product.name} accounts={accounts} /></span>}
            </div>
            {catalog.items.length ? (
              <ResourceViews resources={catalog.items} label={product.name} headingLevel="h3" accounts={accounts} holdings={holdings} sort={parseSort({ sort, dir })} />
            ) : (
              <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
                Nothing in {product.name} yet. Add a resource, or move one here from {org.personal ? "your resources" : "the organization's home"} or Unassigned.
              </p>
            )}
          </section>
        </>
      }
      footer={
        <>
          {manual && manual.length > 0 && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Values entered by hand</summary>
              <div className="pt-3">
                <ManualValues series={manual} />
              </div>
            </details>
          )}
        </>
      }
    />
  );
}
