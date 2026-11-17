import { getDomainExpiry, getHosting, getIssues, getOrgHealthRollup, getPendingByOrg, getResourceHealthContext, getUptime, listDashboards } from "@command/core";
import { Chip, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { DomainExpiryWidget, HostingWidget, IssuesWidget, UptimeWidget } from "@/components/health/health-widgets";
import { OrgCard } from "@/components/home/org-card";
import { RangePills, parseRange } from "@/components/home/range-pills";
import { OrgScope } from "@/components/shell/org-scope";
import { TodayDate, TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { range } = await searchParams;
  const days = parseRange(range);
  const { ctx, db, orgs, summary } = await getShellData();

  const [expiry, uptime, issues, hosting, rollup, pending, dashboards] = await Promise.all([
    getDomainExpiry(db, ctx, {}, { limit: 6 }),
    getUptime(db, ctx, {}, { days }),
    getIssues(db, ctx, {}, { days }),
    getHosting(db, ctx, {}),
    getOrgHealthRollup(db, ctx, { days }),
    getPendingByOrg(db, ctx),
    listDashboards(db, ctx),
  ]);
  const context = await getResourceHealthContext(db, ctx, [
    ...uptime.resources.filter((r) => !r.lastOk).map((r) => r.id),
    ...issues.open.map((i) => i.resourceId),
  ]);
  const orgNames = Object.fromEntries(orgs.map((o) => [o.id, o.name]));
  const orgOf = Object.fromEntries(
    Object.values(context).map((c) => [c.id, c.organizationId ? orgNames[c.organizationId] ?? "Another organization" : "Unassigned"]),
  );
  const nextRenewal = expiry.items.find((d) => d.daysLeft >= 0);

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <TodayDate />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={summary.totalResources} badge={summary.unassigned ? `${summary.unassigned} unassigned` : undefined} tone="hot" label="Resources" />
            <Stat value={issues.openCount} badge={issues.bySeverity.critical ? `${issues.bySeverity.critical} critical` : undefined} tone="bad" label="Open issues" />
            {nextRenewal && <Stat value={nextRenewal.daysLeft} badge="next renewal" tone="warn" label={nextRenewal.daysLeft === 1 ? "Day" : "Days"} />}
          </>
        }
      >
        <PageTitle>Overview</PageTitle>
        <Chip size="lg">{plural(orgs.length, "organization")}</Chip>
      </PageHeader>

      <PageBody>
        <section aria-labelledby="health-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="health-h">Health</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>
              Every organization you can see{summary.unassigned ? ", including Unassigned" : ""}
            </span>
            <RangePills days={days} className="ml-auto" />
          </div>
          <div className="g12">
            <div style={{ gridColumn: "span 6" }}>
              <UptimeWidget data={uptime} context={context} orgNames={orgNames} />
            </div>
            <div style={{ gridColumn: "span 6" }}>
              <IssuesWidget data={issues} orgOf={orgOf} />
            </div>
            <div style={{ gridColumn: "span 6" }}>
              <DomainExpiryWidget data={expiry} seeAllHref="/resources?type=domain" />
            </div>
            <div style={{ gridColumn: "span 6" }}>
              <HostingWidget data={hosting} size={190} />
            </div>
          </div>
        </section>

        <section aria-labelledby="orgs-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="orgs-h" count={orgs.length}>Organizations</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>From command.yaml</span>
          </div>
          {orgs.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>No organizations yet</p>
              <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>
                Organizations and their members are declared in command.yaml. Ask whoever runs Command to add you to one.
              </p>
            </div>
          ) : (
            <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              {orgs.map((o) => {
                const counts = summary.orgs[o.id];
                const first = dashboards.find((d) => d.organizationId === o.id);
                return (
                  <OrgCard
                    key={o.id}
                    org={{ id: o.id, name: o.name, logo: o.logo }}
                    href={first ? `/d/${first.id}` : `/o/${o.id}`}
                    resources={counts?.resources ?? 0}
                    products={counts?.products ?? 0}
                    health={rollup[o.id]}
                    pending={pending[o.id]}
                  />
                );
              })}
            </div>
          )}
        </section>
      </PageBody>
    </>
  );
}
