"use client";
/**
 * Health cards (design: `.hc`): uptime, concurrent issues, domain expiry and
 * hosting. Used on Home and as dashboard widgets; each one fills its grid
 * cell. Charts are plain SVG in a 480×140 viewBox, stretched to the card.
 * Provider text (incident titles, resource names) is rendered as text.
 */
import Link from "next/link";
import { useId, useState } from "react";
import { ActivityIcon, CheckIcon, CircleXIcon, GlobeIcon, InfoIcon, ServerIcon, TriangleAlertIcon } from "lucide-react";
import type { DomainExpiry, Hosting, Issues, ResolvedIncident, ResourceHealthContext, Uptime } from "@command/core";
import { Chip, Tile } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { cn } from "@/lib/utils";

/* Building blocks --------------------------------------------------------- */

type TileTone = "green" | "orange" | "red" | "amber" | "violet" | "blue" | "teal";

function CardHead({ icon, tone, title, aside }: { icon: React.ReactNode; tone: TileTone; title: string; aside?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Tile tone={tone}>{icon}</Tile>
      <h3 className="disp m-0 min-w-0 flex-1 truncate" style={{ fontSize: 19, fontWeight: 500 }}>{title}</h3>
      {aside !== undefined && aside !== null && <span className="rng">{aside}</span>}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center p-6 text-center" style={{ borderRadius: 16, border: "1px dashed var(--line2)", color: "var(--muted)", minHeight: 120 }}>
      {children}
    </div>
  );
}

function Stats({ items }: { items: { n: React.ReactNode; l: string }[] }) {
  return (
    <div className="stats">
      {items.map((s) => (
        <div key={s.l} className="min-w-0">
          <div className="n truncate tabular-nums">{s.n}</div>
          <div className="l truncate">{s.l}</div>
        </div>
      ))}
    </div>
  );
}

function AlertRow({ tone, icon, title, detail, action }: { tone: "red" | "amber" | "teal" | "green"; icon: React.ReactNode; title: React.ReactNode; detail: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="alert">
      <span className="t" style={{ background: `var(--${tone}-soft)`, color: `var(--${tone}-tx)` }}>{icon}</span>
      <span className="x">
        <b>{title}</b>
        <span suppressHydrationWarning>{detail}</span>
      </span>
      {action}
    </div>
  );
}

const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const localDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function relTime(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 36) return `${Math.round(mins / 60)} h ago`;
  const d = Math.round(mins / 1440);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

function duration(mins: number) {
  if (mins < 60) return `${mins} min`;
  if (mins < 1440) return `${Math.round(mins / 6) / 10} h`;
  return `${Math.round(mins / 144) / 10} d`;
}

function clock(iso: string) {
  const d = new Date(iso);
  const sameDay = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return sameDay ? t : `${localDay(iso)}, ${t}`;
}

/** Five evenly spaced labels from a series. */
function axisLabels<T>(series: T[], label: (item: T, i: number) => string) {
  if (!series.length) return [];
  const n = series.length;
  return [0, 1, 2, 3, 4].map((k) => {
    const i = Math.round((k * (n - 1)) / 4);
    return label(series[i]!, i);
  });
}

const VB_W = 480;
const VB_H = 140;
const TOP = 8;
const BOTTOM = 134;
const GRID = `M0,${TOP}H${VB_W}M0,39.5H${VB_W}M0,71H${VB_W}M0,102.5H${VB_W}M0,${BOTTOM}H${VB_W}`;

/** The tooltip and the ring marker on a chart point, kept inside the card at the edges. */
function Marker({ xPct, yPx, color, label, value, side = "above" }: { xPct: number; yPx: number; color: string; label: string; value: string; side?: "above" | "left" }) {
  const tx = side === "left" ? "calc(-100% - 12px)" : xPct < 14 ? "-14px" : xPct > 86 ? "calc(-100% + 14px)" : "-50%";
  const ty = side === "left" ? "-50%" : "-100%";
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full"
        style={{ left: `${xPct}%`, top: yPx, width: 13, height: 13, background: "var(--card)", border: `3px solid ${color}`, transform: "translate(-50%, -50%)" }}
      />
      <div className="tip pointer-events-none absolute z-[1]" style={{ left: `${xPct}%`, top: side === "left" ? yPx : yPx - 14, transform: `translate(${tx}, ${ty})` }}>
        <span>{label}</span>
        <b>{value}</b>
      </div>
    </>
  );
}

/* Uptime ------------------------------------------------------------------ */

