"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRightIcon, TriangleAlertIcon } from "lucide-react";
import type { DomainExpiry, Hosting, Issues, ResourceRow, Uptime, Widget, WidgetData } from "@command/core";
import { DomainExpiryWidget, HostingWidget, IssuesWidget, UptimeWidget } from "@/components/health/health-widgets";
import { EntityLogo } from "@/components/logo";
import { ResourceIcon, TYPE_LABEL, hostOf, safeHref } from "@/components/resource-bits";

function Unavailable({ label = "This resource is unavailable or you can't access it." }: { label?: string }) {
  return (
    <div className="flex h-full items-center gap-2 text-xs text-muted-foreground">
      <TriangleAlertIcon className="size-4 text-warning" /> {label}
    </div>
  );
}

function ResourceLine({ r }: { r: ResourceRow }) {
  const href = safeHref(r.url);
  return (
    <li className="flex items-center gap-2 py-1 text-sm">
      <ResourceIcon type={r.type} className="text-muted-foreground" />
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="no-drag min-w-0 flex-1 truncate hover:underline">{r.displayName}</a>
      ) : (
        <Link href={`/r/${r.id}`} className="no-drag min-w-0 flex-1 truncate hover:underline">{r.displayName}</Link>
      )}
      {r.status === "missing" && <span className="text-[10px] text-warning">missing</span>}
    </li>
  );
}

function Clock({ timeZone }: { timeZone?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  if (!now) return null;
  return (
    <div className="flex h-full flex-col justify-center">
      <div className="whitespace-nowrap text-xl font-semibold tabular-nums tracking-tight @[10rem]:text-3xl">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone })}</div>
      <div className="truncate text-xs text-muted-foreground">{now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", timeZone })}{timeZone ? ` · ${timeZone}` : ""}</div>
    </div>
  );
}

export function WidgetBody({ widget, data }: { widget: Widget; data: WidgetData }) {
  const cfg = widget.config as Record<string, unknown>;
  switch (widget.type) {
    case "app-link": {
      const r = widget.resourceId ? data.resources[widget.resourceId] : undefined;
      if (!r) return <Unavailable />;
      const href = safeHref(r.url);
      const body = (
        <>
          <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand"><ResourceIcon type={r.type} className="size-5" /></span>
          <span className="min-w-0">
            <span className="block truncate font-medium">{(cfg.label as string) || r.displayName}</span>
            <span className="block truncate text-xs text-muted-foreground">{href ? hostOf(href) : TYPE_LABEL[r.type]}</span>
          </span>
          {href && <ArrowUpRightIcon className="ml-auto size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />}
        </>
      );
      return href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="no-drag group flex h-full items-center gap-3">{body}</a>
      ) : (
        <Link href={`/r/${r.id}`} className="no-drag group flex h-full items-center gap-3">{body}</Link>
      );
    }
    case "link-group": {
      const ids = (cfg.resourceIds as string[]) ?? [];
      const items = ids.map((id) => data.resources[id]).filter((r): r is ResourceRow => !!r);
      return items.length ? <ul className="overflow-auto">{items.map((r) => <ResourceLine key={r.id} r={r} />)}</ul> : <Unavailable label="None of these links are available." />;
    }
    case "resource-list": {
      const items = data.lists[widget.id] ?? [];
      return items.length ? <ul className="overflow-auto">{items.map((r) => <ResourceLine key={r.id} r={r} />)}</ul> : <p className="text-xs text-muted-foreground">No matching resources yet.</p>;
    }
    case "product-summary": {
      const p = data.products[cfg.productId as string];
      if (!p) return <Unavailable label="This product is unavailable." />;
      return (
        <div className="flex h-full flex-col">
          <Link href={`/p/${p.id}`} className="no-drag flex items-center gap-2 font-medium hover:underline">
            <EntityLogo name={p.name} logo={p.logo} size={28} />
            {p.name}
          </Link>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(p.counts).map(([type, n]) => (
              <span key={type} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs">
                <ResourceIcon type={type} className="size-3" /> {n} {TYPE_LABEL[type]?.toLowerCase()}{n === 1 ? "" : "s"}
              </span>
            ))}
            {Object.keys(p.counts).length === 0 && <span className="text-xs text-muted-foreground">No resources yet</span>}
          </div>
        </div>
      );
    }
    case "markdown":
      // Rendered as text: no HTML, no links that run code.
      return <p className="h-full overflow-auto whitespace-pre-wrap text-sm leading-relaxed">{String(cfg.text ?? "")}</p>;
    case "clock":
      return <Clock timeZone={cfg.timeZone as string | undefined} />;
    case "uptime": {
      const h = data.health[widget.id] as Uptime | undefined;
      return h ? <UptimeWidget data={h} title={widget.title} /> : <Unavailable label="No uptime data." />;
    }
    case "issues": {
      const h = data.health[widget.id] as Issues | undefined;
      return h ? <IssuesWidget data={h} title={widget.title} /> : <Unavailable label="No issue data." />;
    }
    case "domain-expiry": {
      const h = data.health[widget.id] as DomainExpiry | undefined;
      return h ? <DomainExpiryWidget data={h} title={widget.title} /> : <Unavailable label="No domain data." />;
    }
    case "hosting": {
      const h = data.health[widget.id] as Hosting | undefined;
      return h ? <HostingWidget data={h} title={widget.title} /> : <Unavailable label="No hosting data." />;
    }
    default:
      return <Unavailable label={`Unknown widget type "${widget.type}"`} />;
  }
}

