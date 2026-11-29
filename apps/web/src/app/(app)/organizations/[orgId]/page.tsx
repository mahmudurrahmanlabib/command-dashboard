import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronDownIcon, GlobeIcon } from "lucide-react";
import { CommandError, METRICS, ensureOverviewDashboard, getBusinessProfile, listManualMetrics, listProducts } from "@command/core";
import { EditBusinessButton, EnterMetricButton, ManualValues, type MetricChoice } from "@/components/business/business-forms";
import { Chip, Crumbs } from "@/components/cmd/primitives";
import { DashboardScreen } from "@/components/dashboard/dashboard-screen";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Organization" };

const NOT_FOR_ENTRY = ["cpu_usage", "memory_usage", "disk_usage", "dns_queries", "dns_blocked", "email_unread", "messages"];

/**
 * An organization's page (or one product's, with ?product=): its own Overview
 * dashboard. It starts from a suggested layout; people who can edit dashboards
 * keep the widgets they use, remove the rest and add others, and AI clients can
 * propose changes to it like any dashboard.
 */
export default async function OrganizationPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ range?: string; product?: string }> }) {
  const [{ orgId }, { range, product: productParam }] = await Promise.all([params, searchParams]);
  const { ctx, db, orgs } = await getShellData();
  const org = orgs.find((o) => o.id === orgId);
  if (!org) notFound();
  const products = await listProducts(db, ctx, orgId);
  const product = productParam ? products.find((p) => p.id === productParam) : undefined;
  if (productParam && !product) notFound();

  const dashboardId = await ensureOverviewDashboard(db, ctx, { organizationId: orgId, productId: product?.id }).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const [profile, manual] = await Promise.all([getBusinessProfile(db, ctx, orgId), ctx.can("metrics:write", orgId) ? listManualMetrics(db, ctx, { organizationId: orgId, productId: product?.id }) : Promise.resolve(null)]);

  const base = `/organizations/${orgId}`;
  const path = product ? `${base}?product=${product.id}` : base;
  const canEditProfile = ctx.can("org:update", orgId);
  const canFinance = ctx.can("finance:read", orgId);
  const metricChoices: MetricChoice[] = METRICS.filter((m) => !m.key.startsWith("ai_") && !m.key.startsWith("agent_") && !NOT_FOR_ENTRY.includes(m.key)).map((m) => ({ key: m.key, label: m.label, unit: m.unit, sensitive: m.sensitive, category: m.category }));

  const subtitle = (
    <span className="flex flex-wrap items-center gap-2">
      {product ? <span>{product.name}</span> : profile.description ? <span className="max-w-[460px] truncate">{profile.description}</span> : <span>Overview</span>}
      {profile.stage && <Chip size="xs">{profile.stage}</Chip>}
      {profile.website && (
        <a className="lnk inline-flex items-center gap-1" href={profile.website} target="_blank" rel="noreferrer noopener">
          <GlobeIcon style={{ width: 13, height: 13 }} aria-hidden="true" /> {new URL(profile.website).host}
        </a>
      )}
    </span>
  );

  const actions = (
    <>
      {products.length > 0 && (
        <details className="relative">
          <summary className="pill list-none" style={{ cursor: "pointer" }}>
            {product ? product.name : "Whole organization"} <ChevronDownIcon aria-hidden="true" />
          </summary>
          <nav aria-label="Product" className="absolute right-0 z-20 mt-2 flex max-h-[320px] w-[220px] flex-col gap-0.5 overflow-auto p-2" style={{ background: "var(--card)", borderRadius: 14, boxShadow: "var(--shadow-pop)" }}>
            <Link href={base} className={`pill sm justify-start ${!product ? "solid" : ""}`}>Whole organization</Link>
            {products.map((p) => (
              <Link key={p.id} href={`${base}?product=${p.id}`} className={`pill sm justify-start ${product?.id === p.id ? "solid" : ""}`}>{p.name}</Link>
            ))}
          </nav>
        </details>
      )}
      {canEditProfile && !product && <EditBusinessButton organizationId={orgId} name={org.name} profile={profile} />}
      {manual && <EnterMetricButton organizationId={orgId} products={products.map((p) => ({ id: p.id, name: p.name }))} metrics={metricChoices} currency={profile.currency ?? "USD"} canFinance={canFinance} defaultProductId={product?.id} />}
    </>
  );

  const footer =
    manual && manual.length > 0 ? (
      <details className="card p-5">
        <summary className="cursor-pointer font-medium">Values entered by hand</summary>
        <div className="pt-3">
          <ManualValues series={manual} />
        </div>
      </details>
    ) : undefined;

  return (
    <DashboardScreen
      dashboardId={dashboardId}
      range={range}
      path={path}
      topBar={<Crumbs items={[{ label: "Organizations", href: "/organizations" }, { label: org.name, href: product ? base : undefined }, ...(product ? [{ label: product.name }] : [])]} />}
      subtitle={subtitle}
      actions={actions}
      footer={footer}
    />
  );
}
