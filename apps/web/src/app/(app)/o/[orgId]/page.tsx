import { notFound, redirect } from "next/navigation";
import { GlobeIcon } from "lucide-react";
import { CommandError, ensureOverviewDashboard, getBusinessProfile, listManualMetrics, listProducts } from "@command/core";
import { EnterMetricButton, ManualValues } from "@/components/business/business-forms";
import { Chip, Crumbs } from "@/components/cmd/primitives";
import { DashboardScreen } from "@/components/dashboard/dashboard-screen";
import { OrgTabs } from "@/components/shell/org-tabs";
import { metricChoices } from "@/lib/metric-choices";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Organization" };

/**
 * An organization's page: its Overview, a dashboard of its own that starts
 * from a suggested layout and that people shape (Edit → Edit layout), with
 * tabs to its dashboards, products, resources and settings. Every link to an
 * organization comes here.
 */
export default async function OrganizationPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ range?: string; product?: string }> }) {
  const [{ orgId }, { range, product }] = await Promise.all([params, searchParams]);
  // Old links to a product's overview on the organization page.
  if (product) redirect(`/p/${encodeURIComponent(product)}`);
  const { ctx, db, orgs } = await getShellData();
  const org = orgs.find((o) => o.id === orgId);
  if (!org) notFound();

  const dashboardId = await ensureOverviewDashboard(db, ctx, { organizationId: orgId }).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const canWrite = ctx.can("metrics:write", orgId);
  const [profile, products, manual] = await Promise.all([
    getBusinessProfile(db, ctx, orgId),
    listProducts(db, ctx, orgId),
    canWrite ? listManualMetrics(db, ctx, { organizationId: orgId }) : Promise.resolve(null),
  ]);
  const name = org.personal ? "Personal" : org.name;

  const subtitle = (
    <span className="flex flex-wrap items-center gap-2">
      {profile.description ? <span className="max-w-[460px] truncate">{profile.description}</span> : <span>{org.personal ? "Your own space" : "Overview"}</span>}
      {profile.stage && <Chip size="xs">{profile.stage}</Chip>}
      {profile.website && (
        <a className="lnk inline-flex items-center gap-1" href={profile.website} target="_blank" rel="noreferrer noopener">
          <GlobeIcon style={{ width: 13, height: 13 }} aria-hidden="true" /> {new URL(profile.website).host}
        </a>
      )}
    </span>
  );

  return (
    <DashboardScreen
      dashboardId={dashboardId}
      range={range}
      path={`/o/${orgId}`}
      topBar={<Crumbs items={[{ label: "Organizations", href: "/organizations" }, { label: name }]} />}
      subtitle={subtitle}
      tabs={<OrgTabs org={org} active="overview" />}
      actions={
        manual && (
          <EnterMetricButton
            organizationId={orgId}
            products={products.map((p) => ({ id: p.id, name: p.name }))}
            metrics={metricChoices()}
            currency={profile.currency ?? "USD"}
            canFinance={ctx.can("finance:read", orgId)}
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
