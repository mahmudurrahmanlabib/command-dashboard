"use client";
/**
 * The unified calendar: every connected calendar in one place, as a day,
 * week, month, agenda or timeline view, in the viewer's time zone.
 *
 * Which calendars show is each viewer's own choice (kept in this browser);
 * provider, business and category filters narrow it further. Copies of one
 * meeting in several calendars appear once, listing every source. Clicking
 * an event shows its details, links to the original, tags it with a
 * business, and, where the provider allows it, edits or cancels it.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { BarChart3Icon, ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, MapPinIcon, PlusIcon, Settings2Icon, TriangleAlertIcon, UsersIcon, VideoIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import type { CalendarView as CalendarInfo, UnifiedEvent } from "@command/core";
import { addDays, diffDays, startOfMonth, startOfWeek, zonedParts, zonedTimeToUtc } from "@command/core/tz";
import { calendarSettingsAction, cancelEventAction, createEventAction, tagEventAction, updateEventAction } from "@/app/integration-actions";
import { Chip } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { Actions, Field, Frame } from "@/components/forms/org-forms";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type CalendarViewKind = "day" | "week" | "month" | "agenda" | "timeline";
type Org = { id: string; name: string };
type Product = { id: string; name: string; organizationId: string };

type Props = {
  view: CalendarViewKind;
  date: string;
  timeZone: string;
  events: UnifiedEvent[];
  calendars: CalendarInfo[];
  orgs: Org[];
  products: Product[];
  openEventId?: string;
  truncated: boolean;
};

const HOUR = 48;
const PROVIDER_LABEL: Record<string, string> = { "google-calendar": "Google", "outlook-calendar": "Outlook", calcom: "Cal.com", caldav: "CalDAV", "ics-feed": "Feed", content: "Content" };
const CATEGORY_LABEL: Record<string, string> = { personal: "Personal", professional: "Professional", business: "Business" };
const HIDDEN_KEY = "command:calendar:hidden";

/* Time helpers in the viewer's zone --------------------------------------------------- */

