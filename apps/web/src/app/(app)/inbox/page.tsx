import Link from "next/link";
import { ArrowLeftIcon, InboxIcon } from "lucide-react";
import { getUnassignedInbox, type InboxConnection } from "@command/core";
import { Crumbs, PageBody, PageHeader, PageTitle, Stat } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { RunRulesButton } from "@/components/review-actions";
import { CopyButton } from "@/components/organize/copy-button";
import { InboxBoard, type BoardGroup } from "@/components/organize/inbox-board";
import { ProposalCard, organizedSentence, proposalTitle, proposedMeta } from "@/components/organize/proposal-card";
import { TYPE_PLURAL, appIconFor, factsOf, hostOf, plural, whenLabel } from "@/components/organize/bits";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Unassigned" };

const PROMPT = "Organize my unassigned resources in Command. Use rules where an account or label maps to one organization.";

function groupSub(c: InboxConnection) {
  const types = new Map<string, number>();
  for (const r of c.resources) types.set(r.type, (types.get(r.type) ?? 0) + 1);
  const parts = [...types.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${n === 1 ? t : (TYPE_PLURAL[t] ?? `${t}s`)}`);
  if (c.provider === "cloudflare") {
    const accounts = new Set(c.resources.map((r) => (r.metadata?.cloudflare as { accountId?: string } | undefined)?.accountId).filter(Boolean));
    if (accounts.size) parts.push(plural(accounts.size, "account"));
  }
  parts.push(c.lastSyncAt ? `synced ${whenLabel(c.lastSyncAt)}` : "never synced");
  if (c.lastError) parts.push("last sync failed");
  return parts.join(" · ");
}

export default async function UnassignedPage() {
  const { ctx, db } = await getShellData();
  const inbox = await getUnassignedInbox(db, ctx);
  const p = inbox.proposal;

  const connections = [...inbox.connections].sort((a, b) => b.resources.length - a.resources.length || a.name.localeCompare(b.name));
  const groups: BoardGroup[] = connections.map((c) => ({
    id: c.id,
    name: c.name,
    provider: c.provider,
    sub: groupSub(c),
    rows: c.resources.map((r) => ({
      id: r.id,
      type: r.type,
      displayName: r.displayName,
      host: hostOf(r.url),
      facts: factsOf(c.provider, r.metadata),
      appIcon: appIconFor(r),
      missing: r.status === "missing",
      flag: r.flag,
      proposed: r.proposed
        ? {
            via: r.proposed.via,
            organizationId: r.proposed.organizationId,
            org: r.proposed.organizationName,
            productId: r.proposed.productId,
            product: r.proposed.productName,
            newProduct: r.proposed.newProduct,
            reason: r.proposed.reason,
            ruleName: r.proposed.ruleName,
          }
        : null,
    })),
  }));

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <Crumbs items={[{ label: "Organize", href: "/inbox" }, { label: "Unassigned" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={inbox.total} badge={inbox.createdToday ? `+${inbox.createdToday} today` : undefined} tone="hot" label="Resources" />
            <Stat value={inbox.managedConnections} badge={inbox.lastSyncAt ? "synced" : inbox.managedConnections ? "never synced" : undefined} label="Connections" />
            <Stat value={inbox.rules} badge={p?.rules ? `+${p.rules}` : undefined} tone="hot" label="Rules" />
          </>
        }
      >
        <Link className="cbtn" href="/" aria-label="Back to Home">
          <ArrowLeftIcon className="i" aria-hidden="true" />
        </Link>
        <PageTitle>Unassigned</PageTitle>
        {inbox.canSeeUnassigned && <RunRulesButton />}
      </PageHeader>

      <PageBody className="gap-[26px]">
        {p && (
          <ProposalCard
            href={p.reviewPath}
            assistant={p.assistant}
            title={proposalTitle(p, " for these resources")}
            sentence={organizedSentence(p)}
            meta={proposedMeta({ when: whenLabel(p.createdAt) ?? "", via: p.via, proposerName: p.proposerName, assistant: p.assistant })}
            more={{ count: p.morePending, href: "/review" }}
          />
        )}

        {!inbox.canSeeUnassigned ? (
          <EmptyCard
            title="Nothing here for you"
            body="Unassigned resources are visible to the people who manage the connection that found them. You don’t manage any connections, so this inbox stays empty for you."
          />
        ) : inbox.total === 0 ? (
          <EmptyCard
            title="Everything discovered has a home"
            body="When a connector finds something no rule places, it lands here for you or your AI to sort."
          />
        ) : (
          <InboxBoard
            groups={groups}
            total={inbox.total}
            assistant={p?.assistant ?? null}
            hasProposal={!!p}
            targets={inbox.targets.map((t) => ({ id: t.id, name: t.name, products: t.products }))}
            aside={<HelpCards rules={inbox.rules} />}
          />
        )}
      </PageBody>
    </>
  );
}

function EmptyCard({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-wrap items-start gap-5">
      <section className="card flex min-w-0 flex-[999_1_640px] items-start gap-4 p-6">
        <span className="ri" style={{ width: 42, height: 42, borderRadius: 13 }} aria-hidden="true">
          <InboxIcon className="i" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>{title}</h2>
          <p className="m-0" style={{ color: "var(--muted)" }}>{body}</p>
        </div>
      </section>
      <aside aria-label="Organizing help" className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
        <HelpCards />
      </aside>
    </div>
  );
}

function HelpCards({ rules }: { rules?: number }) {
  return (
    <>
      <section className="card flex flex-col gap-3.5 p-5">
        <span className="flex items-center">
          <ProviderLogo name="claude" size={42} label="Claude" />
          <span className="rounded-full" style={{ marginLeft: -12, boxShadow: "0 0 0 3px var(--card)" }}>
            <ProviderLogo name="chatgpt" size={42} label="ChatGPT" />
          </span>
          <span className="chip ml-auto">Any MCP client</span>
        </span>
        <h2 className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Organize with your AI</h2>
        <p className="m-0" style={{ color: "var(--muted)" }}>
          Paste this into Claude, ChatGPT or any connected client. It reads these resources and proposes changes. You approve them here.
        </p>
        <div className="mono p-3.5" style={{ borderRadius: 14, background: "var(--page)", border: "1px solid var(--line)", lineHeight: 1.6 }}>{PROMPT}</div>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={PROMPT} label="Copy prompt" className="pill solid" />
          <Link className="pill" href="/settings/ai">Connect another AI</Link>
        </div>
      </section>

      <section className="card flex flex-col gap-4 p-5">
        <h2 className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>How things get sorted</h2>
        <ol className="m-0 flex list-none flex-col gap-4 p-0">
          <Step n={1} tone="conn" title="Connectors report facts">Accounts, hosts, images, labels. They never decide who owns what.</Step>
          <Step n={2} tone="rule" title="Rules sort what they match">
            On every sync, using facts only, never names.{" "}
            {rules === undefined ? null : rules === 0 ? "You have no rules yet." : `You have ${plural(rules, "rule")}.`}
          </Step>
          <Step n={3} tone="hot" title="Your AI proposes the rest">As a change set you review. Anything uncertain stays here.</Step>
        </ol>
      </section>
    </>
  );
}

function Step({ n, tone, title, children }: { n: number; tone: string; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={`chip ${tone}`} style={{ width: 30, height: 30, padding: 0, justifyContent: "center", flex: "none", fontSize: 13 }} aria-hidden="true">{n}</span>
      <span className="flex flex-col gap-0.5">
        <strong style={{ fontWeight: 600 }}>{title}</strong>
        <span style={{ color: "var(--muted)", fontSize: 13 }}>{children}</span>
      </span>
    </li>
  );
}
