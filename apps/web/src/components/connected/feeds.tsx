/**
 * Lists shared by pages and dashboard widgets: recent activity from connected
 * systems, and upcoming meetings from the unified calendar. No hooks, so they
 * render on the server or the client. Provider text is rendered as text.
 */
import Link from "next/link";
import { BotIcon, CircleDollarSignIcon, GitMergeIcon, MessageSquareIcon, RocketIcon, TriangleAlertIcon, UsersIcon, VideoIcon } from "lucide-react";
import type { ActivityView, ContentScheduleData, UnifiedEvent } from "@command/core";
import { Chip, ago } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { dayIn, formatMoney, isoDayIn, timeIn } from "@/lib/format";

const GROUP_OF: Record<string, { icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>; tone: string }> = {
  transaction: { icon: CircleDollarSignIcon, tone: "green" },
  refund: { icon: CircleDollarSignIcon, tone: "red" },
  payout: { icon: CircleDollarSignIcon, tone: "green" },
  subscription_started: { icon: CircleDollarSignIcon, tone: "green" },
  subscription_canceled: { icon: CircleDollarSignIcon, tone: "red" },
  customer: { icon: UsersIcon, tone: "blue" },
  deployment: { icon: RocketIcon, tone: "violet" },
  release: { icon: RocketIcon, tone: "orange" },
  pull_request: { icon: GitMergeIcon, tone: "violet" },
  commit: { icon: GitMergeIcon, tone: "violet" },
  issue: { icon: GitMergeIcon, tone: "amber" },
  workflow_run: { icon: RocketIcon, tone: "teal" },
  incident: { icon: TriangleAlertIcon, tone: "red" },
  alert: { icon: TriangleAlertIcon, tone: "red" },
  agent_session: { icon: BotIcon, tone: "teal" },
  agent_job: { icon: BotIcon, tone: "teal" },
  message: { icon: MessageSquareIcon, tone: "blue" },
  email: { icon: MessageSquareIcon, tone: "blue" },
  notification: { icon: MessageSquareIcon, tone: "amber" },
};

const safe = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

export function ActivityList({ items, empty = "Nothing yet. Activity appears as connected services report it.", compact }: { items: ActivityView[]; empty?: string; compact?: boolean }) {
  if (!items.length) return <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>{empty}</p>;
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {items.map((a, i) => {
        const g = GROUP_OF[a.kind] ?? { icon: MessageSquareIcon, tone: "blue" };
        const Icon = g.icon;
        const href = safe(a.url);
        const title = (
          <span className="truncate font-medium" title={a.title}>
            {a.title}
          </span>
        );
        return (
          <li key={a.id} className="flex min-w-0 items-center gap-3 py-2" style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
            <span className="grid size-8 flex-none place-items-center rounded-[10px]" style={{ background: `var(--${g.tone}-soft)`, color: `var(--${g.tone}-tx, var(--${g.tone}))` }} aria-hidden="true">
              <Icon className="i" style={{ width: 15, height: 15 }} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              {href ? (
                <a href={href} target="_blank" rel="noreferrer noopener" className="no-drag flex min-w-0 hover:underline">{title}</a>
              ) : a.resourceId ? (
                <Link href={`/r/${a.resourceId}`} className="no-drag flex min-w-0 hover:underline">{title}</Link>
              ) : (
                title
              )}
              {!compact && (
                <span className="truncate" style={{ color: "var(--faint)", fontSize: 12 }}>
                  {[a.kindLabel, a.detail, a.actor, a.resourceName ?? a.connectionName].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
            {a.amount !== null && <span className="shrink-0 font-semibold tabular-nums" style={{ color: a.kind === "refund" || a.kind === "subscription_canceled" ? "var(--red-tx)" : "var(--green-tx)" }}>{formatMoney(a.amount, a.currency)}</span>}
            <span className="shrink-0" style={{ color: "var(--faint)", fontSize: 12 }} suppressHydrationWarning>{ago(a.occurredAt)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Upcoming meetings, grouped by day, in the viewer's time zone. */
export function AgendaList({ events, timeZone, empty = "No upcoming meetings.", limit = 20 }: { events: UnifiedEvent[]; timeZone: string; empty?: string; limit?: number }) {
  if (!events.length) return <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>{empty}</p>;
  const shown = events.slice(0, limit);
  const days: { day: string; label: string; items: UnifiedEvent[] }[] = [];
  for (const e of shown) {
    const day = e.allDay && e.startDate ? e.startDate : isoDayIn(e.startsAt, timeZone);
    let g = days.find((d) => d.day === day);
    if (!g) {
      g = { day, label: e.allDay && e.startDate ? dayIn(`${e.startDate}T12:00:00Z`, "UTC") : dayIn(e.startsAt, timeZone), items: [] };
      days.push(g);
    }
    g.items.push(e);
  }
  const today = isoDayIn(new Date(), timeZone);
  return (
    <div className="flex flex-col gap-3">
      {days.map((d) => (
        <div key={d.day} className="flex flex-col gap-1.5">
          <span className="lbl">{d.day === today ? "Today" : d.label}</span>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {d.items.map((e) => (
              <li key={e.key} className="flex min-w-0 items-center gap-3 rounded-[14px] px-3 py-2" style={{ background: "var(--card2)", borderLeft: `3px solid ${e.color}` }}>
                <span className="w-[86px] shrink-0 tabular-nums" style={{ fontSize: 12.5, color: "var(--muted)" }} suppressHydrationWarning>
                  {e.allDay ? "All day" : `${timeIn(e.startsAt, timeZone)}–${timeIn(e.endsAt, timeZone)}`}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <Link href={`/calendar?event=${e.id}&date=${d.day}`} className="no-drag truncate font-medium hover:underline" title={e.title}>{e.title}</Link>
                  <span className="flex min-w-0 items-center gap-1.5 truncate" style={{ fontSize: 12, color: "var(--faint)" }}>
                    <ProviderLogo name={e.provider} size={16} />
                    <span className="truncate">{e.calendarName}{e.attendeeCount > 1 ? ` · ${e.attendeeCount} people` : ""}{e.sources.length > 1 ? ` · in ${e.sources.length} calendars` : ""}</span>
                  </span>
                </span>
                {e.conflict && <Chip tone="warn" size="xs">Conflict</Chip>}
                {e.meetingUrl && /^https:\/\//i.test(e.meetingUrl) && (
                  <a className="cbtn no-drag" href={e.meetingUrl} target="_blank" rel="noreferrer noopener" aria-label={`Join ${e.title}`} style={{ width: 32, height: 32 }}>
                    <VideoIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Upcoming posts from the content calendar, by day. */
export function ContentScheduleList({ data }: { data: ContentScheduleData }) {
  if (!data.items.length) return <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>No posts planned.</p>;
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {data.items.map((c, i) => {
        const posts = c.posts.filter((p) => p.status !== "parked" && p.status !== "skipped");
        return (
          <li key={c.id} className="flex min-w-0 items-baseline gap-3 py-2" style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
            <span className="w-[52px] shrink-0 text-[12px]" style={{ color: "var(--faint)" }}>{c.date === data.today ? "Today" : new Date(`${c.date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium" title={c.title}>{c.title}</span>
              <span className="truncate" style={{ color: "var(--faint)", fontSize: 12 }}>{[c.brand, [...new Set(posts.map((p) => p.platform))].join(", ")].filter(Boolean).join(" · ")}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
