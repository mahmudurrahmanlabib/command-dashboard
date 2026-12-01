import Link from "next/link";
import { CalendarDaysIcon, PlugIcon } from "lucide-react";
import { getDomainExpiry, getHosting, getIssues, getMeetingAnalytics, getOrgHealthRollup, getPendingByOrg, getResourceHealthContext, getUptime, listIntegrations, listProductCards } from "@command/core";
import { MeetingStatsCard } from "@/components/calendar/meeting-stats";
import { Chip, PageBody, PageHeader, PageTitle, SectionHead, Stat, ago } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { AgendaList } from "@/components/connected/feeds";
import { DomainExpiryWidget, HostingWidget, IssuesWidget, UptimeWidget } from "@/components/health/health-widgets";
import { OrgCard } from "@/components/home/org-card";
import { NewProductButton } from "@/components/catalog/catalog-dialogs";
import { ProductsSection } from "@/components/catalog/products-section";
import { iconSearchEnabled } from "@/lib/icon-search";
import { RangePills, parseRange } from "@/components/home/range-pills";
import { OrgScope } from "@/components/shell/org-scope";
import { TodayDate, TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";
import { getViewerTimeZone } from "@/lib/viewer-tz";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { range } = await searchParams;
  const days = parseRange(range);
  const [{ ctx, db, orgs, summary, features: { features } }, timeZone] = await Promise.all([getShellData(), getViewerTimeZone()]);

  const [expiry, uptime, issues, hosting, rollup, pending, meetings, integrations, productCards] = await Promise.all([
    getDomainExpiry(db, ctx, {}, { limit: 6 }),
    getUptime(db, ctx, {}, { days }),
    getIssues(db, ctx, {}, { days }),
    getHosting(db, ctx, {}),
    getOrgHealthRollup(db, ctx, { days }),
    getPendingByOrg(db, ctx),
    getMeetingAnalytics(db, ctx, { timeZone }),
    listIntegrations(db, ctx),
    features.products ? listProductCards(db, ctx) : Promise.resolve({ products: [], canCreateIn: [] as string[] }),
  ]);
  const nowIso = new Date().toISOString();
  const laterToday = meetings.today.agenda.filter((e) => e.endsAt > nowIso);
  const attention = integrations.filter((i) => i.status === "failing" || i.status === "stale" || i.status === "no_connector");
  const syncing = integrations.filter((i) => i.status === "healthy").length;
  const off = integrations.filter((i) => i.status === "off").length;
  const waiting = integrations.filter((i) => i.status === "waiting").length;
  const context = await getResourceHealthContext(db, ctx, [
    ...uptime.resources.filter((r) => !r.lastOk).map((r) => r.id),
    ...issues.open.map((i) => i.resourceId),
  ]);
  const orgNames = Object.fromEntries(orgs.map((o) => [o.id, o.name]));
  const orgOf = Object.fromEntries(
    Object.values(context).map((c) => [c.id, c.organizationId ? orgNames[c.organizationId] ?? "Another organization" : "Unassigned"]),
  );
  const nextRenewal = expiry.items.find((d) => d.daysLeft >= 0);
  const personal = orgs.find((o) => o.personal);
  const teams = orgs.filter((o) => !o.personal);
  const card = (o: (typeof orgs)[number]) => {
    const counts = summary.orgs[o.id];
    return (
      <OrgCard
        key={o.id}
        org={{ id: o.id, name: o.name, logo: o.logo, personal: o.personal }}
        href={`/o/${o.id}`}
        resources={counts?.resources ?? 0}
        products={counts?.products ?? 0}
        health={rollup[o.id]}
        pending={pending[o.id]}
      />
    );
  };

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
            {features.calendar && meetings.calendars > 0 && <Stat value={meetings.today.meetings} badge={meetings.today.upcoming ? `${meetings.today.upcoming} to come` : undefined} tone="conn" label={meetings.today.meetings === 1 ? "Meeting today" : "Meetings today"} />}
            {nextRenewal && <Stat value={nextRenewal.daysLeft} badge="next renewal" tone="warn" label={nextRenewal.daysLeft === 1 ? "Day" : "Days"} />}
          </>
        }
      >
        <PageTitle>Home</PageTitle>
        <Chip size="lg">{plural(teams.length, "organization")}</Chip>
      </PageHeader>

      <PageBody>
        {features.products && (
          <ProductsSection
            products={productCards.products}
            orgNameOf={(id) => {
              const o = orgs.find((x) => x.id === id);
              return o?.personal ? "Personal" : o?.name ?? "an organization";
            }}
            hint={teams.length > 1 ? "Every product you can see, across organizations" : "Open one for its dashboard and every resource in it"}
            action={productCards.canCreateIn.length ? <NewProductButton orgs={orgs.filter((o) => productCards.canCreateIn.includes(o.id)).map((o) => ({ id: o.id, name: o.personal ? "Personal" : o.name }))} size="sm" /> : undefined}
            empty={productCards.canCreateIn.length ? "No products yet. A product groups the domains, apps and servers behind one thing you build." : undefined}
            iconSearch={iconSearchEnabled()}
          />
        )}

        {(features.calendar || features.sources) && (
        <section aria-labelledby="today-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="today-h">{features.calendar ? "Today" : "Sources"}</SectionHead>
            {features.calendar && (
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>
              {meetings.calendars ? `${plural(meetings.calendars, "calendar")} · times in ${meetings.timeZone.replace(/_/g, " ")}` : "Your day, from your connected calendars"}
              {meetings.failingSources ? ` · ${plural(meetings.failingSources, "calendar source")} failing` : ""}
            </span>
            )}
            {features.calendar && <Link className="pill sm ml-auto" href="/calendar"><CalendarDaysIcon aria-hidden="true" />Calendar</Link>}
          </div>
          <div className="g12">
            {features.calendar && (
            <section aria-labelledby="agenda-h" className="hc" style={{ gridColumn: "span 5" }}>
              <h3 id="agenda-h" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Agenda</h3>
              {meetings.calendars === 0 ? (
                <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>
                  <Link className="lnk" href="/connections?add=google-calendar">Connect Google Calendar</Link>, Outlook, Cal.com, CalDAV or an ICS feed to see your meetings here.
                </p>
              ) : (
                <AgendaList events={laterToday} timeZone={meetings.timeZone} empty={meetings.today.meetings ? "Nothing else today." : "Nothing scheduled today."} limit={6} />
              )}
            </section>
            )}
            {features.calendar && (
            <div style={{ gridColumn: "span 4" }}>
              <MeetingStatsCard a={meetings} title="Meetings" />
            </div>
            )}
            {features.sources && (
            <section aria-labelledby="attention-h" className="hc" style={{ gridColumn: features.calendar ? "span 3" : "span 12" }}>
              <div className="flex items-center gap-2">
                <h3 id="attention-h" className="disp m-0 flex-1" style={{ fontSize: 19, fontWeight: 500 }}>Integrations</h3>
                {attention.length > 0 ? (
                  <Chip size="xs" tone="bad">{attention.length} need attention</Chip>
                ) : syncing > 0 && syncing + off === integrations.length ? (
                  <Chip size="xs" tone="ok">All syncing</Chip>
                ) : null}
              </div>
              {attention.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                  {attention.slice(0, 5).map((i) => (
                    <li key={i.connectionId} className="flex min-w-0 items-center gap-2.5">
                      <ProviderLogo name={i.provider} size={26} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[13.5px] font-medium">{i.name}</span>
                        <span className="truncate text-[12px]" style={{ color: i.lastError ? "var(--red-tx)" : "var(--faint)" }} title={i.lastError ?? undefined}>
                          {i.status === "no_connector" ? "No connector for this provider" : i.lastError ?? (i.lastSyncAt ? `Last synced ${ago(i.lastSyncAt)}` : "Never synced")}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>
                  {integrations.length
                    ? [syncing ? `${plural(syncing, "integration")} syncing` : null, waiting ? `${waiting} waiting for a first sync` : null, off ? `${off} switched off` : null].filter(Boolean).join(", ") + "."
                    : "Nothing connected yet. Calendars, payments, analytics, AI providers and infrastructure all connect from one place."}
                </p>
              )}
              <Link className="lnk mt-auto inline-flex items-center gap-1.5 text-[13px]" href="/connections"><PlugIcon style={{ width: 14, height: 14 }} aria-hidden="true" />{integrations.length ? "Manage connections" : "Connect a service"}</Link>
            </section>
            )}
          </div>
        </section>
        )}

        <section aria-labelledby="health-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="health-h">Health</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>
              Every organization you can see{summary.unassigned ? ", including Unassigned" : ""}
            </span>
            <RangePills days={days} className="ml-auto" />
          </div>
          <div className="g12">
            {features.operations && (
            <div style={{ gridColumn: "span 6" }}>
              <UptimeWidget data={uptime} context={context} orgNames={orgNames} />
            </div>
            )}
            {features.operations && (
            <div style={{ gridColumn: "span 6" }}>
              <IssuesWidget data={issues} orgOf={orgOf} />
            </div>
            )}
            <div style={{ gridColumn: "span 6" }}>
              <DomainExpiryWidget data={expiry} seeAllHref="/resources?type=domain" />
            </div>
            <div style={{ gridColumn: "span 6" }}>
              <HostingWidget data={hosting} size={190} />
            </div>
          </div>
        </section>

        {personal && (
          <section aria-labelledby="personal-h" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <SectionHead id="personal-h">Personal</SectionHead>
              <span className="text-[13px]" style={{ color: "var(--muted)" }}>Your own space. Only you can see it</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{card(personal)}</div>
          </section>
        )}

        <section aria-labelledby="orgs-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="orgs-h" count={teams.length}>Organizations</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>From command.yaml</span>
          </div>
          {teams.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>No organizations yet</p>
              <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>
                Organizations and their members are declared in command.yaml. Ask whoever runs Command to add you to one.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{teams.map(card)}</div>
          )}
        </section>
      </PageBody>
    </>
  );
}
