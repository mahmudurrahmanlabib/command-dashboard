"use client";
/**
 * The AI ecosystem as cards: providers and local model servers with their
 * health, agent runtimes (Hermes) with their channels and today's work, and
 * usage and cost where providers report it. "Unavailable" always says why;
 * it's never shown as zero. Used on the AI page and by AI dashboard widgets.
 */
import Link from "next/link";
import { BotIcon, CircleAlertIcon, ExternalLinkIcon } from "lucide-react";
import type { AiAgentView, AiOverview, AiProviderView } from "@command/core";
import { HBars, LineChart } from "@/components/charts/charts";
import { Chip, ago, type Tone } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { formatMoney, formatNumber } from "@/lib/format";

const KIND_LABEL: Record<string, string> = { api_provider: "API provider", inference_endpoint: "Inference endpoint", local_inference: "Local models", agent_runtime: "Agent runtime" };
const STATUS: Record<AiProviderView["status"], { tone: Tone; label: string }> = {
  healthy: { tone: "ok", label: "Healthy" },
  failing: { tone: "bad", label: "Failing" },
  stale: { tone: "warn", label: "Stale" },
  waiting: { tone: "warn", label: "Waiting" },
  off: { tone: "default", label: "Off" },
};
const safe = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

export function ProviderCard({ p, canSeeCost, days }: { p: AiProviderView; canSeeCost: boolean; days: number }) {
  const st = STATUS[p.status];
  return (
    <article className="hc" aria-label={p.name}>
      <div className="flex items-center gap-3">
        <ProviderLogo name={p.provider} size={40} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="disp m-0 truncate" style={{ fontSize: 18, fontWeight: 500 }}>{p.name}</h3>
          <span className="truncate text-[12.5px]" style={{ color: "var(--muted)" }}>{p.providerName} · {KIND_LABEL[p.kind]}{p.account ? ` · ${p.account}` : ""}</span>
        </div>
        <Chip tone={st.tone}>{st.label}</Chip>
      </div>
      <div className="stats">
        <div>
          <div className="n">{p.models}</div>
          <div className="l">Models</div>
        </div>
        <div>
          <div className="n">{p.tokens !== null ? formatNumber(p.tokens) : "–"}</div>
          <div className="l" title={!p.usage.available ? p.usage.reason : undefined}>{p.usage.available ? `Tokens, ${days} d` : "Tokens: unavailable"}</div>
        </div>
        <div>
          <div className="n">{!canSeeCost ? "–" : p.spend ? formatMoney(p.spend.value, p.spend.currency) : "–"}</div>
          <div className="l" title={!p.cost.available ? p.cost.reason : undefined}>{!canSeeCost ? "Cost: restricted" : p.cost.available ? `Cost, ${days} d` : "Cost: unavailable"}</div>
        </div>
      </div>
      {p.lastError && (
        <p className="m-0 flex gap-2 rounded-[12px] p-2.5 text-[12px]" style={{ background: "var(--red-soft)", color: "var(--red-tx)" }}>
          <CircleAlertIcon className="i mt-px flex-none" style={{ width: 14, height: 14 }} aria-hidden="true" />
          <span className="mono min-w-0" style={{ overflowWrap: "anywhere" }}>{p.lastError}</span>
        </p>
      )}
      {!p.usage.available && p.usage.reason && <p className="m-0 text-[12px]" style={{ color: "var(--faint)" }}>{p.usage.reason}</p>}
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]" style={{ color: "var(--muted)" }}>
        <span>{p.lastSyncAt ? `Checked ${ago(p.lastSyncAt)}` : "Not checked yet"}{p.lastSyncDurationMs !== null ? ` · ${p.lastSyncDurationMs} ms` : ""}</span>
        {safe(p.appUrl) && (
          <a className="lnk ml-auto inline-flex items-center gap-1" href={safe(p.appUrl)!} target="_blank" rel="noreferrer noopener">
            Open {p.providerName} <ExternalLinkIcon style={{ width: 12, height: 12 }} aria-hidden="true" />
          </a>
        )}
      </div>
    </article>
  );
}

const PLATFORM_TONE = (state: string): Tone => (/connected|running|ok|ready|active/i.test(state) ? "ok" : /error|fail|disconnect|stopped/i.test(state) ? "bad" : "default");

