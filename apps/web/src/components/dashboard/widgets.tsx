"use client";
/**
 * Dashboard widgets, drawn as the design's cards: health widgets as `.hc`
 * cards, product summaries and app shortcuts as notched cards with ↗, the
 * clock and notes as plain `.card`s. Each widget renders its own card and
 * fills its grid cell. Provider text is rendered as text.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { TriangleAlertIcon } from "lucide-react";
import type { DomainExpiry, Hosting, Issues, ProposedResource, ResolvedIncident, ResourceHealthContext, ResourceRow, Uptime, Widget, WidgetData } from "@command/core";
import { Chip, NotchArrow, type Tone } from "@/components/cmd/primitives";
import { DomainExpiryWidget, HostingWidget, IssuesWidget, UptimeWidget, type ProposedDomain } from "@/components/health/health-widgets";
import { ResourceLogo } from "@/components/catalog/resource-logo";
import { hostSubline } from "@/components/catalog/resource-facts";
import { EntityLogo } from "@/components/logo";
import { LogoButton } from "@/components/logo-editor";
import { TYPE_LABEL, TypeIcon, hostOf, safeHref, typePlural } from "@/components/dashboard/resource-type";
import { CONNECTED_TYPES, ConnectedWidget, WidgetError } from "@/components/dashboard/connected-widgets";
import { cn } from "@/lib/utils";

export type ProductResource = { id: string; name: string; type: string; status: "active" | "missing" };

/** Everything widgets need besides the stored layout's own data. */
export type DashboardExtras = {
  orgId: string;
  orgName: string;
  canEditProductLogos: boolean;
  iconSearch: boolean;
  productResources: Record<string, ProductResource[]>;
  /** What pending change sets would add to this organization. */
  proposed: ProposedResource[];
  healthContext: Record<string, ResourceHealthContext>;
  /** Recently resolved incidents, per issues widget id. */
  resolved: Record<string, ResolvedIncident[]>;
  /** Labels of metric keys, for metric widgets that have no data yet. */
  metricLabels: Record<string, string>;
};

export const HEALTH_TYPES = new Set(["uptime", "issues", "domain-expiry", "hosting"]);

function Unavailable({ label = "This resource is unavailable or you can't access it." }: { label?: string }) {
  return (
    <div className="card flex h-full items-center gap-2.5 p-5 text-[13px]" style={{ color: "var(--muted)" }}>
      <TriangleAlertIcon className="i" style={{ color: "var(--amber)" }} aria-hidden="true" /> {label}
    </div>
  );
}

const DAY = 86_400_000;
const daysUntil = (iso: string | null) => (iso ? Math.floor((new Date(iso).getTime() - Date.now()) / DAY) : null);

function proposedDomains(extras: DashboardExtras, productId?: string): ProposedDomain[] {
  return extras.proposed
    .filter((p) => p.type === "domain" && p.currentOrganizationId !== p.organizationId && (!productId || p.productId === productId))
    .map((p) => ({ key: `${p.changeSetId}-${p.resourceId ?? p.displayName}`, name: p.displayName, daysLeft: daysUntil(p.expiresAt), reviewPath: p.reviewPath }));
}

/* Clock ------------------------------------------------------------------- */

function zoneLabel(timeZone: string | undefined, now: Date) {
  if (!timeZone) return "Local time";
  const city = timeZone.split("/").pop()!.replace(/_/g, " ");
  const offset =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "UTC") ?? "";
  return `${city} · ${offset === "UTC" ? "UTC+0" : offset}`;
}

function ClockCard({ timeZone, title }: { timeZone?: string; title?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="card flex h-full min-h-[152px] flex-col justify-between gap-2 overflow-hidden" style={{ padding: "18px 20px" }} aria-label={title ?? `Clock${timeZone ? `, ${timeZone}` : ""}`}>
      <span className="lbl truncate">{now ? zoneLabel(timeZone, now) : " "}</span>
      <span className="disp truncate tabular-nums" style={{ fontSize: "clamp(32px, 4vw, 52px)", fontWeight: 500, lineHeight: 1 }}>
        {now ? now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }) : " "}
      </span>
      <span className="truncate text-[13px]" style={{ color: "var(--muted)" }}>
        {now ? now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone }) : " "}
      </span>
    </section>
  );
}

/* App shortcut ------------------------------------------------------------- */

