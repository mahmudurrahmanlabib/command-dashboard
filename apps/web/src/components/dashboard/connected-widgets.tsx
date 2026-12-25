"use client";
/**
 * Dashboard widgets fed by connected services: metrics, metric charts,
 * business KPIs, activity, agenda, meeting stats, AI usage, AI providers and
 * integration health. They share the engine with every other widget and
 * fail alone: a widget whose source failed shows why, the rest still render.
 */
import Link from "next/link";
import { PlugIcon, TriangleAlertIcon } from "lucide-react";
import type { ActivityView, AiOverview, ContentScheduleData, IntegrationView, Kpi, MeetingAnalytics, MetricWidgetData, UnifiedEvent, Widget, WidgetData } from "@command/core";
import { UsagePanel } from "@/components/ai/ai-panels";
import { MeetingStatsCard } from "@/components/calendar/meeting-stats";
import { LineChart } from "@/components/charts/charts";
import { Chip, ago, type Tone } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { ActivityList, AgendaList, ContentScheduleList } from "@/components/connected/feeds";
import { DEFAULT_KPIS, KPI_CHOICES } from "@command/core/widgets";
import { KpiTile, deltaTone } from "@/components/kpi/kpi-tile";
import { formatDelta, formatMetric } from "@/lib/format";

export const CONNECTED_TYPES = new Set(["metric", "metric-chart", "business-kpis", "activity-feed", "calendar-agenda", "content-schedule", "meeting-stats", "ai-usage", "ai-providers", "integration-health"]);

function Card({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card flex h-full min-h-0 flex-col gap-3 overflow-hidden p-5" aria-label={title}>
      <div className="flex items-center gap-2">
        <h3 className="disp m-0 min-w-0 flex-1 truncate" style={{ fontSize: 19, fontWeight: 500 }}>{title}</h3>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </section>
  );
}