export function AgentCard({ a }: { a: AiAgentView }) {
  const ok = /^(ok|ready|healthy|running)$/i.test(a.status);
  return (
    <article className="hc" aria-label={a.name}>
      <div className="flex items-center gap-3">
        <span className="grid size-10 flex-none place-items-center rounded-[12px]" style={{ background: "var(--teal-soft)", color: "var(--teal-tx)" }} aria-hidden="true">
          <BotIcon className="i" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="disp m-0 truncate" style={{ fontSize: 18, fontWeight: 500 }}>
            <Link href={`/r/${a.id}`} className="hover:underline">{a.name}</Link>
          </h3>
          <span className="truncate text-[12.5px]" style={{ color: "var(--muted)" }}>Hermes{a.version ? ` ${a.version}` : ""}{a.lastActive ? ` · active ${ago(a.lastActive)}` : ""}</span>
        </div>
        <Chip tone={a.resourceStatus === "missing" ? "warn" : ok ? "ok" : a.status === "unreachable" ? "bad" : "warn"}>{a.resourceStatus === "missing" ? "Missing" : a.status}</Chip>
      </div>
      {a.platforms.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {a.platforms.map((p) => (
            <Chip key={p.name} size="xs" tone={PLATFORM_TONE(p.state)}>{p.name}: {p.state}</Chip>
          ))}
        </div>
      )}
      <div className="stats">
        <div>
          <div className="n">{a.today.requests ?? "–"}</div>
          <div className="l">Requests today</div>
        </div>
        <div>
          <div className="n">{a.today.tokens !== null ? formatNumber(a.today.tokens) : "–"}</div>
          <div className="l">Tokens today</div>
        </div>
        <div>
          <div className="n">{a.sessionsToday ?? "–"}</div>
          <div className="l">Sessions today</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]" style={{ color: "var(--muted)" }}>
        {a.activeAgents !== null && <span>{a.activeAgents} active agent{a.activeAgents === 1 ? "" : "s"}</span>}
        {a.toolsets !== null && <span>{a.toolsets} toolsets</span>}
        {a.skills !== null && <span>{a.skills} skills</span>}
        {a.jobs !== null && <span>{a.jobs} scheduled jobs</span>}
        {safe(a.url) && (
          <a className="lnk ml-auto inline-flex items-center gap-1" href={safe(a.url)!} target="_blank" rel="noreferrer noopener">
            Open Hermes <ExternalLinkIcon style={{ width: 12, height: 12 }} aria-hidden="true" />
          </a>
        )}
      </div>
    </article>
  );
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Usage and cost: totals, a daily chart, cost by provider, tokens by model. */
export function UsagePanel({ o, compact }: { o: AiOverview; compact?: boolean }) {
  const reporting = o.providers.filter((p) => p.usage.available);
  const notReporting = o.providers.filter((p) => !p.usage.available);
  const tokens = [o.totals.inputTokens, o.totals.outputTokens].filter((k) => k);
  const tokenSeries = tokens[0]?.series.map((p, i) => ({ day: p.day, value: tokens.reduce<number | null>((n, k) => (k!.series[i]?.value === null || k!.series[i]?.value === undefined ? n : (n ?? 0) + k!.series[i]!.value!), null) })) ?? [];
  const cost = o.canSeeCost ? o.totals.cost : null;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex flex-col gap-0.5">
          <span className="lbl">Cost, {o.days} d</span>
          <span className="disp tabular-nums" style={{ fontSize: 26, fontWeight: 500 }}>{!o.canSeeCost ? "Restricted" : cost ? formatMoney(cost.value, cost.currency) : "–"}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="lbl">Input tokens</span>
          <span className="disp tabular-nums" style={{ fontSize: 26, fontWeight: 500 }}>{o.totals.inputTokens ? formatNumber(o.totals.inputTokens.value) : "–"}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="lbl">Output tokens</span>
          <span className="disp tabular-nums" style={{ fontSize: 26, fontWeight: 500 }}>{o.totals.outputTokens ? formatNumber(o.totals.outputTokens.value) : "–"}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="lbl">Requests</span>
          <span className="disp tabular-nums" style={{ fontSize: 26, fontWeight: 500 }}>{o.totals.requests ? formatNumber(o.totals.requests.value) : "–"}</span>
        </div>
      </div>
      {!compact && (cost?.series.length || tokenSeries.length) ? (
        <LineChart
          labels={(cost?.series ?? tokenSeries).map((p) => dayLabel(p.day))}
          series={cost ? [{ label: "Cost", values: cost.series.map((p) => p.value) }] : [{ label: "Tokens", values: tokenSeries.map((p) => p.value) }]}
          format={(v) => (cost ? formatMoney(v, cost.currency, { compact: true }) : formatNumber(v))}
          height={150}
        />
      ) : null}
      <div className={compact ? "flex flex-col gap-4" : "g12"}>
        {o.canSeeCost && o.costByProvider.length > 0 && (
          <div style={compact ? undefined : { gridColumn: "span 6" }} className="flex flex-col gap-2">
            <span className="lbl">Cost by provider</span>
            <HBars items={o.costByProvider.map((r) => ({ label: r.label, value: r.value, logo: <ProviderLogo name={r.provider} size={18} /> }))} format={(v) => formatMoney(v, o.costCurrency)} />
          </div>
        )}
        {o.tokensByModel.length > 0 && (
          <div style={compact ? undefined : { gridColumn: "span 6" }} className="flex flex-col gap-2">
            <span className="lbl">Output tokens by model</span>
            <HBars items={o.tokensByModel.slice(0, compact ? 4 : 8).map((r) => ({ label: r.label, value: r.value }))} format={(v) => formatNumber(v)} />
          </div>
        )}
      </div>
      {reporting.length === 0 && (
        <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>
          No connected provider reports usage yet. Anthropic and OpenAI need an Admin key for usage and cost; Hermes reports today’s requests and tokens with its API key.
        </p>
      )}
      {notReporting.length > 0 && reporting.length > 0 && (
        <p className="m-0 text-[12.5px]" style={{ color: "var(--faint)" }}>
          Not included (they don’t report usage): {notReporting.map((p) => p.name).join(", ")}.
        </p>
      )}
    </div>
  );
}
