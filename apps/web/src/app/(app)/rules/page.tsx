import Link from "next/link";
import { ArrowRightIcon, FunnelIcon } from "lucide-react";
import { listRuleDetails, RULE_FACTS_HELP, type RuleDetail } from "@command/core";
import { RunRulesButton } from "@/components/admin/run-rules-button";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat, ago } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { CopyField } from "@/components/copy-field";
import { EntityLogo } from "@/components/logo";
import { OrgScope } from "@/components/shell/org-scope";
import { OrgFilterChip } from "@/components/shell/org-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { Step, Steps } from "@/components/admin/steps";
import { getOrgFilter, getShellData } from "@/lib/shell-data";

export const metadata = { title: "Rules" };

const RULES_PROMPT = "Look at my unassigned resources in Command and propose rules where an account, host or label clearly maps to one organization or product. Leave anything uncertain for me.";

const TYPE_LABEL: Record<string, string> = { domain: "domains", container: "containers", application: "applications", server: "servers" };

export default async function RulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ ctx, db, orgs }, orgId] = await Promise.all([getShellData(), searchParams.then(getOrgFilter)]);
  const org = orgs.find((o) => o.id === orgId) ?? null;
  const { rules, canRun } = await listRuleDetails(db, ctx, org?.id);
  const enabled = rules.filter((r) => r.enabled).length;
  const placed = rules.reduce((n, r) => n + r.placed, 0);
  const waiting = rules.filter((r) => r.enabled).reduce((n, r) => n + (r.matchesNow ?? 0), 0);

  return (
    <>
      <OrgScope orgId={org?.id ?? null} />
      <TopBar>
        <Crumbs items={org ? [{ label: org.name, href: `/o/${org.id}` }, { label: "Rules" }] : [{ label: "Organize" }, { label: "Rules" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={rules.length} badge={`${enabled} on`} tone={enabled ? "rule" : "default"} label={rules.length === 1 ? "Rule" : "Rules"} />
            <Stat value={placed} badge="by rules" tone={placed ? "ok" : "default"} label="Placed" />
            <Stat value={waiting} badge="match now" tone={waiting ? "hot" : "default"} label="Waiting" />
          </>
        }
      >
        <PageTitle>Rules</PageTitle>
        <Chip size="lg">
          {org ? <EntityLogo name={org.name} logo={org.logo} size={20} /> : null}
          {org ? org.name : "All organizations"}
        </Chip>
        {canRun && rules.length > 0 && <RunRulesButton waiting={waiting} />}
      </PageHeader>

      <PageBody>
        {org && <OrgFilterChip org={org} clearHref="/rules" />}
        <div className="flex flex-wrap items-start gap-5">
          <section aria-labelledby="rules-h" className="flex min-w-0 flex-[999_1_640px] flex-col gap-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <SectionHead id="rules-h" count={rules.length}>Rules</SectionHead>
              <span className="op">create_rule</span>
              <span className="sm:ml-auto" style={{ color: "var(--muted)", fontSize: 13 }}>Rules match facts from connectors, never names.</span>
            </div>
            {rules.length ? (
              rules.map((r) => <RuleCard key={r.id} rule={r} />)
            ) : (
              <EmptyRules orgName={org?.name ?? null} />
            )}
          </section>

          <aside aria-label="About rules" className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
            <section className="card flex flex-col gap-4 p-5" aria-labelledby="sorted-h">
              <h2 id="sorted-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>How things get sorted</h2>
              <Steps>
                <Step n={1} tone="conn" title="Connectors report facts">Accounts, hosts, images, labels. They never decide who owns what.</Step>
                <Step n={2} tone="rule" title="Rules sort what they match">
                  On every sync, using facts only, never names. {rules.length ? `${enabled} of ${rules.length} on.` : "You have no rules yet."}
                </Step>
                <Step n={3} tone="hot" title="Your AI proposes the rest">As a change set you review. Anything uncertain stays in Unassigned.</Step>
              </Steps>
            </section>
            <section className="card flex flex-col gap-3 p-5" aria-labelledby="facts-h">
              <h2 id="facts-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Facts a rule can use</h2>
              <span className="flex flex-wrap gap-1.5">
                {[...RULE_FACTS_HELP.fixed, ...RULE_FACTS_HELP.patterns].map((f) => (
                  <span key={f} className="fact">{f}</span>
                ))}
              </span>
              <span style={{ color: "var(--muted)", fontSize: 13 }}>{RULE_FACTS_HELP.note}</span>
            </section>
            <section className="card flex flex-col gap-3.5 p-5" aria-labelledby="ask-h">
              <span className="flex items-center">
                <ProviderLogo name="claude" size={42} />
                <ProviderLogo name="chatgpt" size={42} className="-ml-3" />
                <Chip className="ml-auto">Any MCP client</Chip>
              </span>
              <h2 id="ask-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Ask your AI for rules</h2>
              <p className="m-0" style={{ color: "var(--muted)" }}>Rules arrive as a change set. Nothing runs until you approve it in Review.</p>
              <CopyField value={RULES_PROMPT} multiline label="Copy prompt" solid />
              <Link className="lnk" href="/settings/ai" style={{ fontSize: 13 }}>Connect another AI</Link>
            </section>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function RuleCard({ rule }: { rule: RuleDetail }) {
  const cs = rule.changeSet;
  const when = cs?.approvedAt ?? rule.createdAt;
  return (
    <article className="card flex flex-col gap-3 px-5 py-[18px]" aria-label={`Rule: ${rule.name}`} style={{ opacity: rule.enabled ? 1 : 0.75 }}>
      <div className="flex items-start gap-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <span className="chip rule" style={{ width: 34, height: 34, padding: 0, justifyContent: "center" }} aria-hidden="true">
            <FunnelIcon style={{ width: 16, height: 16 }} />
          </span>
          {rule.conditions.length ? (
            rule.conditions.map((c, i) => (
              <span key={`${c.fact}-${i}`} className="contents">
                <span style={{ color: "var(--muted)" }}>{i === 0 ? "When" : "and"}</span>
                <span className="fact">{c.fact}</span>
                <span style={{ color: "var(--muted)" }}>{c.op === "in" ? "is one of" : "is"}</span>
                {/* Fact values are provider data: plain text. */}
                {(Array.isArray(c.value) ? c.value : [c.value]).map((v) => (
                  <span key={v} className="fact">{v}</span>
                ))}
              </span>
            ))
          ) : (
            <span style={{ color: "var(--muted)" }}>Everything from {rule.connectionName ?? "this connection"}</span>
          )}
          {rule.resourceType && <span style={{ color: "var(--muted)" }}>· {TYPE_LABEL[rule.resourceType] ?? rule.resourceType} only</span>}
          <ArrowRightIcon className="i" style={{ color: "var(--faint)" }} aria-label="goes to" />
          <span className="to disp" style={{ fontSize: 17 }}>
            <Link href={`/o/${rule.organizationId}`} className="hover:underline">{rule.organizationName}</Link>
            {rule.productId && rule.productName && (
              <>
                <span className="sep">›</span>
                <Link href={`/p/${rule.productId}`} className="hover:underline">{rule.productName}</Link>
              </>
            )}
          </span>
        </div>
        {rule.provider && <ProviderLogo name={rule.provider} size={30} className="mt-0.5" label={rule.provider} />}
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5" style={{ fontSize: 13, color: "var(--muted)" }}>
        {rule.enabled ? <Chip tone="ok" size="xs">On</Chip> : <Chip size="xs">Paused</Chip>}
        <span>Placed {rule.placed}</span>
        {rule.matchesNow !== null && (
          <>
            <span aria-hidden="true">·</span>
            {rule.matchesNow > 0 ? <Chip tone="hot" size="xs">Matches {rule.matchesNow} now</Chip> : <span>Matches 0 now</span>}
          </>
        )}
        {rule.connectionName && (
          <>
            <span aria-hidden="true">·</span>
            <span>from {rule.connectionName}</span>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 pt-3" style={{ borderTop: "1px solid var(--line)", fontSize: 12.5, color: "var(--faint)" }}>
        {cs ? (
          <>
            <span>{cs.assistant ? `Proposed by ${cs.assistant}` : `Proposed by ${rule.createdByName ?? "someone"}`}</span>
            <span>in</span>
            {cs.visible ? (
              <Link className="mono hover:underline" href={`/inbox/${cs.id}`} style={{ color: "var(--orange-tx)", fontSize: 12 }}>{cs.id}</Link>
            ) : (
              <span className="mono" style={{ fontSize: 12 }}>{cs.id}</span>
            )}
            {cs.approvedByName && <span>· approved by {cs.approvedByName}</span>}
            {cs.assistant && rule.createdByName && <span>· acting as {rule.createdByName}</span>}
          </>
        ) : (
          <span>Created by {rule.createdByName ?? "someone"}{rule.createdVia === "ui" ? " in Command" : rule.createdVia === "system" ? " (system)" : ""}</span>
        )}
        <span>· {ago(when)}</span>
        {/* The rule's label, written by whoever proposed it: plain text. */}
        <span className="ml-auto">{rule.name}</span>
      </div>
    </article>
  );
}

function EmptyRules({ orgName }: { orgName: string | null }) {
  return (
    <div className="nc dashed flex flex-col gap-3 p-6">
      <span className="chip rule" style={{ width: 44, height: 44, padding: 0, justifyContent: "center" }} aria-hidden="true">
        <FunnelIcon style={{ width: 20, height: 20 }} />
      </span>
      <h3 className="disp m-0" style={{ fontSize: 22, fontWeight: 500 }}>{orgName ? `No rules in ${orgName} yet` : "No rules yet"}</h3>
      <p className="m-0 max-w-[620px]" style={{ color: "var(--muted)" }}>
        A rule places new resources on every sync, using a fact like a Cloudflare account or a Docker compose project. Ask your AI to propose rules for your unassigned resources; you approve them in Review.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link className="pill solid" href="/settings/ai">Connect your AI</Link>
        <Link className="pill" href="/inbox">Open Unassigned</Link>
      </div>
    </div>
  );
}