export function WidgetError({ message }: { message: string }) {
  return (
    <div className="card flex h-full items-center gap-2.5 p-5 text-[13px]" style={{ color: "var(--muted)" }}>
      <TriangleAlertIcon className="i flex-none" style={{ color: "var(--amber)" }} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function BusinessKpis({ kpis, canSeeFinance, days, keys, title }: { kpis: Record<string, Kpi>; canSeeFinance: boolean; days: number; keys?: string[]; title?: string }) {
  const chosen = keys?.length ? keys : DEFAULT_KPIS;
  const items: [string, string, boolean][] = chosen.flatMap((key) => {
    const c = KPI_CHOICES.find((x) => x.key === key);
    return c ? [[c.key, c.flow ? `${c.label}, ${days} d` : c.label, c.financial] as [string, string, boolean]] : [];
  });
  const cols = Math.min(items.length, 4);
  return (
    <section className="card flex h-full flex-col justify-center overflow-hidden p-5" aria-label={title || "Key numbers"}>
      <div className={`grid grid-cols-2 gap-x-5 gap-y-4 ${cols >= 4 ? "sm:grid-cols-4" : cols === 3 ? "sm:grid-cols-3" : ""}`}>
        {items.map(([key, label, financial]) => {
          const k = financial && !canSeeFinance ? null : (kpis[key] ?? (key === "customers_total" ? kpis.customers_active : undefined));
          const delta = k ? formatDelta(k.deltaPct) : null;
          return (
            <div key={key} className="flex min-w-0 flex-col gap-0.5">
              <span className="lbl truncate">{label}</span>
              {k ? (
                <span className="flex items-baseline gap-1.5">
                  <span className="disp tabular-nums truncate" style={{ fontSize: 24, fontWeight: 500 }}>{formatMetric(k.value, k.unit, k.currency, { compact: true })}</span>
                  {delta && <Chip size="xs" tone={deltaTone(k)}>{delta}</Chip>}
                </span>
              ) : (
                <span className="text-[13px]" style={{ color: "var(--faint)" }}>{financial && !canSeeFinance ? "Restricted" : "Not connected"}</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const STATUS_TONE: Record<string, Tone> = { healthy: "ok", failing: "bad", stale: "warn", waiting: "warn", off: "default", no_connector: "warn" };
const STATUS_LABEL: Record<string, string> = { healthy: "Syncing", failing: "Failing", stale: "Stale", waiting: "Waiting", off: "Off", no_connector: "No connector" };

function Integrations({ items, title }: { items: IntegrationView[]; title: string }) {
  const bad = items.filter((i) => i.status === "failing" || i.status === "stale").length;
  return (
    <Card title={title} action={items.length ? <Chip tone={bad ? "bad" : "ok"} size="xs">{bad ? `${bad} need attention` : "All syncing"}</Chip> : undefined}>
      {items.length ? (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {items.map((i) => (
            <li key={i.connectionId} className="flex min-w-0 items-center gap-2.5">
              <ProviderLogo name={i.provider} size={26} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13.5px] font-medium">{i.name}</span>
                <span className="truncate text-[12px]" style={{ color: i.lastError ? "var(--red-tx)" : "var(--faint)" }} suppressHydrationWarning>
                  {i.lastError ?? (i.lastSyncAt ? `Synced ${ago(i.lastSyncAt)}` : i.providerName)}
                </span>
              </span>
              <Chip size="xs" tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status]}</Chip>
            </li>
          ))}
        </ul>
      ) : (
        <Link href="/connections" className="flex items-center gap-2 text-[13px] hover:underline" style={{ color: "var(--muted)" }}>
          <PlugIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" /> Nothing connected here yet
        </Link>
      )}
    </Card>
  );
}

function AiProviders({ o }: { o: AiOverview }) {
  return (
    <Card title="AI providers and agents">
      {o.providers.length + o.agents.length === 0 ? (
        <Link href="/ai" className="text-[13px] hover:underline" style={{ color: "var(--muted)" }}>Connect Anthropic, OpenAI, Hermes or a local model server.</Link>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {o.providers.map((p) => (
            <li key={p.connectionId} className="flex min-w-0 items-center gap-2.5">
              <ProviderLogo name={p.provider} size={26} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13.5px] font-medium">{p.name}</span>
                <span className="truncate text-[12px]" style={{ color: "var(--faint)" }}>{p.models} models · {p.usage.available ? "usage reported" : "no usage data"}</span>
              </span>
              <Chip size="xs" tone={STATUS_TONE[p.status] ?? "default"}>{p.status}</Chip>
            </li>
          ))}
          {o.agents.map((a) => (
            <li key={a.id} className="flex min-w-0 items-center gap-2.5">
              <ProviderLogo name="hermes" size={26} />
              <span className="flex min-w-0 flex-1 flex-col">
                <Link href={`/r/${a.id}`} className="no-drag truncate text-[13.5px] font-medium hover:underline">{a.name}</Link>
                <span className="truncate text-[12px]" style={{ color: "var(--faint)" }}>
                  {a.today.requests !== null ? `${a.today.requests} requests today` : "Agent"}
                  {a.platforms.length ? ` · ${a.platforms.map((p) => p.name).join(", ")}` : ""}
                </span>
              </span>
              <Chip size="xs" tone={/^(ok|ready|healthy|running)$/i.test(a.status) ? "ok" : "bad"}>{a.status}</Chip>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ConnectedWidget({ widget, data, metricLabels }: { widget: Widget; data: WidgetData; metricLabels: Record<string, string> }) {
  const error = data.errors[widget.id];
  if (error) return <WidgetError message={error} />;
  const extra = data.extra[widget.id];
  if (extra === undefined) return <WidgetError message="No data yet. It loads with the dashboard." />;
  const cfg = widget.config as { metric?: string; metrics?: string[]; days?: number; category?: string };
  switch (widget.type) {
    case "metric": {
      const d = extra as MetricWidgetData;
      return <KpiTile label={widget.title || (cfg.metric ? metricLabels[cfg.metric] : undefined) || d.kpi?.label || "Metric"} kpi={d.kpi} reason={d.reason} className="h-full" tall />;
    }
    case "metric-chart": {
      const d = extra as { kpis: (Kpi | null)[]; keys: string[] };
      const shown = d.kpis.filter((k): k is Kpi => !!k);
      const missing = d.keys.filter((_, i) => !d.kpis[i]).map((k) => metricLabels[k] ?? k);
      const unit = shown[0]?.unit;
      const currency = shown[0]?.currency;
      const same = shown.filter((k) => k.unit === unit && k.currency === currency);
      return (
        <Card title={widget.title || same.map((k) => k.label).join(" and ") || "Metrics"}>
          {same.length ? (
            <LineChart labels={same[0]!.series.map((p) => dayLabel(p.day))} series={same.map((k) => ({ label: k.label, values: k.series.map((p) => p.value) }))} format={(v) => formatMetric(v, unit!, currency, { compact: true })} height={140} />
          ) : (
            <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>Nothing reports these metrics yet.</p>
          )}
          {missing.length > 0 && <p className="m-0 mt-2 text-[12px]" style={{ color: "var(--faint)" }}>Not connected: {missing.join(", ")}</p>}
        </Card>
      );
    }
    case "business-kpis": {
      const d = extra as { kpis: Record<string, Kpi>; canSeeFinance: boolean; days: number };
      return <BusinessKpis kpis={d.kpis} canSeeFinance={d.canSeeFinance} days={d.days} keys={(widget.config as { kpis?: string[] }).kpis} title={widget.title} />;
    }
    case "activity-feed":
      return (
        <Card title={widget.title || "Activity"}>
          <ActivityList items={extra as ActivityView[]} />
        </Card>
      );
    case "calendar-agenda": {
      const d = extra as { events: UnifiedEvent[]; days: number; timeZone: string };
      return (
        <Card title={widget.title || (d.days === 1 ? "Today" : `Next ${d.days} days`)} action={<Link href="/calendar" className="lnk no-drag text-[12.5px]">Calendar</Link>}>
          <AgendaList events={d.events} timeZone={d.timeZone} empty="Nothing scheduled." />
        </Card>
      );
    }
    case "content-schedule": {
      const d = extra as ContentScheduleData;
      return (
        <Card title={widget.title || (d.days === 1 ? "Posts today" : `Posts, next ${d.days} days`)} action={<Link href="/content" className="lnk no-drag text-[12.5px]">Content</Link>}>
          <ContentScheduleList data={d} />
        </Card>
      );
    }
    case "meeting-stats":
      return <MeetingStatsCard a={extra as MeetingAnalytics} title={widget.title || "Meetings"} />;
    case "ai-usage":
      return (
        <Card title={widget.title || "AI usage"} action={<Link href="/ai" className="lnk no-drag text-[12.5px]">AI</Link>}>
          <UsagePanel o={extra as AiOverview} compact />
        </Card>
      );
    case "ai-providers":
      return <AiProviders o={extra as AiOverview} />;
    case "integration-health":
      return <Integrations items={extra as IntegrationView[]} title={widget.title || "Integrations"} />;
    default:
      return <WidgetError message={`Unknown widget type "${widget.type}"`} />;
  }
}
