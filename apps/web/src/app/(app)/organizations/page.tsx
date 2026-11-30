import Link from "next/link";
import { listBusinesses } from "@command/core";
import { NewOrganizationButton } from "@/components/admin/manage";
import { Chip, NotchArrow, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { RangePills, parseRange } from "@/components/home/range-pills";
import { deltaTone } from "@/components/kpi/kpi-tile";
import { EntityLogo } from "@/components/logo";
import { OrgScope } from "@/components/shell/org-scope";
import { PersonalMark } from "@/components/shell/personal-mark";
import { TodayDate, TopBar } from "@/components/shell/top-bar";
import { formatDelta, formatMetric } from "@/lib/format";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Organizations" };

function Figure({ label, kpi, restricted }: { label: string; kpi: { value: number; unit: string; currency: string | null; deltaPct: number | null; higherIsBetter: boolean } | null; restricted?: boolean }) {
  const delta = kpi ? formatDelta(kpi.deltaPct) : null;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="lbl truncate">{label}</span>
      {kpi ? (
        <span className="flex items-baseline gap-1.5">
          <span className="disp tabular-nums" style={{ fontSize: 22, fontWeight: 500 }}>{formatMetric(kpi.value, kpi.unit, kpi.currency, { compact: true })}</span>
          {delta && <Chip size="xs" tone={deltaTone(kpi)}>{delta}</Chip>}
        </span>
      ) : (
        <span style={{ color: "var(--faint)", fontSize: 13 }}>{restricted ? "Restricted" : "Not connected"}</span>
      )}
    </div>
  );
}

export default async function OrganizationsPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { range } = await searchParams;
  const days = parseRange(range);
  const { ctx, db } = await getShellData();
  const businesses = await listBusinesses(db, ctx, { days });
  const withRevenue = businesses.filter((b) => b.kpis.mrr || b.kpis.revenue).length;
  const failing = businesses.reduce((n, b) => n + b.failingSources, 0);

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <TodayDate />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={businesses.length} label={businesses.length === 1 ? "Organization" : "Organizations"} />
            <Stat value={withRevenue} badge="reporting revenue" tone={withRevenue ? "ok" : "default"} label="With revenue" />
            <Stat value={failing} badge={failing ? "sources failing" : "all syncing"} tone={failing ? "bad" : "ok"} label="Source problems" />
          </>
        }
      >
        <PageTitle>Organizations</PageTitle>
      </PageHeader>
      <PageBody>
        <section aria-labelledby="biz-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="biz-h" count={businesses.length}>All organizations</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>Open one for its overview, dashboards, products, resources and settings</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <RangePills days={days} path="/organizations" />
              {ctx.principal.isInstanceAdmin && <NewOrganizationButton />}
            </div>
          </div>
          {businesses.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>No organizations yet</p>
              <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>Organizations show up here. Instance admins can add one; then connect Stripe, analytics and more on Connections.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {businesses.map((b) => (
                <Link key={b.id} href={`/o/${b.id}?range=${days}`} className="nc flex flex-col gap-4 p-[18px]" style={{ minHeight: 230 }}>
                  <NotchArrow />
                  <span className="flex items-center gap-3 pr-12">
                    {b.personal && !b.logo ? <PersonalMark size={44} /> : <EntityLogo name={b.name} logo={b.logo} size={44} />}
                    <span className="flex min-w-0 flex-col">
                      <span className="disp truncate" style={{ fontSize: 20, fontWeight: 500 }}>{b.personal ? "Personal" : b.name}</span>
                      <span className="truncate" style={{ fontSize: 12.5, color: "var(--faint)" }}>
                        {[b.profile.stage ? b.profile.stage[0]!.toUpperCase() + b.profile.stage.slice(1) : null, `${b.products} product${b.products === 1 ? "" : "s"}`, `${b.resources} resource${b.resources === 1 ? "" : "s"}`, `${b.sources} source${b.sources === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </span>
                  <span className="grid grid-cols-2 gap-x-4 gap-y-3">
                    <Figure label="MRR" kpi={b.kpis.mrr} restricted={!b.canSeeFinance} />
                    <Figure label={`Revenue, ${days} d`} kpi={b.kpis.revenue} restricted={!b.canSeeFinance} />
                    <Figure label="Customers" kpi={b.kpis.customers} />
                    <Figure label={`Visitors, ${days} d`} kpi={b.kpis.visitors} />
                  </span>
                  <span className="mt-auto flex flex-wrap gap-1.5">
                    {b.health.uptimePct !== null && <Chip tone={b.health.uptimePct >= 99.5 ? "ok" : b.health.uptimePct >= 98 ? "warn" : "bad"}>{b.health.uptimePct.toFixed(2)}% up</Chip>}
                    {b.health.openIssues ? <Chip tone="bad">{b.health.openIssues} open issue{b.health.openIssues === 1 ? "" : "s"}</Chip> : <Chip>No issues</Chip>}
                    {b.failingSources > 0 && <Chip tone="bad">{b.failingSources} source{b.failingSources === 1 ? "" : "s"} failing</Chip>}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </PageBody>
    </>
  );
}
