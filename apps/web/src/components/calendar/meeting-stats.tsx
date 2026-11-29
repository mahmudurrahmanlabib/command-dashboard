"use client";
/**
 * How time is spent, from connected calendars only: meetings today, this
 * week and this month, scheduled hours, free and busy time in working hours,
 * conflicts, and where meetings come from. Used on Meeting insights and by
 * the meeting-stats dashboard widget.
 */
import type { MeetingAnalytics } from "@command/core";
import { Bars, HBars, SplitBar } from "@/components/charts/charts";
import { Chip } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { formatHours } from "@/lib/format";

const PROVIDER_LABEL: Record<string, string> = { "google-calendar": "Google Calendar", "outlook-calendar": "Outlook", calcom: "Cal.com", caldav: "CalDAV", "ics-feed": "Calendar feeds" };
const CATEGORY_LABEL: Record<string, string> = { personal: "Personal", professional: "Professional", business: "Business", unclassified: "Not classified" };
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Figure({ value, label, sub, tone }: { value: React.ReactNode; label: string; sub?: string; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="disp tabular-nums" style={{ fontSize: 30, fontWeight: 500, lineHeight: 1.05, color: tone }}>{value}</span>
      <span className="truncate text-[12.5px]" style={{ color: "var(--muted)" }}>{label}</span>
      {sub && <span className="truncate text-[11.5px]" style={{ color: "var(--faint)" }}>{sub}</span>}
    </div>
  );
}

/** The headline numbers: today, this week, this month. */
export function MeetingFigures({ a, compact }: { a: MeetingAnalytics; compact?: boolean }) {
  return (
    <div className={compact ? "grid grid-cols-3 gap-3" : "grid grid-cols-2 gap-4 sm:grid-cols-4 xl:grid-cols-8"}>
      <Figure value={a.today.meetings} label="Meetings today" sub={a.today.upcoming ? `${a.today.upcoming} still to come` : a.today.meetings ? "All done" : undefined} />
      <Figure value={a.week.meetings} label="This week" sub={formatHours(a.week.hours)} />
      <Figure value={a.month.meetings} label="This month" sub={`${formatHours(a.month.hours)} scheduled`} />
      {!compact && (
        <>
          <Figure value={a.week.avgMinutes !== null ? `${a.week.avgMinutes} min` : "–"} label="Average meeting" sub="this week" />
          <Figure value={formatHours(a.week.freeHours)} label="Free this week" sub={`${a.workingHours.start}:00–${a.workingHours.end}:00, weekdays`} tone="var(--green-tx)" />
          <Figure value={formatHours(a.week.busyHours)} label="Busy this week" sub="in working hours" />
          <Figure value={a.week.conflicts} label="Conflicts this week" tone={a.week.conflicts ? "var(--amber-tx)" : undefined} />
          <Figure value={a.month.cancelled} label="Cancelled this month" sub="where calendars report it" />
        </>
      )}
    </div>
  );
}

/** The compact widget: figures, this week by day, providers. */
export function MeetingStatsCard({ a, title = "Meetings" }: { a: MeetingAnalytics; title?: string }) {
  const total = a.byProvider.reduce((n, p) => n + p.meetings, 0);
  return (
    <section className="hc h-full" aria-label={title}>
      <div className="flex items-center gap-2">
        <h3 className="disp m-0 flex-1" style={{ fontSize: 19, fontWeight: 500 }}>{title}</h3>
        {a.today.conflicts > 0 && <Chip tone="warn" size="xs">{a.today.conflicts} conflict{a.today.conflicts === 1 ? "" : "s"} today</Chip>}
      </div>
      {a.calendars === 0 ? (
        <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>Connect a calendar to see meetings here.</p>
      ) : (
        <>
          <MeetingFigures a={a} compact />
          <Bars items={a.week.days.map((d) => ({ label: WEEKDAY[new Date(`${d.day}T12:00:00Z`).getUTCDay()]!, value: d.hours, title: `${d.day}: ${d.meetings} meetings` }))} format={formatHours} height={70} highlight={a.week.days.findIndex((d) => d.day === a.today.day)} />
          {total > 0 && <SplitBar parts={a.byProvider.map((p) => ({ label: PROVIDER_LABEL[p.provider] ?? p.provider, value: p.meetings }))} format={(v) => `${v}`} />}
        </>
      )}
    </section>
  );
}