function uptimeScale(values: number[]) {
  const min = values.length ? Math.min(...values) : 100;
  const steps = [0.5, 1, 2, 2.5, 5, 10, 25];
  const step = steps.find((s) => 100 - 4 * s <= min) ?? 25;
  return { step, floor: 100 - 4 * step };
}

const pctLabel = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;

export function UptimeWidget({
  data,
  title = "Uptime",
  context,
  orgNames,
}: {
  data: Uptime;
  title?: string;
  /** Hosting and last-check details for the resources that are down. */
  context?: Record<string, ResourceHealthContext>;
  orgNames?: Record<string, string>;
}) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const series = data.series;
  const values = series.map((s) => s.pct).filter((v): v is number => v !== null);
  const { step, floor } = uptimeScale(values);
  const n = series.length;
  const xAt = (i: number) => (n <= 1 ? VB_W : (i / (n - 1)) * VB_W);
  const yAt = (v: number) => TOP + ((100 - v) / (4 * step)) * (BOTTOM - TOP);
  const pts = series.flatMap((s, i) => (s.pct === null ? [] : [{ i, x: xAt(i), y: yAt(s.pct), pct: s.pct, day: s.day }]));
  const line = pts.map((p, k) => `${k ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = pts.length ? `${line} L${pts[pts.length - 1]!.x.toFixed(1)},${VB_H} L${pts[0]!.x.toFixed(1)},${VB_H} Z` : "";
  const worst = pts.reduce<(typeof pts)[number] | null>((w, p) => (!w || p.pct < w.pct ? p : w), null);
  const shown = hover !== null ? pts.reduce((best, p) => (Math.abs(p.i - hover) < Math.abs(best.i - hover) ? p : best), pts[0]!) : worst;
  const down = data.resources.filter((r) => !r.lastOk);
  const latencies = data.resources.map((r) => r.avgLatencyMs).filter((v): v is number => v !== null);
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setHover(Math.round(f * (n - 1)));
  };

  return (
    <article className="hc h-full" aria-label={title}>
      <CardHead icon={<ActivityIcon className="i" />} tone="green" title={title} aside={`${data.days} days`} />
      {data.overallPct === null ? (
        <Empty>No checks yet. Uptime appears once resources are monitored.</Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="big tabular-nums">{data.overallPct.toFixed(2)}%</span>
            {data.downNow ? (
              <Chip tone="bad"><CircleXIcon aria-hidden="true" />{data.downNow} down now</Chip>
            ) : (
              <Chip tone="ok"><CheckIcon aria-hidden="true" />All up</Chip>
            )}
          </div>
          <div className="grid" style={{ gridTemplateColumns: "44px minmax(0, 1fr)", columnGap: 10 }}>
            <div className="yax" style={{ height: 140 }} aria-hidden="true">
              {[0, 1, 2, 3, 4].map((k) => <span key={k}>{pctLabel(100 - k * step)}</span>)}
            </div>
            <div
              className="no-drag relative"
              style={{ height: 140, touchAction: "pan-y" }}
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
              role="img"
              aria-label={`Daily uptime over ${data.days} days, between ${pctLabel(floor)} and 100%.${worst ? ` Lowest: ${shortDay(worst.day)}, ${worst.pct.toFixed(2)}% up.` : ""}`}
            >
              <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
                <defs>
                  <linearGradient id={`up-${gid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" style={{ stopColor: "var(--orange)", stopOpacity: 0.32 }} />
                    <stop offset="1" style={{ stopColor: "var(--orange)", stopOpacity: 0 }} />
                  </linearGradient>
                </defs>
                <path d={GRID} style={{ fill: "none", stroke: "var(--line2)", strokeDasharray: "3 5", vectorEffect: "non-scaling-stroke" }} />
                {area && <path d={area} style={{ fill: `url(#up-${gid})` }} />}
                {shown && <path d={`M${shown.x.toFixed(1)},${TOP}V${BOTTOM}`} style={{ fill: "none", stroke: "var(--line2)", strokeDasharray: "3 4", vectorEffect: "non-scaling-stroke" }} />}
                {line && <path d={line} style={{ fill: "none", stroke: "var(--orange)", strokeWidth: 2.5, strokeLinejoin: "round", strokeLinecap: "round", vectorEffect: "non-scaling-stroke" }} />}
              </svg>
              {shown && (
                <Marker
                  xPct={(shown.x / VB_W) * 100}
                  yPx={shown.y}
                  color="var(--orange)"
                  label={shortDay(shown.day)}
                  value={`${shown.pct.toFixed(2)}% up`}
                />
              )}
            </div>
            <span />
            <div className="xax" aria-hidden="true">
              {axisLabels(series, (s) => shortDay(s.day)).map((l, i) => <span key={i}>{l}</span>)}
            </div>
          </div>
          {down.slice(0, 2).map((r) => {
            const c = context?.[r.id];
            const where = [c?.hostingProvider, c?.hostingRegion].filter(Boolean).join(" ");
            const org = c?.organizationId ? orgNames?.[c.organizationId] : undefined;
            const detail = [
              c?.lastStatusCode ? `${c.lastStatusCode} on the last check` : "The last check failed",
              c?.downSince ? `since ${clock(c.downSince)}` : `checked ${relTime(r.lastCheckedAt)}`,
              where || org,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <AlertRow
                key={r.id}
                tone="red"
                icon={<CircleXIcon className="i" aria-hidden="true" />}
                title={`${r.name} is down`}
                detail={detail}
                action={<Link className="lnk no-drag text-[13px]" href={`/r/${r.id}`} aria-label={`Open ${r.name}`}>Open</Link>}
              />
            );
          })}
          <Stats
            items={[
              { n: data.resources.length, l: "Monitored" },
              { n: data.upNow, l: "Up now" },
              { n: avgLatency === null ? "—" : `${avgLatency} ms`, l: "Avg response" },
            ]}
          />
        </>
      )}
    </article>
  );
}