function AppLinkCard({ r, label, editing }: { r: ResourceRow; label?: string; editing: boolean }) {
  const href = safeHref(r.url);
  const name = label || r.displayName;
  const body = (
    <>
      <NotchArrow />
      <EntityLogo name={name} size={44} shape="rounded" />
      <span className="mt-auto flex min-w-0 flex-col gap-0.5 pr-2">
        <span className="disp truncate" style={{ fontSize: 18, fontWeight: 500 }}>{name}</span>
        <span className="mono truncate" style={{ color: "var(--faint)" }}>{href ? hostOf(href) : TYPE_LABEL[r.type]}</span>
      </span>
    </>
  );
  const cls = "nc flex h-full min-h-[152px] flex-col gap-[22px] p-[18px]";
  if (editing) return <div className={cls}>{body}</div>;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{body}</a>
  ) : (
    <Link href={`/r/${r.id}`} className={cls}>{body}</Link>
  );
}

/* Product summary ---------------------------------------------------------- */

function ProductCard({ productId, data, extras, editing }: { productId: string; data: WidgetData; extras: DashboardExtras; editing: boolean }) {
  const p = data.products[productId];
  if (!p) return <Unavailable label="This product is unavailable." />;
  const resources = extras.productResources[productId] ?? [];
  const proposed = extras.proposed.filter((x) => x.productId === productId && x.currentProductId !== productId);
  const active = resources.filter((r) => r.status === "active").length;
  const dots = Math.max(5, Math.min(8, resources.length + proposed.length));
  const shown = resources.slice(0, 4);
  return (
    <article className="nc flex h-full flex-col gap-[18px] p-5" aria-labelledby={`p-${productId}`}>
      <NotchArrow href={`/p/${productId}`} label={`Open ${p.name}`} />
      <LogoButton target={{ kind: "product", id: productId }} name={p.name} logo={p.logo} canEdit={extras.canEditProductLogos && !editing} iconSearch={extras.iconSearch} size={52} scope={p.name} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 id={`p-${productId}`} className="disp m-0 truncate" style={{ fontSize: 25, fontWeight: 500 }}>
          <Link href={`/p/${productId}`} className="no-drag hover:underline">{p.name}</Link>
        </h3>
        <span style={{ color: "var(--muted)" }}>Product at {extras.orgName}</span>
      </div>
      <div className="mt-auto flex flex-wrap items-end justify-between gap-3.5">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="lbl">Resources</span>
          <span className="flex flex-wrap gap-1.5">
            {shown.map((r) => (
              <Link key={r.id} href={`/r/${r.id}`} className="chip no-drag max-w-[220px] hover:text-[var(--text)]">
                <span className="truncate">{r.name}</span>
              </Link>
            ))}
            {resources.length > shown.length && <span className="chip">+{resources.length - shown.length} more</span>}
            {proposed.map((x) => (
              <Link key={`${x.changeSetId}-${x.resourceId ?? x.displayName}`} href={x.reviewPath} className="chip hot no-drag" style={{ border: "1px dashed var(--orange-line)" }} title="Proposed. Nothing changes until you approve.">
                + {x.displayName}
              </Link>
            ))}
            {resources.length === 0 && proposed.length === 0 && <span className="chip">None yet</span>}
          </span>
        </div>
        <div className="ml-auto flex flex-col items-end gap-2">
          <span className="lbl">Status</span>
          <span className="flex gap-[5px]" role="img" aria-label={`${active} active${proposed.length ? `, ${proposed.length} proposed` : ""}${resources.length - active ? `, ${resources.length - active} missing` : ""}`}>
            {Array.from({ length: dots }, (_, i) => {
              const tone = i < active ? "ok" : i < resources.length ? "warn" : i < resources.length + proposed.length ? "hot" : "";
              return <span key={i} className={cn("dot", tone)} />;
            })}
          </span>
        </div>
      </div>
    </article>
  );
}

/* Lists --------------------------------------------------------------------- */

function ResourceLine({ r }: { r: ResourceRow }) {
  const href = safeHref(r.url);
  return (
    <li className="flex min-w-0 items-center gap-3 py-1.5">
      <ResourceLogo resource={r} size={32} />
      <span className="flex min-w-0 flex-1 flex-col">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="no-drag truncate font-medium hover:underline">{r.displayName}</a>
        ) : (
          <Link href={`/r/${r.id}`} className="no-drag truncate font-medium hover:underline">{r.displayName}</Link>
        )}
        <span className="mono truncate" style={{ color: "var(--faint)", fontSize: 12 }}>{href ? hostOf(href) : TYPE_LABEL[r.type]}</span>
      </span>
      {r.status === "missing" && <Chip tone="warn" size="xs">Missing</Chip>}
    </li>
  );
}