const dayOfInstant = (iso: string | Date, tz: string) => {
  const p = zonedParts(new Date(iso), tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
};
const dayStartMs = (day: string, tz: string) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return zonedTimeToUtc({ year: y, month: m, day: d }, tz).getTime();
};
const time = (iso: string, tz: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

function rangeTitle(view: CalendarViewKind, date: string) {
  if (view === "day" || view === "timeline") return dayLabel(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (view === "month") return dayLabel(date, { month: "long", year: "numeric" });
  const start = view === "week" ? startOfWeek(date) : date;
  const end = addDays(start, view === "week" ? 6 : 13);
  return `${dayLabel(start, { day: "numeric", month: "short" })} – ${dayLabel(end, { day: "numeric", month: "short", year: "numeric" })}`;
}

function step(view: CalendarViewKind, date: string, dir: 1 | -1) {
  if (view === "month") {
    const [y, m] = date.split("-").map(Number) as [number, number];
    const t = y * 12 + (m - 1) + dir;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
  }
  return addDays(date, (view === "week" ? 7 : view === "agenda" ? 14 : 1) * dir);
}

/** Events that touch a local day (all-day by date, timed by instant). */
function onDay(e: UnifiedEvent, day: string, tz: string) {
  if (e.allDay && e.startDate) return e.startDate <= day && (e.endDate ?? addDays(e.startDate, 1)) > day;
  const start = dayStartMs(day, tz);
  const end = dayStartMs(addDays(day, 1), tz);
  return Date.parse(e.startsAt) < end && Date.parse(e.endsAt) > start;
}

/** Side-by-side lanes for overlapping timed events in one day column. */
function layoutDay(events: UnifiedEvent[], day: string, tz: string) {
  const start = dayStartMs(day, tz);
  const end = dayStartMs(addDays(day, 1), tz);
  const items = events
    .filter((e) => !e.allDay && onDay(e, day, tz))
    .map((e) => {
      const s = Math.max(start, Date.parse(e.startsAt));
      const f = Math.min(end, Date.parse(e.endsAt));
      return { e, top: ((s - start) / 60_000 / 60) * HOUR, height: Math.max(18, ((f - s) / 60_000 / 60) * HOUR), s, f, lane: 0, lanes: 1 };
    })
    .sort((a, b) => a.s - b.s || b.f - a.f);
  let cluster: typeof items = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    cluster.forEach((c) => (c.lanes = lanes));
    cluster = [];
  };
  for (const it of items) {
    if (it.s >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    const used = new Set(cluster.filter((c) => c.f > it.s).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    it.lane = lane;
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.f);
  }
  flush();
  return items;
}

const randomHex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

/* The view ---------------------------------------------------------------------------- */

export function CalendarView(props: Props) {
  const router = useRouter();
  const { view, date, timeZone: tz } = props;
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [providers, setProviders] = useState<Set<string>>(new Set());
  const [business, setBusiness] = useState<string>("");
  const [category, setCategory] = useState<string>("");
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(props.openEventId ?? null);
  const [creating, setCreating] = useState<{ start: string; allDay: boolean } | null>(null);
  const [settingsFor, setSettingsFor] = useState<CalendarInfo | null>(null);

  useEffect(() => {
    try {
      setHidden(new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]") as string[]));
    } catch {
      /* storage unavailable: everything shows */
    }
  }, []);
  const toggleCalendar = (id: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });

  const shownCalendars = props.calendars.filter((c) => c.included && !hidden.has(c.id));
  // Posts and tasks open on the content calendar, where they can be changed.
  const openEvent = (id: string) => (props.events.find((e) => e.id === id)?.provider === "content" ? router.push(`/content?item=${encodeURIComponent(id)}`) : setOpenId(id));
  const events = useMemo(
    () =>
      props.events.filter(
        (e) =>
          e.sources.some((s) => shownCalendars.some((c) => c.id === s.calendarId)) &&
          (!providers.size || e.sources.some((s) => providers.has(s.provider))) &&
          (!business || e.context.organizationId === business || (!e.context.organizationId && e.organizationId === business)) &&
          (!category || (category === "unclassified" ? !e.context.category : e.context.category === category)) &&
          (!conflictsOnly || e.conflict),
      ),
    [props.events, shownCalendars, providers, business, category, conflictsOnly],
  );
  const providerList = [...new Set(props.calendars.map((c) => c.provider))];
  const writable = props.calendars.filter((c) => c.canCreate);
  const open = openId ? props.events.find((e) => e.id === openId || e.sources.some((s) => s.eventId === openId)) ?? null : null;
  const conflicts = events.filter((e) => e.conflict).length;
  const nav = (next: { view?: CalendarViewKind; date?: string }) => router.push(`/calendar?view=${next.view ?? view}&date=${next.date ?? date}`, { scroll: false });
  const today = dayOfInstant(new Date(), tz);

  const groups = [...new Map(props.calendars.map((c) => [c.connectionId, c])).values()].map((first) => ({ connection: first, calendars: props.calendars.filter((c) => c.connectionId === first.connectionId) }));

  return (
    <div className="flex flex-wrap items-start gap-5">
      <aside aria-label="Calendars" className="flex min-w-0 flex-[1_1_240px] flex-col gap-4 lg:max-w-[280px]">
        {writable.length > 0 && (
          <button type="button" className="pill solid" onClick={() => setCreating({ start: `${date}T${String(Math.max(8, zonedParts(new Date(), tz).hour + 1)).padStart(2, "0")}:00`, allDay: false })}>
            <PlusIcon aria-hidden="true" />New event
          </button>
        )}
        <div className="card flex flex-col gap-3 p-4">
          <span className="lbl">Calendars</span>
          {groups.length === 0 && (
            <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>
              No calendars yet. <Link className="lnk" href="/connections?add=google-calendar">Connect Google</Link>, Outlook, Cal.com or any CalDAV or ICS calendar.
            </p>
          )}
          {groups.map((g) => (
            <div key={g.connection.connectionId} className="flex flex-col gap-1.5">
              <span className="flex min-w-0 items-center gap-2 text-[12.5px]" style={{ color: "var(--faint)" }}>
                <ProviderLogo name={g.connection.provider} size={18} />
                <span className="truncate">{g.connection.connectionName}</span>
                {g.connection.connectionError && <TriangleAlertIcon className="i shrink-0" style={{ width: 14, height: 14, color: "var(--red)" }} aria-label="Sync failing" />}
              </span>
              {g.calendars.map((c) => (
                <span key={c.id} className="group flex min-w-0 items-center gap-2.5">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-[13.5px]">
                    <input type="checkbox" checked={c.included && !hidden.has(c.id)} disabled={!c.included} onChange={() => toggleCalendar(c.id)} className="sr-only" />
                    <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded-[5px]" style={{ background: c.included && !hidden.has(c.id) ? c.color : "transparent", border: `2px solid ${c.color}` }} />
                    <span className={cn("truncate", (!c.included || hidden.has(c.id)) && "opacity-60")}>{c.name}</span>
                    {c.category && <Chip size="xs">{CATEGORY_LABEL[c.category]}</Chip>}
                  </label>
                  {c.canEdit && (
                    <button type="button" className="cbtn opacity-60 group-hover:opacity-100" style={{ width: 28, height: 28 }} aria-label={`Settings for ${c.name}`} onClick={() => setSettingsFor(c)}>
                      <Settings2Icon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="card flex flex-col gap-3 p-4">
          <span className="lbl">Filters</span>
          <div className="flex flex-wrap gap-1.5">
            {providerList.map((p) => (
              <button key={p} type="button" className="pill sm" aria-pressed={providers.has(p)} onClick={() => setProviders((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; })}>
                <ProviderLogo name={p} size={16} /> {PROVIDER_LABEL[p] ?? p}
              </button>
            ))}
          </div>
          <label className="field">
            <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Organization</span>
            <select className="inp" style={{ height: 40 }} value={business} onChange={(e) => setBusiness(e.target.value)}>
              <option value="">All</option>
              {props.orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>Category</span>
            <select className="inp" style={{ height: 40 }} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All</option>
              <option value="personal">Personal</option>
              <option value="professional">Professional</option>
              <option value="business">Business</option>
              <option value="unclassified">Not classified</option>
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-[13px]">
            <input type="checkbox" checked={conflictsOnly} onChange={(e) => setConflictsOnly(e.target.checked)} className="size-4 accent-[var(--orange)]" />
            Conflicts only
          </label>
        </div>
        <Link href="/calendar/insights" className="pill"><BarChart3Icon aria-hidden="true" />Meeting insights</Link>
      </aside>

      <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="pill sm" onClick={() => nav({ date: today })}>Today</button>
          <button type="button" className="cbtn" style={{ width: 36, height: 36 }} aria-label="Previous" onClick={() => nav({ date: step(view, date, -1) })}><ChevronLeftIcon className="i" aria-hidden="true" /></button>
          <button type="button" className="cbtn" style={{ width: 36, height: 36 }} aria-label="Next" onClick={() => nav({ date: step(view, date, 1) })}><ChevronRightIcon className="i" aria-hidden="true" /></button>
          <h2 className="disp m-0 min-w-0 truncate" style={{ fontSize: 20, fontWeight: 500 }}>{rangeTitle(view, date)}</h2>
          {conflicts > 0 && <Chip tone="warn"><TriangleAlertIcon aria-hidden="true" />{conflicts} in conflict</Chip>}
          <nav aria-label="View" className="ml-auto flex flex-wrap gap-1.5">
            {(["day", "week", "month", "agenda", "timeline"] as const).map((v) => (
              <button key={v} type="button" className="pill sm" aria-pressed={v === view} onClick={() => nav({ view: v })}>{v[0]!.toUpperCase() + v.slice(1)}</button>
            ))}
          </nav>
        </div>
        {props.truncated && <p className="m-0 text-[13px]" style={{ color: "var(--amber-tx)" }}>Showing the first events only: this range has a lot. Narrow it with a shorter view.</p>}
        <span className="text-[12px]" style={{ color: "var(--faint)" }}>Times in {tz.replace(/_/g, " ")}</span>

        {(view === "week" || view === "day") && <TimeGrid days={view === "week" ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i)) : [date]} events={events} tz={tz} today={today} onOpen={openEvent} onCreate={writable.length ? (start) => setCreating({ start, allDay: false }) : undefined} />}
        {view === "month" && <MonthGrid date={date} events={events} tz={tz} today={today} onOpen={openEvent} onDay={(d) => nav({ view: "day", date: d })} />}
        {view === "agenda" && <Agenda days={Array.from({ length: 14 }, (_, i) => addDays(date, i))} events={events} tz={tz} today={today} onOpen={openEvent} />}
        {view === "timeline" && <Timeline day={date} calendars={shownCalendars} events={events} tz={tz} onOpen={openEvent} />}
      </div>

      {open && <EventDialog event={open} tz={tz} orgs={props.orgs} products={props.products} calendars={props.calendars} onClose={() => setOpenId(null)} />}
      {creating && <EventFormDialog calendars={writable} tz={tz} initial={{ start: creating.start, allDay: creating.allDay }} onClose={() => setCreating(null)} />}
      {settingsFor && <CalendarSettingsDialog calendar={settingsFor} orgs={props.orgs} products={props.products} onClose={() => setSettingsFor(null)} />}
    </div>
  );
}

/* Week and day ---------------------------------------------------------------------------- */

function EventBlock({ e, tz, style, onOpen, compact }: { e: UnifiedEvent; tz: string; style?: React.CSSProperties; onOpen: (id: string) => void; compact?: boolean }) {
  const declined = e.selfResponse === "declined";
  return (
    <button
      type="button"
      onClick={() => onOpen(e.id)}
      className="absolute flex min-w-0 flex-col overflow-hidden rounded-[9px] px-2 py-1 text-left text-[12px] leading-tight hover:brightness-110"
      style={{
        ...style,
        background: `color-mix(in srgb, ${e.color} ${declined ? 10 : 22}%, var(--card))`,
        borderLeft: `3px solid ${e.color}`,
        color: "var(--text)",
        outline: e.conflict ? "1.5px solid var(--amber)" : undefined,
        textDecoration: declined || e.status === "cancelled" ? "line-through" : undefined,
        opacity: e.status === "tentative" ? 0.8 : 1,
      }}
      title={`${e.title} · ${time(e.startsAt, tz)}–${time(e.endsAt, tz)} · ${e.calendarName}`}
    >
      <span className="truncate font-semibold">{e.title}</span>
      {!compact && <span className="truncate" style={{ color: "var(--muted)" }}>{time(e.startsAt, tz)}–{time(e.endsAt, tz)}{e.sources.length > 1 ? ` · ${e.sources.length}×` : ""}</span>}
    </button>
  );
}

function TimeGrid({ days, events, tz, today, onOpen, onCreate }: { days: string[]; events: UnifiedEvent[]; tz: string; today: string; onOpen: (id: string) => void; onCreate?: (start: string) => void }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const scrollRef = (el: HTMLDivElement | null) => {
    if (el && !el.dataset.scrolled) {
      el.scrollTop = HOUR * 7;
      el.dataset.scrolled = "1";
    }
  };
  const allDay = days.map((d) => events.filter((e) => e.allDay && onDay(e, d, tz)));
  const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;
  return (
    <div className="card overflow-hidden">
      <div className="grid border-b" style={{ gridTemplateColumns: cols, borderColor: "var(--line)" }}>
        <span />
        {days.map((d) => (
          <span key={d} className="flex flex-col items-center gap-0.5 py-2.5 text-[12px]" style={{ color: d === today ? "var(--orange-tx)" : "var(--muted)" }}>
            {dayLabel(d, { weekday: "short" })}
            <span className="disp grid size-8 place-items-center rounded-full" style={{ fontSize: 17, fontWeight: 500, background: d === today ? "var(--orange)" : "transparent", color: d === today ? "var(--orange-ink)" : "var(--text)" }}>{Number(d.slice(8))}</span>
          </span>
        ))}
      </div>
      {allDay.some((a) => a.length) && (
        <div className="grid border-b" style={{ gridTemplateColumns: cols, borderColor: "var(--line)" }}>
          <span className="px-1 py-1.5 text-right text-[10.5px]" style={{ color: "var(--faint)" }}>all day</span>
          {allDay.map((list, i) => (
            <span key={days[i]} className="flex min-w-0 flex-col gap-1 p-1">
              {list.slice(0, 3).map((e) => (
                <button key={e.key} type="button" onClick={() => onOpen(e.id)} className="truncate rounded-[7px] px-2 py-0.5 text-left text-[11.5px] font-medium" style={{ background: `color-mix(in srgb, ${e.color} 25%, var(--card))`, borderLeft: `3px solid ${e.color}` }} title={e.title}>
                  {e.title}
                </button>
              ))}
              {list.length > 3 && <span className="px-2 text-[11px]" style={{ color: "var(--faint)" }}>+{list.length - 3} more</span>}
            </span>
          ))}
        </div>
      )}
      <div ref={scrollRef} className="relative overflow-y-auto" style={{ height: 640 }}>
        <div className="grid" style={{ gridTemplateColumns: cols, height: HOUR * 24 }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="absolute right-2 text-[10.5px]" style={{ top: h * HOUR - 6, color: "var(--faint)" }}>{h ? `${String(h).padStart(2, "0")}:00` : ""}</span>
            ))}
          </div>
          {days.map((d) => {
            const placed = layoutDay(events, d, tz);
            const nowTop = now !== null && d === today ? ((now - dayStartMs(d, tz)) / 3_600_000) * HOUR : null;
            return (
              <div
                key={d}
                className="relative border-l"
                style={{ borderColor: "var(--line)", backgroundImage: `repeating-linear-gradient(to bottom, var(--line) 0, var(--line) 1px, transparent 1px, transparent ${HOUR}px)` }}
                onDoubleClick={(ev) => {
                  if (!onCreate || ev.target !== ev.currentTarget) return;
                  const box = ev.currentTarget.getBoundingClientRect();
                  const h = Math.max(0, Math.min(23, Math.floor((ev.clientY - box.top) / HOUR)));
                  onCreate(`${d}T${String(h).padStart(2, "0")}:00`);
                }}
                title={onCreate ? "Double-click to add an event" : undefined}
              >
                {placed.map((p) => (
                  <EventBlock key={p.e.key} e={p.e} tz={tz} onOpen={onOpen} compact={p.height < 34} style={{ top: p.top, height: p.height - 2, left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`, width: `calc(${100 / p.lanes}% - 4px)` }} />
                ))}
                {nowTop !== null && nowTop >= 0 && nowTop <= HOUR * 24 && (
                  <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-[2] flex items-center" style={{ top: nowTop }}>
                    <i className="size-2 -translate-x-1 rounded-full" style={{ background: "var(--red)" }} />
                    <i className="h-[2px] flex-1" style={{ background: "var(--red)" }} />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* Month -------------------------------------------------------------------------------------- */

function MonthGrid({ date, events, tz, today, onOpen, onDay: openDay }: { date: string; events: UnifiedEvent[]; tz: string; today: string; onOpen: (id: string) => void; onDay: (d: string) => void }) {
  const first = startOfMonth(date);
  const gridStart = startOfWeek(first);
  const month = first.slice(0, 7);
  const weeks = Math.ceil((diffDays(gridStart, first) + new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).getUTCDate()) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  return (
    <div className="card overflow-hidden">
      <div className="grid grid-cols-7 border-b text-center text-[12px]" style={{ borderColor: "var(--line)", color: "var(--faint)" }}>
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className="py-2">{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((d) => {
          const list = events.filter((e) => onDay(e, d, tz));
          return (
            <div key={d} className="flex min-h-[108px] min-w-0 flex-col gap-1 border-b border-l p-1.5" style={{ borderColor: "var(--line)", opacity: d.slice(0, 7) === month ? 1 : 0.45 }}>
              <button type="button" onClick={() => openDay(d)} className="self-start rounded-full px-1.5 text-[12.5px] font-medium" style={{ background: d === today ? "var(--orange)" : undefined, color: d === today ? "var(--orange-ink)" : "var(--text)" }}>
                {Number(d.slice(8))}
              </button>
              {list.slice(0, 3).map((e) => (
                <button key={e.key} type="button" onClick={() => onOpen(e.id)} className="flex min-w-0 items-center gap-1.5 truncate rounded-[6px] px-1 text-left text-[11.5px] hover:bg-[var(--card2)]" title={e.title}>
                  <i className="size-2 shrink-0 rounded-full" style={{ background: e.color, outline: e.conflict ? "1.5px solid var(--amber)" : undefined }} />
                  {!e.allDay && <span style={{ color: "var(--faint)" }}>{time(e.startsAt, tz)}</span>}
                  <span className="truncate">{e.title}</span>
                </button>
              ))}
              {list.length > 3 && (
                <button type="button" onClick={() => openDay(d)} className="px-1 text-left text-[11px]" style={{ color: "var(--faint)" }}>+{list.length - 3} more</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* Agenda -------------------------------------------------------------------------------------- */

function Agenda({ days, events, tz, today, onOpen }: { days: string[]; events: UnifiedEvent[]; tz: string; today: string; onOpen: (id: string) => void }) {
  const groups = days.map((d) => ({ d, list: events.filter((e) => onDay(e, d, tz)) })).filter((g) => g.list.length);
  if (!groups.length) return <p className="card m-0 p-8 text-center" style={{ color: "var(--muted)" }}>Nothing scheduled in these two weeks.</p>;
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g.d} className="card flex flex-col gap-2 p-4" aria-label={g.d}>
          <h3 className="disp m-0" style={{ fontSize: 17, fontWeight: 500, color: g.d === today ? "var(--orange-tx)" : undefined }}>{g.d === today ? "Today · " : ""}{dayLabel(g.d, { weekday: "long", day: "numeric", month: "long" })}</h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {g.list.map((e) => (
              <li key={e.key}>
                <button type="button" onClick={() => onOpen(e.id)} className="flex w-full min-w-0 items-center gap-3 rounded-[12px] px-3 py-2 text-left hover:bg-[var(--card2)]" style={{ borderLeft: `3px solid ${e.color}` }}>
                  <span className="w-[100px] shrink-0 tabular-nums text-[12.5px]" style={{ color: "var(--muted)" }}>{e.allDay ? "All day" : `${time(e.startsAt, tz)}–${time(e.endsAt, tz)}`}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{e.title}</span>
                  {e.attendeeCount > 1 && <span className="inline-flex items-center gap-1 text-[12px]" style={{ color: "var(--faint)" }}><UsersIcon className="i" style={{ width: 13, height: 13 }} aria-hidden="true" />{e.attendeeCount}</span>}
                  {e.conflict && <Chip tone="warn" size="xs">Conflict</Chip>}
                  {e.context.category && <Chip size="xs">{CATEGORY_LABEL[e.context.category]}</Chip>}
                  <span className="flex -space-x-1">
                    {[...new Set(e.sources.map((s) => s.provider))].map((p) => (
                      <ProviderLogo key={p} name={p} size={20} />
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/* Timeline: one row per calendar ------------------------------------------------------------------ */

function Timeline({ day, calendars, events, tz, onOpen }: { day: string; calendars: CalendarInfo[]; events: UnifiedEvent[]; tz: string; onOpen: (id: string) => void }) {
  const start = dayStartMs(day, tz);
  const end = dayStartMs(addDays(day, 1), tz);
  const span = end - start;
  const rows = calendars.map((c) => ({ c, list: events.filter((e) => !e.allDay && e.sources.some((s) => s.calendarId === c.id) && onDay(e, day, tz)) })).filter((r) => r.list.length);
  return (
    <div className="card overflow-x-auto p-4">
      <div className="min-w-[760px]">
        <div className="grid text-[10.5px]" style={{ gridTemplateColumns: "180px repeat(24, minmax(0,1fr))", color: "var(--faint)" }}>
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h}>{h % 3 === 0 ? `${String(h).padStart(2, "0")}:00` : ""}</span>
          ))}
        </div>
        {rows.length === 0 && <p className="m-0 py-6 text-center text-[13px]" style={{ color: "var(--muted)" }}>Nothing scheduled this day.</p>}
        {rows.map(({ c, list }) => (
          <div key={c.id} className="grid items-center border-t py-2" style={{ gridTemplateColumns: "180px minmax(0,1fr)", borderColor: "var(--line)" }}>
            <span className="flex min-w-0 items-center gap-2 pr-3 text-[13px]">
              <i className="size-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
              <span className="truncate">{c.name}</span>
            </span>
            <span className="relative h-9 rounded-[8px]" style={{ background: "var(--card2)" }}>
              {list.map((e) => {
                const s = Math.max(start, Date.parse(e.startsAt));
                const f = Math.min(end, Date.parse(e.endsAt));
                return <EventBlock key={e.key} e={e} tz={tz} onOpen={onOpen} compact style={{ left: `${((s - start) / span) * 100}%`, width: `max(${((f - s) / span) * 100}%, 6px)`, top: 2, bottom: 2 }} />;
              })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* Event details ---------------------------------------------------------------------------------- */

function useRun() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return {
    pending,
    run: (fn: () => Promise<{ ok: boolean; error?: string }>, done?: () => void) =>
      start(async () => {
        const res = await fn();
        if (!res.ok) return void toast.error(res.error ?? "That didn't work");
        done?.();
        router.refresh();
      }),
  };
}

function EventDialog({ event: e, tz, orgs, products, calendars, onClose }: { event: UnifiedEvent; tz: string; orgs: Org[]; products: Product[]; calendars: CalendarInfo[]; onClose: () => void }) {
  const { pending, run } = useRun();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [org, setOrg] = useState(e.context.organizationId ?? "");
  const cal = calendars.find((c) => c.id === e.calendarId);
  const canTag = !!cal?.canEdit;
  const canCancel = !!cal?.canEdit && (e.source === "booking" || cal.canCreate) && e.status !== "cancelled";
  const safe = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);
  if (editing) return <EventFormDialog calendars={calendars.filter((c) => c.id === e.calendarId)} tz={tz} initial={{ start: e.startsAt, end: e.endsAt, allDay: e.allDay, startDate: e.startDate ?? undefined, endDate: e.endDate ?? undefined, title: e.title, location: e.location ?? "", description: e.description ?? "", eventId: e.id }} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <Frame title={e.title} description={e.allDay ? `${e.startDate}${e.endDate && e.endDate !== addDays(e.startDate ?? "", 1) ? ` → ${addDays(e.endDate, -1)}` : ""} · all day` : `${new Date(e.startsAt).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz })} · ${time(e.startsAt, tz)}–${time(e.endsAt, tz)}`}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-1.5">
            <Chip><i className="size-2 rounded-full" style={{ background: e.color }} />{e.calendarName}</Chip>
            {e.source === "booking" && <Chip tone="conn">Cal.com booking</Chip>}
            {e.status !== "confirmed" && <Chip tone={e.status === "cancelled" ? "bad" : "warn"}>{e.status}</Chip>}
            {e.selfResponse && e.selfResponse !== "accepted" && <Chip>{e.selfResponse === "needsAction" ? "Not answered" : e.selfResponse}</Chip>}
            {e.conflict && <Chip tone="warn"><TriangleAlertIcon aria-hidden="true" />Overlaps another meeting</Chip>}
          </div>
          {e.meetingUrl && safe(e.meetingUrl) && (
            <a className="pill solid self-start" href={safe(e.meetingUrl)!} target="_blank" rel="noreferrer noopener"><VideoIcon aria-hidden="true" />Join the call</a>
          )}
          <dl className="dl" style={{ gridTemplateColumns: "minmax(90px, 110px) minmax(0, 1fr)" }}>
            {e.location && (
              <>
                <dt>Where</dt>
                <dd className="flex items-center gap-1.5"><MapPinIcon className="i shrink-0" style={{ width: 14, height: 14 }} aria-hidden="true" />{e.location}</dd>
              </>
            )}
            {(e.organizerName || e.organizerEmail) && (
              <>
                <dt>Organizer</dt>
                <dd>{e.organizerName ?? e.organizerEmail}</dd>
              </>
            )}
            {e.attendees.length > 0 && (
              <>
                <dt>People</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {e.attendees.slice(0, 12).map((a, i) => (
                    <Chip key={`${a.email}-${i}`} size="xs" tone={a.response === "accepted" ? "ok" : a.response === "declined" ? "bad" : "default"}>{a.name ?? a.email ?? "Guest"}</Chip>
                  ))}
                  {e.attendeeCount > 12 && <Chip size="xs">+{e.attendeeCount - 12}</Chip>}
                </dd>
              </>
            )}
            <dt>In</dt>
            <dd className="flex flex-col gap-1">
              {e.sources.map((s) => (
                <span key={s.eventId} className="flex items-center gap-2">
                  <ProviderLogo name={s.provider} size={18} />
                  <span className="min-w-0 flex-1 truncate">{s.calendarName} <span style={{ color: "var(--faint)" }}>· {s.connectionName}</span></span>
                  {safe(s.htmlUrl) && (
                    <a className="lnk inline-flex items-center gap-1 text-[12.5px]" href={safe(s.htmlUrl)!} target="_blank" rel="noreferrer noopener">Open <ExternalLinkIcon style={{ width: 12, height: 12 }} aria-hidden="true" /></a>
                  )}
                </span>
              ))}
            </dd>
          </dl>
          {e.description && <p className="m-0 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-[14px] p-3 text-[13px]" style={{ background: "var(--card2)", color: "var(--muted)" }}>{e.description}</p>}

          {canTag && (
            <form
              className="flex flex-col gap-3 rounded-[16px] p-3.5"
              style={{ border: "1px solid var(--line2)" }}
              action={(fd) =>
                run(
                  () => tagEventAction(e.id, { contextOrganizationId: String(fd.get("org") ?? "") || null, contextProductId: String(fd.get("product") ?? "") || null, category: (String(fd.get("category") ?? "") || null) as never }),
                  () => toast.success("Tagged"),
                )
              }
            >
              <span className="lbl">About</span>
              <div className="grid gap-3 sm:grid-cols-3">
                <select name="org" className="inp" style={{ height: 40 }} value={org} onChange={(ev) => setOrg(ev.target.value)} aria-label="Organization">
                  <option value="">No organization</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
                <select name="product" className="inp" style={{ height: 40 }} defaultValue={e.context.productId ?? ""} aria-label="Product" disabled={!org}>
                  <option value="">No product</option>
                  {products.filter((p) => p.organizationId === org).map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <select name="category" className="inp" style={{ height: 40 }} defaultValue={e.context.category ?? ""} aria-label="Category">
                  <option value="">No category</option>
                  <option value="personal">Personal</option>
                  <option value="professional">Professional</option>
                  <option value="business">Business</option>
                </select>
              </div>
              <button type="submit" className="pill sm self-end" disabled={pending}>Save tags</button>
            </form>
          )}

          {cancelling ? (
            <form className="flex flex-col gap-2" action={(fd) => run(() => cancelEventAction(e.id, String(fd.get("reason") ?? "")), () => { toast.success(e.source === "booking" ? "Booking cancelled" : "Event cancelled"); onClose(); })}>
              <Field id="ev-reason" label="Reason (optional, attendees may see it)"><input id="ev-reason" name="reason" className="inp" maxLength={300} /></Field>
              <div className="flex justify-end gap-2">
                <button type="button" className="pill" onClick={() => setCancelling(false)}>Keep it</button>
                <button type="submit" className="pill solid" disabled={pending}>{pending ? "Cancelling…" : e.source === "booking" ? "Cancel booking" : "Cancel event"}</button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              {canCancel && <button type="button" className="pill bad" onClick={() => setCancelling(true)}><XIcon aria-hidden="true" />{e.source === "booking" ? "Cancel booking" : "Cancel event"}</button>}
              {e.canEdit && <button type="button" className="pill" onClick={() => setEditing(true)}>Edit</button>}
              <DialogClose className="pill solid" type="button">Done</DialogClose>
            </div>
          )}
        </div>
      </Frame>
    </Dialog>
  );
}

/* Creating and editing ------------------------------------------------------------------------------ */

type FormInitial = { start: string; end?: string; allDay: boolean; startDate?: string; endDate?: string; title?: string; location?: string; description?: string; eventId?: string };

function EventFormDialog({ calendars, tz, initial, onClose }: { calendars: CalendarInfo[]; tz: string; initial: FormInitial; onClose: () => void }) {
  const { pending, run } = useRun();
  const [allDay, setAllDay] = useState(initial.allDay);
  const [requestId] = useState(randomHex);
  // Local wall-clock values for the inputs.
  const local = (iso: string) => {
    if (!iso.includes("Z") && !/[+-]\d\d:\d\d$/.test(iso)) return { d: iso.slice(0, 10), t: iso.slice(11, 16) || "09:00" };
    const p = zonedParts(new Date(iso), tz);
    return { d: `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`, t: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}` };
  };
  const s = local(initial.start);
  const e = initial.end ? local(initial.end) : { d: s.d, t: `${String(Math.min(23, Number(s.t.slice(0, 2)) + 1)).padStart(2, "0")}:${s.t.slice(3)}` };
  const toUtc = (d: string, t: string) => {
    const [y, m, day] = d.split("-").map(Number) as [number, number, number];
    const [h, mi] = t.split(":").map(Number) as [number, number];
    return zonedTimeToUtc({ year: y, month: m, day, hour: h, minute: mi }, tz).toISOString();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <Frame title={initial.eventId ? "Edit event" : "New event"} description={initial.eventId ? "Changes go to the calendar's own app first, and attendees are told." : `Times in ${tz.replace(/_/g, " ")}. The event is created in the calendar you choose.`}>
        <form
          className="flex flex-col gap-4"
          action={(fd) => {
            const sd = String(fd.get("sd"));
            const ed = String(fd.get("ed") || sd);
            const input = {
              title: String(fd.get("title") ?? ""),
              description: String(fd.get("description") ?? "") || undefined,
              location: String(fd.get("location") ?? "") || undefined,
              allDay,
              start: allDay ? sd : toUtc(sd, String(fd.get("st"))),
              end: allDay ? addDays(ed, 1) : toUtc(ed, String(fd.get("et"))),
              timeZone: tz,
              requestId,
            };
            run(() => (initial.eventId ? updateEventAction(initial.eventId, input) : createEventAction(String(fd.get("calendar")), input)), () => {
              toast.success(initial.eventId ? "Event updated" : "Event created");
              onClose();
            });
          }}
        >
          {!initial.eventId && (
            <Field id="ef-cal" label="Calendar">
              <select id="ef-cal" name="calendar" className="inp" required>
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} · {c.connectionName}</option>
                ))}
              </select>
            </Field>
          )}
          <Field id="ef-title" label="Title"><input id="ef-title" name="title" className="inp" required maxLength={300} defaultValue={initial.title} autoFocus /></Field>
          <label className="flex cursor-pointer items-center gap-2 text-[13.5px]">
            <input type="checkbox" checked={allDay} onChange={(ev) => setAllDay(ev.target.checked)} className="size-4 accent-[var(--orange)]" /> All day
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="ef-sd" label="Starts"><input id="ef-sd" name="sd" type="date" className="inp" required defaultValue={initial.startDate ?? s.d} /></Field>
            {!allDay && <Field id="ef-st" label="At"><input id="ef-st" name="st" type="time" className="inp" required defaultValue={s.t} /></Field>}
            <Field id="ef-ed" label="Ends"><input id="ef-ed" name="ed" type="date" className="inp" required defaultValue={initial.endDate ? addDays(initial.endDate, -1) : e.d} /></Field>
            {!allDay && <Field id="ef-et" label="At"><input id="ef-et" name="et" type="time" className="inp" required defaultValue={e.t} /></Field>}
          </div>
          <Field id="ef-loc" label="Where (optional)"><input id="ef-loc" name="location" className="inp" maxLength={300} defaultValue={initial.location} /></Field>
          <Field id="ef-desc" label="Notes (optional)"><textarea id="ef-desc" name="description" rows={3} className="inp" style={{ height: "auto", padding: "10px 14px" }} maxLength={4000} defaultValue={initial.description} /></Field>
          <Actions pending={pending} label={initial.eventId ? "Save" : "Create event"} busy={initial.eventId ? "Saving…" : "Creating…"} />
        </form>
      </Frame>
    </Dialog>
  );
}

function CalendarSettingsDialog({ calendar, orgs, products, onClose }: { calendar: CalendarInfo; orgs: Org[]; products: Product[]; onClose: () => void }) {
  const { pending, run } = useRun();
  const [org, setOrg] = useState(calendar.contextOrganizationId ?? "");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <Frame title={calendar.name} description="These settings apply for everyone who sees this calendar. Hiding it only for yourself is the checkbox in the list.">
        <form
          className="flex flex-col gap-4"
          action={(fd) =>
            run(
              () =>
                calendarSettingsAction(calendar.id, {
                  included: fd.get("included") === "on",
                  colorOverride: String(fd.get("color") ?? "") || null,
                  category: (String(fd.get("category") ?? "") || null) as never,
                  contextOrganizationId: org || null,
                  contextProductId: String(fd.get("product") ?? "") || null,
                }),
              () => {
                toast.success("Saved");
                onClose();
              },
            )
          }
        >
          <label className="flex cursor-pointer items-center gap-2 text-[13.5px]">
            <input type="checkbox" name="included" defaultChecked={calendar.included} className="size-4 accent-[var(--orange)]" /> Show in the unified calendar and analytics
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cs-color" label="Color"><input id="cs-color" name="color" type="color" className="inp" style={{ padding: 4 }} defaultValue={/^#[0-9a-f]{6}$/i.test(calendar.color) ? calendar.color : "#ff9a3d"} /></Field>
            <Field id="cs-cat" label="Category">
              <select id="cs-cat" name="category" className="inp" defaultValue={calendar.category ?? ""}>
                <option value="">Not set</option>
                <option value="personal">Personal</option>
                <option value="professional">Professional</option>
                <option value="business">Business</option>
              </select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cs-org" label="Its meetings are about">
              <select id="cs-org" className="inp" value={org} onChange={(ev) => setOrg(ev.target.value)}>
                <option value="">No organization</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </Field>
            <Field id="cs-prod" label="Product">
              <select id="cs-prod" name="product" className="inp" defaultValue={calendar.contextProductId ?? ""} disabled={!org}>
                <option value="">No product</option>
                {products.filter((p) => p.organizationId === org).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <p className="m-0 text-[12.5px]" style={{ color: "var(--faint)" }}>A Cal.com event type is a calendar here: give it a business and product once, and every booking of it counts there.</p>
          <Actions pending={pending} label="Save" busy="Saving…" />
        </form>
      </Frame>
    </Dialog>
  );
}

