import Link from "next/link";
import { brandColor, getContentFacets, listContent, listOrganizations } from "@command/core";
import { addDays, isValidTimeZone, startOfMonth, startOfWeek, zonedDay } from "@command/core/tz";
import { ContentBoard, type ContentTab } from "@/components/content/content-board";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, Stat } from "@/components/cmd/primitives";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";
import { getViewerTimeZone } from "@/lib/viewer-tz";

export const metadata = { title: "Content" };

const TABS: ContentTab[] = ["month", "list", "tasks", "ideas"];

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ tab?: string; date?: string; item?: string }> }) {
  const params = await searchParams;
  const { ctx, db, features } = await getShellData();
  const top = (
    <>
      <OrgScope orgId={null} />
      <TopBar><Crumbs items={[{ label: "General" }, { label: "Content" }]} /></TopBar>
    </>
  );
  if (!features.features.content) {
    return (
      <>
        {top}
        <PageHeader><PageTitle>Content</PageTitle></PageHeader>
        <PageBody>
          <div className="card p-10 text-center">
            <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>The content calendar is switched off</p>
            <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>Turn it on in <Link className="lnk" href="/settings#features">Settings → Features</Link>.</p>
          </div>
        </PageBody>
      </>
    );
  }
  const viewerTz = await getViewerTimeZone();
  const today = zonedDay(new Date(), isValidTimeZone(viewerTz) ? viewerTz : "UTC");
  const tab = TABS.includes(params.tab as ContentTab) ? (params.tab as ContentTab) : "month";
  const valid = params.date && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(params.date);
  const date = valid ? params.date! : today;
  const gridStart = startOfWeek(startOfMonth(date));
  const range = tab === "list" ? { from: date, to: addDays(date, 14) } : tab === "month" ? { from: gridStart, to: addDays(gridStart, 42) } : {};
  const [{ items, total }, facets, orgs, todays] = await Promise.all([
    listContent(db, ctx, { ...range, ...(tab === "tasks" ? { type: "task" as const } : tab === "ideas" ? { type: "idea" as const } : {}), limit: 1000 }),
    getContentFacets(db, ctx),
    listOrganizations(db, ctx),
    listContent(db, ctx, { from: today, to: addDays(today, 1), limit: 200 }),
  ]);
  const live = todays.items.flatMap((i) => i.posts).filter((p) => p.status !== "parked" && p.status !== "skipped");
  const out = live.filter((p) => p.status === "posted").length;
  const tasks = todays.items.filter((i) => i.type === "task" && i.stage !== "done").length;

  return (
    <>
      {top}
      <PageHeader
        stats={
          <>
            <Stat value={live.length} badge={out ? `${out} posted` : undefined} tone="ok" label={live.length === 1 ? "Post today" : "Posts today"} />
            <Stat value={tasks} label={tasks === 1 ? "Task left today" : "Tasks left today"} />
          </>
        }
      >
        <PageTitle>Content</PageTitle>
        <Chip size="lg">Posts, tasks and ideas</Chip>
      </PageHeader>
      <PageBody>
        <ContentBoard
          key={params.item ?? ""}
          tab={tab}
          date={date}
          today={today}
          items={items}
          truncated={total > items.length}
          empty={facets.total === 0}
          facets={facets}
          colors={Object.fromEntries(facets.brands.map((b) => [b, brandColor(b)]))}
          orgs={orgs.map((o) => ({ id: o.id, name: o.personal ? "Personal" : o.name, personal: !!o.personal, canWrite: ctx.can("content:write", o.id) }))}
          openId={params.item}
        />
      </PageBody>
    </>
  );
}