/** Everything, for the Meeting insights page. */
export function MeetingInsights({ a, orgNames }: { a: MeetingAnalytics; orgNames: Record<string, string> }) {
  const providerTotal = a.byProvider.reduce((n, p) => n + p.meetings, 0);
  const personal = a.byCategory.find((c) => c.category === "personal")?.hours ?? 0;
  const work = a.byCategory.filter((c) => c.category === "professional" || c.category === "business").reduce((n, c) => n + c.hours, 0);
  const unclassified = a.byCategory.find((c) => c.category === "unclassified")?.hours ?? 0;
  return (
    <div className="flex flex-col gap-5">
      <section className="hc">
        <MeetingFigures a={a} />
      </section>
      <div className="g12">
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-week">
          <h3 id="mi-week" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>This week, by day</h3>
          <Bars items={a.week.days.map((d) => ({ label: `${WEEKDAY[new Date(`${d.day}T12:00:00Z`).getUTCDay()]} ${Number(d.day.slice(8))}`, value: d.hours, title: `${d.meetings} meetings` }))} format={formatHours} highlight={a.week.days.findIndex((d) => d.day === a.today.day)} />
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-wd">
          <h3 id="mi-wd" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Which days fill up</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Meeting hours per weekday, last 8 weeks</span>
          <Bars items={[1, 2, 3, 4, 5, 6, 0].map((w) => ({ label: WEEKDAY[w]!, value: a.weekdays.find((x) => x.weekday === w)?.hours ?? 0 }))} format={formatHours} color="var(--blue)" />
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-weekly">
          <h3 id="mi-weekly" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Meeting hours over time</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Last 12 weeks</span>
          <Bars items={a.weekly.map((w) => ({ label: new Date(`${w.weekStart}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }), value: w.hours, title: `${w.meetings} meetings` }))} format={formatHours} highlight={a.weekly.length - 1} color="var(--violet)" />
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-monthly">
          <h3 id="mi-monthly" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Monthly volume</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Meetings per month</span>
          <Bars items={a.monthly.map((m) => ({ label: new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }), value: m.meetings, title: formatHours(m.hours) }))} format={(v) => `${v}`} highlight={a.monthly.length - 1} color="var(--teal)" />
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-prov">
          <h3 id="mi-prov" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Where meetings come from</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>This month</span>
          {providerTotal ? (
            <HBars items={a.byProvider.map((p) => ({ label: PROVIDER_LABEL[p.provider] ?? p.provider, value: p.meetings, sub: `${p.pct}% · ${formatHours(p.hours)}`, logo: <ProviderLogo name={p.provider} size={20} /> }))} format={(v) => `${v}`} />
          ) : (
            <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>No meetings this month yet.</p>
          )}
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-biz">
          <h3 id="mi-biz" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>By organization</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>This month, from tags and calendar settings</span>
          {a.byBusiness.length ? (
            <HBars items={a.byBusiness.map((b) => ({ label: b.organizationId ? (orgNames[b.organizationId] ?? "An organization you can’t see") : "Not tagged", value: b.hours, sub: `${b.meetings} meetings` }))} format={formatHours} />
          ) : (
            <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>No meetings this month yet.</p>
          )}
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-split">
          <h3 id="mi-split" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Personal and work time</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Set a category on a calendar or a meeting to classify it</span>
          {personal + work + unclassified > 0 ? (
            <SplitBar parts={[{ label: "Work", value: work, color: "var(--orange)" }, { label: "Personal", value: personal, color: "var(--green)" }, { label: "Not classified", value: unclassified, color: "var(--card2)" }].filter((p) => p.value > 0)} format={formatHours} />
          ) : (
            <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>No meetings this month yet.</p>
          )}
          <HBars items={a.byCategory.map((c) => ({ label: CATEGORY_LABEL[c.category] ?? c.category, value: c.hours, sub: `${c.meetings} meetings` }))} format={formatHours} />
        </section>
        <section className="hc" style={{ gridColumn: "span 6" }} aria-labelledby="mi-conf">
          <h3 id="mi-conf" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Upcoming conflicts</h3>
          <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Next 14 days, overlapping meetings you haven’t declined</span>
          {a.conflicts.length ? (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {a.conflicts.slice(0, 10).map((c, i) => (
                <li key={`${c.a.key}-${c.b.key}-${i}`} className="flex flex-col gap-0.5 rounded-[12px] p-2.5" style={{ background: "var(--amber-soft)" }}>
                  <span className="truncate text-[13px] font-medium">{c.a.title} ↔ {c.b.title}</span>
                  <span className="text-[12px]" style={{ color: "var(--muted)" }} suppressHydrationWarning>
                    {new Date(c.b.startsAt).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: a.timeZone })} · {c.a.calendarName} / {c.b.calendarName}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-[13px]" style={{ color: "var(--green-tx)" }}>No conflicts ahead.</p>
          )}
        </section>
      </div>
    </div>
  );
}
