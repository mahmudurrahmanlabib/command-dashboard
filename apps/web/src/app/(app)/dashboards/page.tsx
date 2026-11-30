import Link from "next/link";
import { getOrgHealthRollup, getPendingByOrg, listDashboardSummaries } from "@command/core";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { DashboardCard } from "@/components/dashboard/dashboard-card";
import { CreateDashboardButton } from "@/components/forms/org-forms";
import { EntityLogo } from "@/components/logo";
import { OrgScope } from "@/components/shell/org-scope";
import { OrgTabs } from "@/components/shell/org-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { getOrgFilter, getShellData } from "@/lib/shell-data";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function DashboardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ ctx, db, session, orgs }, currentOrgId] = await Promise.all([getShellData(), searchParams.then(getOrgFilter)]);
  const [dashboards, rollup, pending] = await Promise.all([
    listDashboardSummaries(db, ctx, currentOrgId ?? undefined),
    getOrgHealthRollup(db, ctx),
    getPendingByOrg(db, ctx),
  ]);
  const current = currentOrgId ? orgs.find((o) => o.id === currentOrgId) : undefined;
  const groups = (current ? [current] : orgs).filter((o) => ctx.can("dashboard:read", o.id));
  const sections = dashboards.reduce((n, d) => n + d.sections.length, 0);
  const widgets = dashboards.reduce((n, d) => n + d.widgets, 0);
  const withDashboards = groups.filter((o) => dashboards.some((d) => d.organizationId === o.id) || pending[o.id]?.dashboards);
  const withoutDashboards = groups.filter((o) => !withDashboards.includes(o));
  const proposed = groups.reduce((n, o) => n + (pending[o.id]?.dashboards ?? 0), 0);

  return (
    <>
      <OrgScope orgId={currentOrgId} />
      <TopBar>
        <Crumbs items={[current ? { label: current.name, href: `/o/${current.id}` } : { label: "All organizations" }, { label: "Dashboards" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={dashboards.length} badge={proposed ? `+${proposed} proposed` : undefined} tone="hot" label={dashboards.length === 1 ? "Dashboard" : "Dashboards"} />
            <Stat value={sections} label={sections === 1 ? "Section" : "Sections"} />
            <Stat value={widgets} label={widgets === 1 ? "Widget" : "Widgets"} />
          </>
        }
      >
        <PageTitle>Dashboards</PageTitle>
        <Chip size="lg">{current ? current.name : plural(groups.length, "organization")}</Chip>
        {current && ctx.can("dashboard:write", current.id) && dashboards.length > 0 && (
          <CreateDashboardButton organizationId={current.id} organizationName={current.name} style="solid" />
        )}
      </PageHeader>

      <PageBody>
        {current && <OrgTabs org={current} active="dashboards" showAllHref="/dashboards" />}
        {groups.length === 0 && (
          <div className="card p-10 text-center">
            <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>No dashboards to show</p>
            <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>You aren't in an organization that has dashboards. Organizations come from command.yaml.</p>
          </div>
        )}
        {withDashboards.map((o) => {
          const list = dashboards.filter((d) => d.organizationId === o.id);
          const canCreate = ctx.can("dashboard:write", o.id);
          const h = rollup[o.id];
          const p = pending[o.id];
          return (
            <section key={o.id} aria-labelledby={`g-${o.id}`} className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 id={`g-${o.id}`} className="shead" style={{ paddingLeft: 8 }}>
                  <EntityLogo name={o.name} logo={o.logo} size={30} />
                  <Link href={`/o/${o.id}`} className="hover:underline">{o.name}</Link>
                  <b>{list.length}</b>
                </h2>
                {h?.uptimePct != null && <Chip tone={h.uptimePct >= 99.5 ? "ok" : h.uptimePct >= 98 ? "warn" : "bad"}>{h.uptimePct.toFixed(2)}% up</Chip>}
                {h?.openIssues ? <Chip tone="bad">{plural(h.openIssues, "issue")} open</Chip> : null}
                {!current && canCreate && (
                  <span className="ml-auto"><CreateDashboardButton organizationId={o.id} organizationName={o.name} style="sm" /></span>
                )}
              </div>
              <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
                {list.map((d) => <DashboardCard key={d.id} d={d} org={o} you={session.user.id} />)}
                {p?.dashboards ? (
                  <Link href={p.proposals[0]!.reviewPath} className="nc dashed flex flex-col justify-center gap-2 p-5" style={{ minHeight: 196 }}>
                    <Chip tone="hot" className="self-start">Proposed</Chip>
                    <span className="disp" style={{ fontSize: 20, fontWeight: 500 }}>{plural(p.dashboards, "dashboard change")} waiting</span>
                    <span className="text-[13px]" style={{ color: "var(--muted)" }}>Nothing changes until you approve. <span style={{ color: "var(--orange-tx)", fontWeight: 500 }}>Review</span></span>
                  </Link>
                ) : null}
              </div>
            </section>
          );
        })}

        {withoutDashboards.length > 0 && (
          <section aria-labelledby="g-none" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <SectionHead id="g-none" count={current ? undefined : withoutDashboards.length}>{current ? current.name : "No dashboard yet"}</SectionHead>
              {!current && <span className="text-[13px]" style={{ color: "var(--muted)" }}>Organizations without a dashboard</span>}
            </div>
            <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
              {withoutDashboards.map((o) => {
                const canCreate = ctx.can("dashboard:write", o.id);
                return (
                  <div key={o.id} className="flex flex-col items-start gap-3 p-5" style={{ minHeight: 196, borderRadius: 22, border: "1.5px dashed var(--line2)" }}>
                    <span className="flex items-center gap-2.5">
                      <EntityLogo name={o.name} logo={o.logo} size={36} />
                      <Link href={`/o/${o.id}`} className="disp hover:underline" style={{ fontSize: 20, fontWeight: 500 }}>{o.name}</Link>
                    </span>
                    <span className="text-[13px]" style={{ color: "var(--muted)" }}>
                      {canCreate ? "Start from a template built from this organization's catalog, or ask your AI to design one." : "Someone who can edit dashboards in this organization can create one."}
                    </span>
                    {canCreate && (
                      <span className="mt-auto">
                        <CreateDashboardButton organizationId={o.id} organizationName={o.name} style="solid" label="Create from a template" />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </PageBody>
    </>
  );
}
