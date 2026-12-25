import { getContentEvents, getUnifiedEvents, listOrganizations, listProducts } from "@command/core";
import { addDays, isValidTimeZone, startOfMonth, startOfWeek, startOfZonedDay, zonedDay } from "@command/core/tz";
import { CalendarView, type CalendarViewKind } from "@/components/calendar/calendar-view";
import { Chip, PageBody, PageHeader, PageTitle, Stat } from "@/components/cmd/primitives";
import { TodayDate, TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";
import { getViewerTimeZone } from "@/lib/viewer-tz";

export const metadata = { title: "Calendar" };

const VIEWS: CalendarViewKind[] = ["day", "week", "month", "agenda", "timeline"];

/** The days a view covers, as [first day, day after the last]. */
function rangeOf(view: CalendarViewKind, date: string): [string, string] {
  if (view === "day" || view === "timeline") return [date, addDays(date, 1)];
  if (view === "week") {
    const s = startOfWeek(date);
    return [s, addDays(s, 7)];
  }
  if (view === "agenda") return [date, addDays(date, 14)];
  const first = startOfMonth(date);
  const gridStart = startOfWeek(first);
  return [gridStart, addDays(gridStart, 42)];
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; event?: string }> }) {
  const params = await searchParams;
  const { ctx, db, features } = await getShellData();
  const timeZone = await getViewerTimeZone();
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const view = VIEWS.includes(params.view as CalendarViewKind) ? (params.view as CalendarViewKind) : "week";
  const today = zonedDay(new Date(), tz);
  const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today;
  const [fromDay, toDay] = rangeOf(view, date);
  const [{ events, calendars, truncated }, orgs, products, content] = await Promise.all([
    getUnifiedEvents(db, ctx, { from: startOfZonedDay(fromDay, tz), to: startOfZonedDay(toDay, tz), includeHidden: true }),
    listOrganizations(db, ctx),
    listProducts(db, ctx),
    features.features.content ? getContentEvents(db, ctx, { fromDay, toDay, timeZone: tz }) : { events: [], calendars: [] },
  ]);
  const meetings = events.filter((e) => e.isMeeting && e.calendarId && calendars.find((c) => c.id === e.calendarId)?.included);
  const hours = Math.round(meetings.reduce((n, e) => n + (Date.parse(e.endsAt) - Date.parse(e.startsAt)) / 3_600_000, 0) * 10) / 10;
  const failing = new Set(calendars.filter((c) => c.connectionEnabled && c.connectionError).map((c) => c.connectionId)).size;

  return (
    <>
      <TopBar>
        <TodayDate />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={meetings.length} badge={hours ? `${hours} h` : undefined} tone="conn" label={`Meetings this ${view === "month" ? "view" : view === "agenda" ? "fortnight" : view === "week" ? "week" : "day"}`} />
            <Stat value={calendars.length} badge={failing ? `${failing} failing` : undefined} tone={failing ? "bad" : "default"} label={calendars.length === 1 ? "Calendar" : "Calendars"} />
          </>
        }
      >
        <PageTitle>Calendar</PageTitle>
        <Chip size="lg">Every connected calendar</Chip>
      </PageHeader>
      <PageBody>
        <CalendarView
          view={view}
          date={date}
          timeZone={tz}
          events={[...events, ...content.events]}
          calendars={[...calendars, ...content.calendars]}
          orgs={orgs.map((o) => ({ id: o.id, name: o.personal ? "Personal" : o.name }))}
          products={products.map((p) => ({ id: p.id, name: p.name, organizationId: p.organizationId }))}
          openEventId={params.event}
          truncated={truncated}
        />
      </PageBody>
    </>
  );
}
