import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { GlobeIcon, SettingsIcon } from "lucide-react";
import { CommandError, ensureOverviewDashboard, getBusinessProfile, listCatalogResources, listManualMetrics, listProductCards } from "@command/core";
import { EnterMetricButton, ManualValues } from "@/components/business/business-forms";
import { ProductCardView } from "@/components/catalog/product-card";
import { ResourceTable } from "@/components/catalog/resource-table";
import { Chip, SectionHead, Stat } from "@/components/cmd/primitives";
import { DashboardScreen } from "@/components/dashboard/dashboard-screen";
import { AddResourceButton, CreateProductButton } from "@/components/forms/org-forms";
import { iconSearchEnabled } from "@/lib/icon-search";
import { metricChoices } from "@/lib/metric-choices";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Home" };

/**
 * Home inside an organization (or your personal space): its dashboard, which
 * people shape (Edit → Edit layout), then its products, then the resources
 * that belong to no product. A product opens its own page with all of its
 * resources. The organization is chosen in the top bar.
 */
export default async function OrganizationHome({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ range?: string; product?: string }> }) {
  const [{ orgId }, { range, product }] = await Promise.all([params, searchParams]);
  // Old links to a product's overview on the organization page.
  if (product) redirect(`/p/${encodeURIComponent(product)}`);
  const { ctx, db, orgs, features: { features } } = await getShellData();
  const org = orgs.find((o) => o.id === orgId);
  if (!org) notFound();

  const dashboardId = await ensureOverviewDashboard(db, ctx, { organizationId: orgId }).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const canWrite = ctx.can("metrics:write", orgId);
  const canOrganize = ctx.can("resource:organize", orgId);
  const [profile, { products }, catalog, manual] = await Promise.all([
    getBusinessProfile(db, ctx, orgId),
    listProductCards(db, ctx, orgId),
    listCatalogResources(db, ctx, { organizationId: orgId, limit: 500 }),
    canWrite ? listManualMetrics(db, ctx, { organizationId: orgId }) : Promise.resolve(null),
  ]);
  const loose = catalog.items.filter((r) => !r.productId);
  const personal = org.personal;
  const iconSearch = iconSearchEnabled();
  const productList = products.map((p) => ({ id: p.id, name: p.name }));

  const subtitle = personal ? (
    <span>Only you can see this</span>
  ) : (
    <span className="flex flex-wrap items-center gap-2">
      {profile.description ? <span className="max-w-[460px] truncate">{profile.description}</span> : <span>Home</span>}
      {profile.stage && <Chip size="xs">{profile.stage}</Chip>}
      {profile.website && (
        <a className="lnk inline-flex items-center gap-1" href={profile.website} target="_blank" rel="noreferrer noopener">
          <GlobeIcon style={{ width: 13, height: 13 }} aria-hidden="true" /> {new URL(profile.website).host}
        </a>
      )}
    </span>
  );

  const footer = (
    <>
      {features.products && (
      <section aria-labelledby="sec-products" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <SectionHead id="sec-products" count={products.length || undefined}>{personal ? "Your products" : "Products"}</SectionHead>
          <span className="text-[13px]" style={{ color: "var(--muted)" }}>Open one for its dashboard and every resource in it</span>
          {canOrganize && <span className="ml-auto"><CreateProductButton organizationId={orgId} style="sm" /></span>}
        </div>
        {products.length ? (
          <div className="g12">
            {products.map((p) => <ProductCardView key={p.id} product={p} orgName={personal ? "Personal" : org.name} iconSearch={iconSearch} />)}
          </div>
        ) : (
          <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
            {personal ? "No products yet. A product groups the things behind one project of yours: its domain, server, repository." : "No products yet. A product groups the domains, apps and servers behind one thing you build."}
          </p>
        )}
      </section>
      )}

      {features.resources && (
      <section aria-labelledby="sec-resources" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <SectionHead id="sec-resources" count={loose.length || undefined}>{personal ? "Your resources" : "Resources not in a product"}</SectionHead>
          <span className="text-[13px]" style={{ color: "var(--muted)" }}>{personal ? "Things of yours that aren't part of a product" : "Resources of this organization that no product holds"}</span>
          {canOrganize && <span className="ml-auto"><AddResourceButton organizationId={orgId} products={productList} style="sm" /></span>}
        </div>
        {loose.length ? (
          <ResourceTable resources={loose} caption={personal ? "Your resources" : `Resources of ${org.name} not in a product`} />
        ) : (
          <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
            {catalog.items.length ? "Every resource here is in a product." : "No resources yet. Add one, or connect a service on Connections."}
          </p>
        )}
      </section>
      )}

      {manual && manual.length > 0 && (
        <details className="card p-5">
          <summary className="cursor-pointer font-medium">Values entered by hand</summary>
          <div className="pt-3">
            <ManualValues series={manual} />
          </div>
        </details>
      )}
    </>
  );

  return (
    <DashboardScreen
      dashboardId={dashboardId}
      range={range}
      path={`/o/${orgId}`}
      topBar={<span />}
      subtitle={subtitle}
      stats={
        <>
          <Stat value={products.length} label={products.length === 1 ? "Product" : "Products"} />
          <Stat value={catalog.total} badge={catalog.scope.missing ? `${catalog.scope.missing} missing` : undefined} tone={catalog.scope.missing ? "bad" : "default"} label={catalog.total === 1 ? "Resource" : "Resources"} />
        </>
      }
      actions={
        <>
          {manual && <EnterMetricButton organizationId={orgId} products={productList} metrics={metricChoices()} currency={profile.currency ?? "USD"} canFinance={ctx.can("finance:read", orgId)} />}
          <Link href={`/o/${orgId}/settings`} className="pill">
            <SettingsIcon aria-hidden="true" />
            {personal ? "Settings" : "Members and settings"}
          </Link>
        </>
      }
      footer={footer}
    />
  );
}
