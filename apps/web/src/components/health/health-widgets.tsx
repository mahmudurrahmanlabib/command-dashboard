"use client";
/**
 * Health widgets: uptime, concurrent issues, domain expiry and hosting.
 * Each one fills its container (a dashboard grid cell or a home-page card).
 * Provider text (incident titles, names) is rendered as plain text.
 */
import Link from "next/link";
import { useId } from "react";
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
import {
  ActivityIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  GlobeIcon,
  InfoIcon,
  ServerIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { DomainExpiry, Hosting, Issues, Uptime } from "@command/core";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

/* Building blocks --------------------------------------------------------- */

type Tone = "green" | "orange" | "amber" | "red" | "teal" | "neutral";

const TILE: Record<Tone, string> = {
  green: "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300",
  orange: "bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
  amber: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  red: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
  teal: "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300",
  neutral: "bg-muted text-muted-foreground",
};

function Header({ icon, tone, title, aside }: { icon: React.ReactNode; tone: Tone; title: string; aside?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-4.5", TILE[tone])}>{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      {aside}
    </div>
  );
}

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", TILE[tone])}>{children}</span>;
}

function RangeChip({ children }: { children: React.ReactNode }) {
  return <span className="whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">{children}</span>;
}

function Stat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-lg font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="truncate text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="grid flex-1 place-items-center rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">{children}</div>;
}

const shortDay = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });

function ago(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  const rtf = new Intl.RelativeTimeFormat([], { numeric: "auto" });
  if (mins < 60) return rtf.format(-mins, "minute");
  if (mins < 60 * 48) return rtf.format(-Math.round(mins / 60), "hour");
  return rtf.format(-Math.round(mins / 1440), "day");
}

function duration(mins: number) {
  if (mins < 60) return `${mins} min`;
  if (mins < 1440) return `${Math.round(mins / 6) / 10} h`;
  return `${Math.round(mins / 144) / 10} d`;
}

/* Uptime ------------------------------------------------------------------ */

