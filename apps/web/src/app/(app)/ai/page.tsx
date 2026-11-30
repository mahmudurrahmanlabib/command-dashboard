import Link from "next/link";
import { ArrowRightIcon, BotIcon, CpuIcon, PlugIcon, SparklesIcon } from "lucide-react";
import { getAiOverview } from "@command/core";
import { AgentCard, ProviderCard, UsagePanel } from "@/components/ai/ai-panels";
import { Chip, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { ActivityList } from "@/components/connected/feeds";
import { RangePills, parseRange } from "@/components/home/range-pills";
import { OrgScope } from "@/components/shell/org-scope";
import { TodayDate, TopBar } from "@/components/shell/top-bar";
import { formatMoney } from "@/lib/format";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "AI" };

const CONNECT = [
  { provider: "anthropic", title: "Anthropic API", text: "Claude models, health, and usage and cost with an Admin key." },
  { provider: "openai", title: "OpenAI API", text: "Models, health, and usage and cost with an Admin key. Not ChatGPT subscriptions." },
  { provider: "hermes", title: "Hermes Agent", text: "Your Hermes gateway: channels, sessions, tools, scheduled jobs." },
  { provider: "ollama", title: "Ollama", text: "Local models on your own hardware." },
  { provider: "openai-compatible", title: "OpenAI-compatible", text: "LM Studio, vLLM, llama.cpp, OpenRouter and similar." },
];

export default async function AiPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { range } = await searchParams;
  const days = parseRange(range);
  const { ctx, db } = await getShellData();
  const o = await getAiOverview(db, ctx, { days });
  const healthy = o.providers.filter((p) => p.status === "healthy").length;
  const failing = o.providers.filter((p) => p.status === "failing").length;
  const agentsUp = o.agents.filter((a) => /^(ok|ready|healthy|running)$/i.test(a.status)).length;
  const missing = CONNECT.filter((c) => !o.providers.some((p) => p.provider === c.provider));

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <TodayDate />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={o.providers.length} badge={failing ? `${failing} failing` : healthy ? `${healthy} healthy` : undefined} tone={failing ? "bad" : "ok"} label="Providers" />
            <Stat value={o.agents.length} badge={o.agents.length ? `${agentsUp} up` : undefined} tone="conn" label={o.agents.length === 1 ? "Agent" : "Agents"} />
            <Stat value={o.models.length} label="Models" />
            {o.canSeeCost && o.totals.cost && <Stat value={formatMoney(o.totals.cost.value, o.totals.cost.currency, { compact: true })} badge={`${days} days`} tone="warn" label="AI cost" />}
          </>
        }
      >
        <PageTitle>AI</PageTitle>
        <Chip size="lg">Providers, agents and usage</Chip>
      </PageHeader>
      <PageBody>
        <p className="m-0 max-w-[880px] text-[13.5px]" style={{ color: "var(--muted)" }}>
          Command watches your AI providers and agent runtimes; they keep running on their own. Separately, your AI assistants can work <em>in</em> Command through MCP: see{" "}
          <Link className="lnk" href="/settings/ai">Connect your AI</Link>.
        </p>

        <section aria-labelledby="prov-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="prov-h" count={o.providers.length}>Providers and models</SectionHead>
            <Link className="pill sm ml-auto" href="/connections"><PlugIcon aria-hidden="true" />Manage connections</Link>
          </div>
          {o.providers.length ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {o.providers.map((p) => (
                <ProviderCard key={p.connectionId} p={p} canSeeCost={o.canSeeCost} days={days} />
              ))}
            </div>
          ) : (
            <p className="card m-0 p-6" style={{ color: "var(--muted)" }}>No AI provider connected yet.</p>
          )}
        </section>

        <section aria-labelledby="agents-h" className="flex flex-col gap-4">
          <SectionHead id="agents-h" count={o.agents.length}>Agents</SectionHead>
          {o.agents.length ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {o.agents.map((a) => (
                <AgentCard key={a.id} a={a} />
              ))}
            </div>
          ) : (
            <p className="card m-0 flex items-center gap-3 p-6" style={{ color: "var(--muted)" }}>
              <BotIcon className="i" aria-hidden="true" /> Connect a Hermes gateway to see its agents, channels and sessions here. Agents appear as resources, so you can give them an organization or product.
            </p>
          )}
        </section>

        <section aria-labelledby="usage-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="usage-h">Usage and cost</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>Only what providers report. Data from Admin APIs can lag a few hours.</span>
            <RangePills days={days} path="/ai" className="ml-auto" />
          </div>
          <div className="hc">
            <UsagePanel o={o} />
          </div>
        </section>

        <div className="g12">
          <section aria-labelledby="models-h" className="hc" style={{ gridColumn: "span 7" }}>
            <div className="flex items-center gap-2">
              <CpuIcon className="i" aria-hidden="true" style={{ color: "var(--violet)" }} />
              <h2 id="models-h" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Available models</h2>
            </div>
            {o.models.length ? (
              <div className="max-h-[420px] overflow-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>From</th>
                      <th style={{ textAlign: "right" }}>Context</th>
                      <th style={{ textAlign: "right" }}>Max output</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.models.map((m) => (
                      <tr key={`${m.connectionId}-${m.externalId}`}>
                        <td>
                          <span className="flex flex-col">
                            <span className="font-medium">{m.displayName ?? m.externalId}</span>
                            {m.displayName && <span className="mono" style={{ color: "var(--faint)", fontSize: 11.5 }}>{m.externalId}</span>}
                          </span>
                        </td>
                        <td>
                          <span className="inline-flex items-center gap-2">
                            <ProviderLogo name={m.provider} size={20} />
                            <span className="truncate">{m.connectionName}</span>
                          </span>
                        </td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>{m.contextWindow ? `${Math.round(m.contextWindow / 1000)}K` : "–"}</td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>{m.maxOutputTokens ? `${Math.round(m.maxOutputTokens / 1000)}K` : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>Models appear once a provider is connected.</p>
            )}
          </section>
          <section aria-labelledby="sessions-h" className="hc" style={{ gridColumn: "span 5" }}>
            <div className="flex items-center gap-2">
              <SparklesIcon className="i" aria-hidden="true" style={{ color: "var(--teal)" }} />
              <h2 id="sessions-h" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Recent agent sessions</h2>
            </div>
            <ActivityList items={o.recentSessions} empty="No agent sessions yet." />
          </section>
        </div>

        {missing.length > 0 && (
          <section aria-labelledby="connect-h" className="flex flex-col gap-4">
            <SectionHead id="connect-h">Connect more</SectionHead>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {missing.map((c) => (
                <Link key={c.provider} href={`/connections?add=${c.provider}`} className="mini hover:border-[var(--on-line)]">
                  <span className="flex items-center gap-2.5">
                    <ProviderLogo name={c.provider} size={30} />
                    <b className="font-semibold">{c.title}</b>
                  </span>
                  <span className="text-[12.5px]" style={{ color: "var(--faint)" }}>{c.text}</span>
                  <span className="lnk mt-auto inline-flex items-center gap-1 text-[13px]">Connect <ArrowRightIcon style={{ width: 13, height: 13 }} aria-hidden="true" /></span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </PageBody>
    </>
  );
}
