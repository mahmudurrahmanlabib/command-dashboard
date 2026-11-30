import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { getMeetingAnalytics, listOrganizations } from "@command/core";
import { MeetingInsights } from "@/components/calendar/meeting-stats";
import { Crumbs, PageBody, PageHeader, PageTitle, Stat } from "@/components/cmd/primitives";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { formatHours } from "@/lib/format";
import { getShellData } from "@/lib/shell-data";
import { getViewerTimeZone } from "@/lib/viewer-tz";

export const metadata = { title: "Meeting insights" };

export default async function MeetingInsightsPage({ searchParams }: { searchParams: Promise<{ org?: string; business?: string }> }) {
  const sp = await searchParams;
  // ?business= is the old name of ?org=.
  const business = sp.org ?? sp.business;
  const { ctx, db } = await getShellData();
  const timeZone = await getViewerTimeZone();
  const orgs = await listOrganizations(db, ctx);
  const org = orgs.find((o) => o.id === business);
  const a = await getMeetingAnalytics(db, ctx, { timeZone, organizationId: org?.id });
  const orgNames = Object.fromEntries(orgs.map((o) => [o.id, o.personal ? "Personal" : o.name]));

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <Crumbs items={[{ label: "Calendar", href: "/calendar" }, { label: "Meeting insights" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={a.today.meetings} label="Today" />
            <Stat value={a.week.meetings} badge={formatHours(a.week.hours)} tone="conn" label="This week" />
            <Stat value={a.month.meetings} badge={formatHours(a.month.hours)} tone="conn" label="This month" />
          </>
        }
      >
        <Link className="cbtn" href="/calendar" aria-label="Back to the calendar"><ArrowLeftIcon className="i" aria-hidden="true" /></Link>
        <PageTitle>Meeting insights</PageTitle>
      </PageHeader>
      <PageBody>
        <nav aria-label="Organization" className="flex flex-wrap items-center gap-1.5">
          <Link href="/calendar/insights" className={`pill sm ${!org ? "solid" : ""}`}>All calendars</Link>
          {orgs.map((o) => (
            <Link key={o.id} href={`/calendar/insights?org=${o.id}`} className={`pill sm ${org?.id === o.id ? "solid" : ""}`}>{o.personal ? "Personal" : o.name}</Link>
          ))}
          <span className="ml-auto text-[12.5px]" style={{ color: "var(--faint)" }}>
            {a.calendars} calendar{a.calendars === 1 ? "" : "s"} · times in {a.timeZone.replace(/_/g, " ")}
            {a.failingSources ? ` · ${a.failingSources} source${a.failingSources === 1 ? "" : "s"} failing, so numbers may be incomplete` : ""}
          </span>
        </nav>
        {a.calendars === 0 ? (
          <div className="card p-10 text-center">
            <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>No calendars connected</p>
            <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>
              <Link className="lnk" href="/connections?add=google-calendar">Connect Google Calendar</Link>, Outlook, Cal.com, CalDAV or an ICS feed. Every number here comes from them.
            </p>
          </div>
        ) : (
          <MeetingInsights a={a} orgNames={orgNames} />
        )}
      </PageBody>
    </>
  );
}