/* Concurrent issues ------------------------------------------------------- */

const SEVERITY = {
  critical: { tone: "red" as const, icon: <CircleXIcon className="i" aria-hidden="true" />, label: "Critical" },
  warning: { tone: "amber" as const, icon: <TriangleAlertIcon className="i" aria-hidden="true" />, label: "Warning" },
  info: { tone: "teal" as const, icon: <InfoIcon className="i" aria-hidden="true" />, label: "Info" },
};

export function IssuesWidget({
  data,
  title = "Concurrent issues",
  orgOf,
  resolved,
  max = 3,
}: {
  data: Issues;
  title?: string;
  /** Organization name per resource id, for "Support Desk · weDevs · 30 min ago". */
  orgOf?: Record<string, string>;
  /** Recently resolved incidents, listed under the open ones when there is room. */
  resolved?: ResolvedIncident[];
  max?: number;
}) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const series = data.series;
  const n = series.length;
  const peak = Math.max(0, ...series.map((s) => s.open), data.openCount);
  const yMax = Math.max(4, Math.ceil(peak / 4) * 4);
  const xAt = (i: number) => (n ? (i / n) * VB_W : 0);
  const yAt = (v: number) => BOTTOM - (v / yMax) * (BOTTOM - TOP);
  let step = n ? `M0,${yAt(series[0]!.open).toFixed(1)}` : "";
  for (let i = 1; i < n; i++) step += ` H${xAt(i).toFixed(1)} V${yAt(series[i]!.open).toFixed(1)}`;
  if (n) step += ` H${VB_W}`;
  const area = n ? `${step} L${VB_W},${VB_H} L0,${VB_H} Z` : "";
  const hadAny = series.some((s) => s.open > 0) || data.openCount > 0;
  const last = n ? series[n - 1]!.open : 0;
  const hovered = hover !== null && n ? series[Math.min(n - 1, hover)]! : null;
  const toPx = (y: number) => (y / VB_H) * 110;

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const f = Math.min(0.9999, Math.max(0, (e.clientX - box.left) / box.width));
    setHover(Math.floor(f * n));
  };
  const rows = [
    ...data.open.slice(0, max).map((i) => ({
      key: i.id,
      tone: SEVERITY[i.severity].tone,
      icon: SEVERITY[i.severity].icon,
      title: i.title,
      detail: [i.resourceName, orgOf?.[i.resourceId], relTime(i.startedAt)].filter(Boolean).join(" · "),
    })),
    ...(resolved ?? []).slice(0, Math.max(0, max - Math.min(max, data.open.length))).map((i) => ({
      key: i.id,
      tone: "green" as const,
      icon: <CheckIcon className="i" aria-hidden="true" />,
      title: i.title,
      detail: `Resolved after ${duration(Math.max(1, Math.round((new Date(i.resolvedAt).getTime() - new Date(i.startedAt).getTime()) / 60_000)))} · ${relTime(i.resolvedAt)}`,
    })),
  ];

  return (
    <article className="hc h-full" aria-label={title}>
      <CardHead icon={<TriangleAlertIcon className="i" />} tone="red" title={title} aside={`${data.days} days`} />
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="big tabular-nums">{data.openCount}</span>
        <span style={{ color: "var(--muted)" }}>open now</span>
        {data.bySeverity.critical > 0 && <Chip tone="bad">{data.bySeverity.critical} critical</Chip>}
        {data.peak.open > 1 && <Chip tone="warn">Peak {data.peak.open} at once</Chip>}
      </div>
      {!hadAny ? (
        <Empty>No issues in the last {data.days} days.</Empty>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: "44px minmax(0, 1fr)", columnGap: 10 }}>
          <div className="yax" style={{ height: 110 }} aria-hidden="true">
            {[0, 1, 2, 3, 4].map((k) => <span key={k}>{Math.round(yMax - (k * yMax) / 4)}</span>)}
          </div>
          <div
            className="no-drag relative"
            style={{ height: 110, touchAction: "pan-y" }}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
            role="img"
            aria-label={`Open issues at once over ${data.days} days. Peak ${data.peak.open}, now ${last}.`}
          >
            <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
              <defs>
                <linearGradient id={`is-${gid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" style={{ stopColor: "var(--amber)", stopOpacity: 0.34 }} />
                  <stop offset="1" style={{ stopColor: "var(--amber)", stopOpacity: 0 }} />
                </linearGradient>
              </defs>
              <path d={GRID} style={{ fill: "none", stroke: "var(--line2)", strokeDasharray: "3 5", vectorEffect: "non-scaling-stroke" }} />
              <path d={area} style={{ fill: `url(#is-${gid})` }} />
              <path d={step} style={{ fill: "none", stroke: "var(--amber)", strokeWidth: 2.5, strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" }} />
            </svg>
            {hovered ? (
              <Marker
                xPct={((xAt(hover!) + VB_W / n / 2) / VB_W) * 100}
                yPx={toPx(yAt(hovered.open))}
                color="var(--amber)"
                label={new Date(hovered.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" })}
                value={`${hovered.open} open${hovered.open > 1 ? " at once" : ""}`}
              />
            ) : (
              <Marker xPct={100} yPx={toPx(yAt(last))} color="var(--amber)" side="left" label="Now" value={`${last} open${last > 1 ? " at once" : ""}`} />
            )}
          </div>
          <span />
          <div className="xax" aria-hidden="true">
            {axisLabels(series, (s, i) => (i === n - 1 ? "Now" : localDay(s.at))).map((l, i) => <span key={i} suppressHydrationWarning>{l}</span>)}
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <div className="flex flex-col gap-3">
          {rows.map((r) => <AlertRow key={r.key} tone={r.tone} icon={r.icon} title={r.title} detail={r.detail} />)}
        </div>
      )}
      <Stats
        items={[
          { n: data.peak.open, l: "Most at once" },
          { n: data.resolvedInWindow, l: `Resolved (${data.days}d)` },
          { n: data.mttrMinutes === null ? "—" : duration(data.mttrMinutes), l: "Avg time to fix" },
        ]}
      />
    </article>
  );
}

/* Domain expiry ----------------------------------------------------------- */

const SCALE_DAYS = 120;

function expiryTone(days: number): "red" | "orange" | "amber" | "green" {
  if (days <= 7) return "red";
  if (days <= 30) return "orange";
  if (days <= 90) return "amber";
  return "green";
}

function daysLabel(days: number) {
  if (days < 0) return `Expired ${-days} day${days === -1 ? "" : "s"} ago`;
  if (days === 0) return "Expires today";
  return `${days} day${days === 1 ? "" : "s"}`;
}

export type ProposedDomain = { key: string; name: string; daysLeft: number | null; reviewPath: string };

function ExpiryRow({ name, href, daysLeft, proposed }: { name: string; href?: string; daysLeft: number | null; proposed?: boolean }) {
  const tone = daysLeft === null ? null : expiryTone(daysLeft);
  const pct = daysLeft === null ? 0 : daysLeft < 0 ? 100 : Math.max(3, Math.min(100, (daysLeft / SCALE_DAYS) * 100));
  const label =
    daysLeft === null ? (
      <span style={{ color: "var(--muted)" }}>No expiry date</span>
    ) : daysLeft < 0 ? (
      <b style={{ fontWeight: 500, color: "var(--red-tx)" }}>{daysLabel(daysLeft)}</b>
    ) : daysLeft <= 30 ? (
      <b style={{ fontWeight: 500 }}>{daysLabel(daysLeft)}</b>
    ) : (
      <span style={{ color: "var(--muted)" }}>{daysLabel(daysLeft)}</span>
    );
  return (
    <li
      className="flex flex-col"
      style={proposed ? { gap: 8, padding: "12px 14px", borderRadius: 14, border: "1px dashed var(--orange-line)" } : { gap: 7 }}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2">
          {href ? <Link href={href} className="no-drag truncate hover:underline">{name}</Link> : <span className="truncate">{name}</span>}
          {proposed && <Chip tone="hot" style={{ height: 22 }}>Proposed</Chip>}
        </span>
        <span className="shrink-0 tabular-nums">{label}</span>
      </div>
      <div className="bar" style={{ background: tone ? `var(--${tone}-soft)` : "var(--card2)" }} role="presentation">
        {tone && <i style={{ width: `${pct}%`, background: `var(--${tone})` }} />}
      </div>
    </li>
  );
}

export function DomainExpiryWidget({
  data,
  title = "Domain expiry",
  scopeLabel,
  proposed = [],
  seeAllHref,
}: {
  data: DomainExpiry;
  title?: string;
  /** Shown in the corner instead of "N domains", e.g. the organization's name. */
  scopeLabel?: string;
  /** Domains a pending change set would bring here, shown dashed. */
  proposed?: ProposedDomain[];
  seeAllHref?: string;
}) {
  const next = data.items.find((d) => d.daysLeft >= 0);
  const nextProposed = proposed.filter((p) => p.daysLeft !== null && p.daysLeft >= 0).sort((a, b) => a.daysLeft! - b.daysLeft!)[0];
  const later = Math.max(0, data.total - data.items.length);
  const reviewPath = proposed[0]?.reviewPath;

  return (
    <article className="hc h-full" aria-label={title}>
      <CardHead icon={<GlobeIcon className="i" />} tone="orange" title={title} aside={scopeLabel ?? `${data.total} domain${data.total === 1 ? "" : "s"}`} />
      {data.items.length === 0 && proposed.length === 0 ? (
        <Empty>No domains{scopeLabel ? ` in ${scopeLabel}` : ""} with an expiry date yet. They come from your registrar or DNS connections.</Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2.5">
            {next ? (
              <>
                <span className="big tabular-nums">{next.daysLeft}</span>
                <span style={{ color: "var(--muted)" }}>day{next.daysLeft === 1 ? "" : "s"} until the next renewal</span>
              </>
            ) : nextProposed && data.items.length === 0 ? (
              <>
                <span className="big tabular-nums">{nextProposed.daysLeft}</span>
                <span style={{ color: "var(--muted)" }}>days until the next renewal</span>
              </>
            ) : data.items.length ? (
              <span className="big">All expired</span>
            ) : null}
            {data.expired > 0 && <Chip tone="bad">{data.expired} expired</Chip>}
            {data.soon > 0 && <Chip tone="hot">{data.soon} within {data.warnDays} days</Chip>}
            {data.items.length === 0 && proposed.length > 0 && <Chip tone="hot">Arrives with the proposal</Chip>}
            {data.items.length > 0 && data.expired === 0 && data.soon === 0 && <Chip tone="ok">Nothing due soon</Chip>}
          </div>
          <ul className="m-0 flex min-h-0 list-none flex-col p-0" style={{ gap: proposed.length ? 12 : 15 }}>
            {data.items.map((d) => <ExpiryRow key={d.id} name={d.name} href={`/r/${d.id}`} daysLeft={d.daysLeft} />)}
            {proposed.map((p) => <ExpiryRow key={p.key} name={p.name} daysLeft={p.daysLeft} proposed />)}
          </ul>
          <div className="mt-auto flex items-center justify-between gap-3 pt-3.5 text-[13px]" style={{ borderTop: "1px solid var(--line)", color: "var(--faint)" }}>
            {proposed.length > 0 ? (
              <span>
                {proposed.length === 1 ? "This domain joins" : "These domains join"} this chart when you approve.{" "}
                {reviewPath && <Link className="lnk no-drag" href={reviewPath}>Review</Link>}
              </span>
            ) : (
              <>
                <span>Bars show the next {SCALE_DAYS} days.{later > 0 ? ` ${later} more renew later.` : ""}</span>
                {seeAllHref && data.total > 0 && <Link className="lnk no-drag shrink-0" href={seeAllHref}>See all {data.total}</Link>}
              </>
            )}
          </div>
        </>
      )}
    </article>
  );
}

/* Hosting ----------------------------------------------------------------- */

const SLICE = ["var(--orange)", "var(--green)", "var(--amber)", "var(--violet)", "var(--blue)", "var(--teal)"];
const R = 62;
const C = 2 * Math.PI * R;

export function HostingWidget({ data, title = "Hosting", size = 170 }: { data: Hosting; title?: string; size?: number }) {
  const reported = data.providers.filter((p) => p.provider !== "Not reported");
  const colors = data.providers.map((p, i) => (p.provider === "Not reported" ? "var(--faint)" : SLICE[i % SLICE.length]!));
  const regions = new Set(data.providers.flatMap((p) => (p.provider === "Not reported" ? [] : p.regions.filter((r) => r.region !== "Unknown region").map((r) => `${p.provider}:${r.region}`))));
  const gap = data.providers.length > 1 ? 3 : 0;
  let offset = 0;
  const arcs = data.providers.map((p, i) => {
    const len = (p.count / Math.max(1, data.total)) * C;
    const arc = { color: colors[i]!, dash: `${Math.max(0.5, len - gap).toFixed(1)} ${C.toFixed(1)}`, offset: -offset };
    offset += len;
    return arc;
  });
  const summary = data.providers.map((p) => `${p.provider} ${p.count}`).join(", ");

  return (
    <article className="hc h-full" aria-label={title}>
      <CardHead icon={<ServerIcon className="i" />} tone="violet" title={title} aside={`${reported.length} provider${reported.length === 1 ? "" : "s"}`} />
      {data.total === 0 ? (
        <Empty>No applications, servers or containers yet.</Empty>
      ) : (
        <>
          <div className="flex flex-1 flex-wrap items-center" style={{ gap: 26 }}>
            <div className="relative flex-none" style={{ width: size, height: size }}>
              <svg viewBox="0 0 160 160" role="img" aria-label={`${data.total} instances: ${summary}`} className="h-full w-full" style={{ transform: "rotate(-90deg)" }}>
                <circle cx="80" cy="80" r={R} style={{ fill: "none", stroke: "var(--card2)", strokeWidth: 18 }} />
                {arcs.map((a, i) => (
                  <circle key={i} cx="80" cy="80" r={R} style={{ fill: "none", stroke: a.color, strokeWidth: 18, strokeDasharray: a.dash, strokeDashoffset: a.offset }} />
                ))}
              </svg>
              <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                <div>
                  <div className="disp tabular-nums" style={{ fontSize: size >= 180 ? 34 : 32, fontWeight: 500, lineHeight: 1 }}>{data.total}</div>
                  <div style={{ fontSize: 12, color: "var(--faint)" }}>instance{data.total === 1 ? "" : "s"}</div>
                </div>
              </div>
            </div>
            <ul className="m-0 flex min-w-[200px] flex-1 list-none flex-col p-0" style={{ gap: 14 }}>
              {data.providers.slice(0, 6).map((p, i) => (
                <li key={p.provider} className="flex items-center gap-3">
                  <span className="flex-none rounded-full" style={{ width: 10, height: 10, background: colors[i] }} aria-hidden="true" />
                  <ProviderLogo name={p.provider === "Not reported" ? null : p.provider} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate" style={{ fontWeight: 500 }}>{p.provider}</span>
                    <span className="truncate" style={{ fontSize: 12, color: "var(--faint)" }}>{p.regions.map((r) => `${r.region} · ${r.count}`).join(", ")}</span>
                  </span>
                  <span className="disp tabular-nums" style={{ fontSize: 17 }}>{Math.round((p.count / data.total) * 100)}%</span>
                </li>
              ))}
            </ul>
          </div>
          <Stats
            items={[
              { n: data.total, l: "Instances" },
              { n: regions.size, l: regions.size === 1 ? "Region" : "Regions" },
              { n: reported.length, l: reported.length === 1 ? "Provider" : "Providers" },
            ]}
          />
        </>
      )}
    </article>
  );
}

/** Kept for callers that used the old badge helper. */
export function Pill({ tone, children, className }: { tone: "green" | "orange" | "amber" | "red" | "teal" | "neutral"; children: React.ReactNode; className?: string }) {
  const map = { green: "ok", orange: "hot", amber: "warn", red: "bad", teal: "default", neutral: "default" } as const;
  return <Chip tone={map[tone]} className={cn(className)}>{children}</Chip>;
}