function ListCard({ title, items, empty }: { title: string; items: ResourceRow[]; empty: string }) {
  return (
    <section className="card flex h-full flex-col gap-2 overflow-hidden p-5" aria-label={title}>
      <h3 className="disp m-0 truncate" style={{ fontSize: 20, fontWeight: 500 }}>{title}</h3>
      {items.length ? (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-auto p-0">{items.map((r) => <ResourceLine key={r.id} r={r} />)}</ul>
      ) : (
        <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>{empty}</p>
      )}
    </section>
  );
}

/** Servers as cards: icon, name, then how each is reached, where it runs and its tags. */
function HostsCard({ title, items }: { title: string; items: ResourceRow[] }) {
  return (
    <section className="card flex h-full flex-col gap-3 overflow-hidden p-5" aria-label={title}>
      <h3 className="disp m-0 truncate" style={{ fontSize: 20, fontWeight: 500 }}>{title}</h3>
      {items.length ? (
        <ul className="m-0 grid min-h-0 flex-1 list-none content-start gap-3 overflow-auto p-0" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
          {items.map((r) => (
            <li key={r.id} className="min-w-0">
              <Link href={`/r/${r.id}`} className="no-drag flex min-w-0 items-center gap-3 rounded-[18px] p-3 hover:bg-[var(--card2)]" style={{ border: "1px solid var(--line)" }}>
                <ResourceLogo resource={r} size={44} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{r.displayName}</span>
                  <span className="truncate" style={{ color: "var(--faint)", fontSize: 12.5 }}>{hostSubline(r) || TYPE_LABEL[r.type]}</span>
                </span>
                {r.status === "missing" && <Chip tone="warn" size="xs">Missing</Chip>}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>No servers yet. Add a resource with the type Server from a product’s page.</p>
      )}
    </section>
  );
}

/* The switch ---------------------------------------------------------------- */

export function WidgetView({ widget, data, extras, editing = false }: { widget: Widget; data: WidgetData; extras: DashboardExtras; editing?: boolean }) {
  const cfg = widget.config as Record<string, unknown>;
  // A widget whose data failed to load says so; every other widget still renders.
  if (data.errors?.[widget.id]) return <WidgetError message={data.errors[widget.id]!} />;
  if (CONNECTED_TYPES.has(widget.type)) return <ConnectedWidget widget={widget} data={data} metricLabels={extras.metricLabels} />;
  switch (widget.type) {
    case "app-link": {
      const r = widget.resourceId ? data.resources[widget.resourceId] : undefined;
      return r ? <AppLinkCard r={r} label={(cfg.label as string) || widget.title} editing={editing} /> : <Unavailable />;
    }
    case "link-group": {
      const ids = (cfg.resourceIds as string[]) ?? [];
      const items = ids.map((id) => data.resources[id]).filter((r): r is ResourceRow => !!r);
      return <ListCard title={widget.title || "Links"} items={items} empty="None of these links are available." />;
    }
    case "resource-list":
      return <ListCard title={widgetTitle(widget, data) ?? "Resources"} items={data.lists[widget.id] ?? []} empty="No matching resources yet." />;
    case "hosts":
      return <HostsCard title={widgetTitle(widget, data) ?? "Hosts"} items={data.lists[widget.id] ?? []} />;
    case "product-summary":
      return <ProductCard productId={cfg.productId as string} data={data} extras={extras} editing={editing} />;
    case "markdown":
      // Rendered as text: no HTML, no links that run code.
      return (
        <article className="card flex h-full flex-col gap-2.5 overflow-auto" style={{ padding: "22px 24px" }}>
          {widget.title && <h3 className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>{widget.title}</h3>}
          <p className="m-0 whitespace-pre-wrap" style={{ color: "var(--muted)" }}>{String(cfg.text ?? "")}</p>
        </article>
      );
    case "clock":
      return <ClockCard timeZone={cfg.timeZone as string | undefined} title={widget.title} />;
    case "uptime": {
      const h = data.health[widget.id] as Uptime | undefined;
      return h ? <UptimeWidget data={h} title={widget.title} context={extras.healthContext} /> : <Unavailable label="No uptime data." />;
    }
    case "issues": {
      const h = data.health[widget.id] as Issues | undefined;
      return h ? <IssuesWidget data={h} title={widget.title} resolved={extras.resolved[widget.id]} max={2} /> : <Unavailable label="No issue data." />;
    }
    case "domain-expiry": {
      const h = data.health[widget.id] as DomainExpiry | undefined;
      const productId = cfg.productId as string | undefined;
      const scope = productId ? data.products[productId]?.name ?? extras.orgName : extras.orgName;
      return h ? (
        <DomainExpiryWidget data={h} title={widget.title} scopeLabel={scope} proposed={proposedDomains(extras, productId)} seeAllHref={`/resources?type=domain`} />
      ) : (
        <Unavailable label="No domain data." />
      );
    }
    case "hosting": {
      const h = data.health[widget.id] as Hosting | undefined;
      return h ? <HostingWidget data={h} title={widget.title} /> : <Unavailable label="No hosting data." />;
    }
    default:
      return <Unavailable label={`Unknown widget type "${widget.type}"`} />;
  }
}

export function widgetTitle(widget: Widget, data: WidgetData): string | undefined {
  if (widget.title) return widget.title;
  if (widget.type === "resource-list") {
    const cfg = widget.config as { productId?: string; resourceType?: string };
    const product = cfg.productId ? data.products[cfg.productId]?.name : undefined;
    const type = cfg.resourceType ? `${TYPE_LABEL[cfg.resourceType]}s` : "Resources";
    return product ? `${product} · ${type}` : type;
  }
  if (widget.type === "hosts") {
    const product = (widget.config as { productId?: string }).productId;
    const name = product ? data.products[product]?.name : undefined;
    return name ? `${name} · Hosts` : "Hosts";
  }
  if (widget.type === "link-group") return "Links";
  return undefined;
}

/** How many things a section holds, for the orange count on its title (health-only sections have none). */
export function sectionCount(widgets: Widget[]): number | undefined {
  if (widgets.some((w) => HEALTH_TYPES.has(w.type) || CONNECTED_TYPES.has(w.type))) return undefined;
  const n = widgets.filter((w) => w.type !== "clock" && w.type !== "markdown").length;
  return n || undefined;
}

type SummaryChip = { label: string; tone: Tone };

/** One line that stands in for a collapsed section: health numbers when it has health widgets, else what it holds. */
export function sectionSummary(widgets: Widget[], data: WidgetData, extras: DashboardExtras): SummaryChip[] {
  const chips: SummaryChip[] = [];
  for (const w of widgets) {
    const h = data.health[w.id];
    if (!h) continue;
    if (w.type === "uptime") {
      const u = h as Uptime;
      if (u.overallPct !== null) chips.push({ label: `${u.overallPct.toFixed(2)}% up`, tone: u.overallPct >= 99.5 ? "ok" : u.overallPct >= 98 ? "warn" : "bad" });
      const down = u.resources.filter((r) => !r.lastOk);
      if (down.length === 1) chips.push({ label: `${down[0]!.name} down`, tone: "bad" });
      else if (down.length) chips.push({ label: `${down.length} down now`, tone: "bad" });
    } else if (w.type === "issues") {
      const i = h as Issues;
      chips.push(i.openCount ? { label: `${i.openCount} issue${i.openCount === 1 ? "" : "s"} open`, tone: "bad" } : { label: "No open issues", tone: "ok" });
    } else if (w.type === "domain-expiry") {
      const d = h as DomainExpiry;
      const next = d.items.find((x) => x.daysLeft >= 0);
      if (d.expired) chips.push({ label: `${d.expired} domain${d.expired === 1 ? "" : "s"} expired`, tone: "bad" });
      if (next) chips.push({ label: `Next renewal in ${next.daysLeft} day${next.daysLeft === 1 ? "" : "s"}`, tone: next.daysLeft <= d.warnDays ? "warn" : "default" });
      const pending = proposedDomains(extras, (w.config as { productId?: string }).productId).length;
      if (pending) chips.push({ label: `${pending} domain${pending === 1 ? "" : "s"} pending`, tone: "hot" });
    } else if (w.type === "hosting") {
      const g = h as Hosting;
      if (g.total) chips.push({ label: `${g.total} instance${g.total === 1 ? "" : "s"} · ${g.providers.map((p) => p.provider).slice(0, 3).join(", ")}`, tone: "default" });
    }
  }
  if (!chips.length) {
    const products = widgets.filter((w) => w.type === "product-summary").length;
    const links = widgets.filter((w) => w.type === "app-link").length;
    if (products) chips.push({ label: `${products} product${products === 1 ? "" : "s"}`, tone: "default" });
    if (links) chips.push({ label: `${links} ${typePlural("url", links)}`, tone: "default" });
    const pending = extras.proposed.filter((p) => widgets.some((w) => w.type === "product-summary" && (w.config as { productId?: string }).productId === p.productId)).length;
    if (pending) chips.push({ label: `${pending} proposed`, tone: "hot" });
    if (!chips.length) chips.push({ label: `${widgets.length} widget${widgets.length === 1 ? "" : "s"} hidden`, tone: "default" });
  }
  return chips;
}