export function UptimeWidget({ data, title = "Uptime" }: { data: Uptime; title?: string }) {
  const gid = useId().replace(/:/g, "");
  const config = { pct: { label: "Uptime", color: "var(--chart-1)" } } satisfies ChartConfig;
  const values = data.series.map((s) => s.pct).filter((v): v is number => v !== null);
  const floor = values.length ? Math.max(0, Math.floor(Math.min(...values) - 0.5)) : 95;
  const latencies = data.resources.map((r) => r.avgLatencyMs).filter((v): v is number => v !== null);
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
  const down = data.resources.filter((r) => !r.lastOk);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Header icon={<ActivityIcon />} tone="green" title={title} aside={<RangeChip>{data.days} days</RangeChip>} />
      {data.overallPct === null ? (
        <Empty>No checks yet. Uptime appears once resources are monitored.</Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-3xl font-semibold tabular-nums tracking-tight">{data.overallPct.toFixed(2)}%</span>
            {data.downNow ? <Pill tone="red"><CircleXIcon className="size-3" />{data.downNow} down now</Pill> : <Pill tone="green"><CircleCheckIcon className="size-3" />All up</Pill>}
          </div>
          <ChartContainer config={config} className="aspect-auto min-h-24 w-full flex-1">
            <AreaChart data={data.series} margin={{ left: 0, right: 6, top: 6, bottom: 0 }}>
              <defs>
                <linearGradient id={`up-${gid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-pct)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--color-pct)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={6} minTickGap={28} tickFormatter={shortDay} />
              <YAxis domain={[floor, 100]} tickLine={false} axisLine={false} width={40} tickFormatter={(v) => `${v}%`} />
              <ChartTooltip
                cursor={{ strokeDasharray: "3 3" }}
                content={<ChartTooltipContent labelFormatter={(_, p) => shortDay(String(p?.[0]?.payload?.day ?? ""))} formatter={(v) => <span className="font-medium tabular-nums">{Number(v).toFixed(2)}% up</span>} />}
              />
              <Area dataKey="pct" type="monotone" stroke="var(--color-pct)" strokeWidth={2} fill={`url(#up-${gid})`} connectNulls dot={false} activeDot={{ r: 4 }} />
            </AreaChart>
          </ChartContainer>
          {down.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm">
              {down.slice(0, 2).map((r) => (
                <li key={r.id} className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full bg-red" />
                  <Link href={`/r/${r.id}`} className="no-drag min-w-0 flex-1 truncate hover:underline">{r.name}</Link>
                  <span className="text-xs text-muted-foreground" suppressHydrationWarning>{ago(r.lastCheckedAt)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-3 gap-3 border-t pt-3">
            <Stat value={data.resources.length} label="Monitored" />
            <Stat value={data.upNow} label="Up now" />
            <Stat value={avgLatency === null ? "—" : `${avgLatency} ms`} label="Avg response" />
          </div>
        </>
      )}
    </div>
  );
}

/* Concurrent issues ------------------------------------------------------- */

const SEVERITY = {
  critical: { tone: "red" as Tone, icon: <CircleXIcon />, label: "Critical" },
  warning: { tone: "amber" as Tone, icon: <TriangleAlertIcon />, label: "Warning" },
  info: { tone: "teal" as Tone, icon: <InfoIcon />, label: "Info" },
};

export function IssuesWidget({ data, title = "Concurrent issues" }: { data: Issues; title?: string }) {
  const gid = useId().replace(/:/g, "");
  const config = { open: { label: "Open issues", color: "var(--chart-3)" } } satisfies ChartConfig;
  const hadAny = data.series.some((s) => s.open > 0) || data.openCount > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Header icon={<CircleAlertIcon />} tone="red" title={title} aside={<RangeChip>{data.days} days</RangeChip>} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-3xl font-semibold tabular-nums tracking-tight">{data.openCount}</span>
        <span className="text-sm text-muted-foreground">open now</span>
        {data.bySeverity.critical > 0 && <Pill tone="red">{data.bySeverity.critical} critical</Pill>}
        {data.peak.open > 0 && <Pill tone="amber">Peak {data.peak.open} at once</Pill>}
      </div>
      {!hadAny ? (
        <Empty>No issues in the last {data.days} days.</Empty>
      ) : (
        <>
          <ChartContainer config={config} className="aspect-auto min-h-16 w-full flex-1">
            <AreaChart data={data.series} margin={{ left: 0, right: 6, top: 6, bottom: 0 }}>
              <defs>
                <linearGradient id={`is-${gid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-open)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--color-open)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="at" tickLine={false} axisLine={false} tickMargin={6} minTickGap={32} tickFormatter={shortDay} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={24} />
              <ChartTooltip
                cursor={{ strokeDasharray: "3 3" }}
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, p) => new Date(String(p?.[0]?.payload?.at ?? "")).toLocaleString([], { month: "short", day: "numeric", hour: "numeric" })}
                    formatter={(v) => <span className="font-medium tabular-nums">{String(v)} open</span>}
                  />
                }
              />
              <Area dataKey="open" type="stepAfter" stroke="var(--color-open)" strokeWidth={2} fill={`url(#is-${gid})`} dot={false} activeDot={{ r: 4 }} />
            </AreaChart>
          </ChartContainer>
          {data.open.length > 0 && (
            <ul className="flex flex-col gap-2">
              {data.open.slice(0, 2).map((i) => (
                <li key={i.id} className="flex min-w-0 items-center gap-3">
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4", TILE[SEVERITY[i.severity].tone])} aria-label={SEVERITY[i.severity].label}>{SEVERITY[i.severity].icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{i.title}</span>
                    <span className="block truncate text-xs text-muted-foreground" suppressHydrationWarning>
                      <Link href={`/r/${i.resourceId}`} className="no-drag hover:underline">{i.resourceName}</Link> · {ago(i.startedAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-3 gap-3 border-t pt-3">
            <Stat value={data.peak.open} label="Most at once" />
            <Stat value={data.resolvedInWindow} label={`Resolved (${data.days}d)`} />
            <Stat value={data.mttrMinutes === null ? "—" : duration(data.mttrMinutes)} label="Avg time to fix" />
          </div>
        </>
      )}
    </div>
  );
}

/* Domain expiry ----------------------------------------------------------- */

function expiryTone(days: number): Tone {
  if (days < 0 || days <= 7) return "red";
  if (days <= 30) return "orange";
  if (days <= 90) return "amber";
  return "green";
}
const BAR: Record<Tone, { fill: string; track: string }> = {
  red: { fill: "bg-red", track: "bg-red-soft" },
  orange: { fill: "bg-orange", track: "bg-orange-soft" },
  amber: { fill: "bg-amber", track: "bg-amber-soft" },
  green: { fill: "bg-green", track: "bg-green-soft" },
  teal: { fill: "bg-teal", track: "bg-teal-soft" },
  neutral: { fill: "bg-muted-foreground", track: "bg-muted" },
};

function daysLabel(days: number) {
  if (days < 0) return `Expired ${-days} day${days === -1 ? "" : "s"} ago`;
  if (days === 0) return "Expires today";
  return `${days} day${days === 1 ? "" : "s"}`;
}

export function DomainExpiryWidget({ data, title = "Domain expiry" }: { data: DomainExpiry; title?: string }) {
  const next = data.items.find((d) => d.daysLeft >= 0);
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Header icon={<GlobeIcon />} tone="orange" title={title} aside={<RangeChip>{data.total} domains</RangeChip>} />
      {data.items.length === 0 ? (
        <Empty>No expiry dates yet. They come from your registrar or DNS connectors.</Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {next ? (
              <>
                <span className="text-3xl font-semibold tabular-nums tracking-tight">{next.daysLeft}</span>
                <span className="text-sm text-muted-foreground">day{next.daysLeft === 1 ? "" : "s"} until the next renewal</span>
              </>
            ) : (
              <span className="text-3xl font-semibold tracking-tight">All expired</span>
            )}
            {data.expired > 0 && <Pill tone="red">{data.expired} expired</Pill>}
            {data.soon > 0 ? <Pill tone="orange">{data.soon} within {data.warnDays} days</Pill> : data.expired === 0 && <Pill tone="green">Nothing due soon</Pill>}
          </div>
          <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
            {data.items.map((d) => {
              const tone = expiryTone(d.daysLeft);
              const pct = d.daysLeft < 0 ? 100 : Math.max(3, Math.min(100, (d.daysLeft / 120) * 100));
              return (
                <li key={d.id} className="grid gap-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <Link href={`/r/${d.id}`} className="no-drag min-w-0 truncate hover:underline">{d.name}</Link>
                    <span className={cn("shrink-0 tabular-nums", d.daysLeft <= 30 ? "font-medium" : "text-muted-foreground")}>{daysLabel(d.daysLeft)}</span>
                  </div>
                  <div className={cn("h-2 overflow-hidden rounded-full", BAR[tone].track)} role="presentation">
                    <div className={cn("h-full rounded-full", BAR[tone].fill)} style={{ width: `${pct}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/* Hosting ----------------------------------------------------------------- */

const SLICE = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-5)", "var(--chart-4)"];

export function HostingWidget({ data, title = "Hosting" }: { data: Hosting; title?: string }) {
  const colors = data.providers.map((p, i) => (p.provider === "Not reported" ? "var(--muted-foreground)" : SLICE[i % SLICE.length]!));
  const config = Object.fromEntries(data.providers.map((p, i) => [p.provider, { label: p.provider, color: colors[i] }])) satisfies ChartConfig;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Header icon={<ServerIcon />} tone="teal" title={title} aside={<RangeChip>{data.providers.filter((p) => p.provider !== "Not reported").length} providers</RangeChip>} />
      {data.total === 0 ? (
        <Empty>No applications, servers or containers yet.</Empty>
      ) : (
        <div className="flex min-h-0 flex-1 items-center gap-4">
          <div className="relative aspect-square w-[42%] max-w-44 shrink-0">
            <ChartContainer config={config} className="aspect-square h-full w-full">
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent nameKey="provider" hideLabel />} />
                <Pie data={data.providers} dataKey="count" nameKey="provider" innerRadius="68%" outerRadius="100%" paddingAngle={2} strokeWidth={0}>
                  {data.providers.map((p, i) => <Cell key={p.provider} fill={colors[i]} />)}
                </Pie>
              </PieChart>
            </ChartContainer>
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
              <div>
                <div className="text-xl font-semibold tabular-nums">{data.total}</div>
                <div className="text-[11px] text-muted-foreground">instances</div>
              </div>
            </div>
          </div>
          <ul className="flex max-h-full min-w-0 flex-1 flex-col gap-2.5 overflow-auto">
            {data.providers.map((p, i) => (
              <li key={p.provider} className="grid gap-0.5">
                <div className="flex items-center gap-2 text-sm">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: colors[i] }} />
                  <span className="min-w-0 flex-1 truncate">{p.provider}</span>
                  <span className="tabular-nums text-muted-foreground">{Math.round((p.count / data.total) * 100)}%</span>
                </div>
                <div className="truncate pl-4.5 text-xs text-muted-foreground">{p.regions.map((r) => `${r.region} · ${r.count}`).join(", ")}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