const HEALTH = new Set(["uptime", "issues", "domain-expiry", "hosting"]);

export function widgetTitle(widget: Widget, data: WidgetData): string | undefined {
  // Health widgets draw their own header, with the custom title if there is one.
  if (HEALTH.has(widget.type)) return undefined;
  if (widget.title) return widget.title;
  if (widget.type === "resource-list") {
    const cfg = widget.config as { productId?: string; resourceType?: string };
    const product = cfg.productId ? data.products[cfg.productId]?.name : undefined;
    const type = cfg.resourceType ? `${TYPE_LABEL[cfg.resourceType]}s` : "Resources";
    return product ? `${product} · ${type}` : type;
  }
  if (widget.type === "link-group") return "Links";
  return undefined;
}

type SummaryChip = { label: string; className: string };
const CHIP = {
  ok: "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300",
  bad: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
  warn: "bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
  plain: "bg-muted text-muted-foreground",
};

/** One line that stands in for a collapsed section: health numbers when it has health widgets, else a count. */
export function sectionSummary(widgets: Widget[], data: WidgetData): SummaryChip[] {
  const chips: SummaryChip[] = [];
  for (const w of widgets) {
    const h = data.health[w.id];
    if (!h) continue;
    if (w.type === "uptime") {
      const u = h as Uptime;
      if (u.overallPct !== null) chips.push({ label: `${u.overallPct.toFixed(2)}% up`, className: CHIP.ok });
      if (u.downNow) chips.push({ label: `${u.downNow} down now`, className: CHIP.bad });
    } else if (w.type === "issues") {
      const i = h as Issues;
      chips.push(i.openCount ? { label: `${i.openCount} issue${i.openCount === 1 ? "" : "s"} open`, className: CHIP.bad } : { label: "No open issues", className: CHIP.ok });
    } else if (w.type === "domain-expiry") {
      const d = h as DomainExpiry;
      const next = d.items.find((x) => x.daysLeft >= 0);
      if (d.expired) chips.push({ label: `${d.expired} domain${d.expired === 1 ? "" : "s"} expired`, className: CHIP.bad });
      if (next) chips.push({ label: `Next renewal in ${next.daysLeft} day${next.daysLeft === 1 ? "" : "s"}`, className: next.daysLeft <= d.warnDays ? CHIP.warn : CHIP.plain });
    } else if (w.type === "hosting") {
      const g = h as Hosting;
      if (g.total) chips.push({ label: `${g.total} instances · ${g.providers.map((p) => p.provider).slice(0, 3).join(", ")}`, className: CHIP.plain });
    }
  }
  if (!chips.length) chips.push({ label: `${widgets.length} widget${widgets.length === 1 ? "" : "s"} hidden`, className: CHIP.plain });
  return chips;
}
