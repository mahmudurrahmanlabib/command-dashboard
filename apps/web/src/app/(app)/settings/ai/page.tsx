import Link from "next/link";
import { ArrowLeftIcon, BotIcon, CheckIcon, TerminalIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { SCOPE_DESCRIPTIONS } from "@command/core";
import { roleLabel } from "@/components/admin/people";
import { AiAccessSelect } from "@/components/ai-access-select";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat, ago } from "@/components/cmd/primitives";
import { ProviderLogo, providerIconSrc } from "@/components/cmd/provider-logo";
import { CopyField } from "@/components/copy-field";
import { EntityLogo } from "@/components/logo";
import { TopBar } from "@/components/shell/top-bar";
import { Step, Steps } from "@/components/admin/steps";
import { env } from "@/lib/env";
import { getShellData } from "@/lib/shell-data";
import { connectedClients } from "../ai-clients";

export const metadata = { title: "Connect your AI" };

const STARTER_PROMPT = `Organize everything I have in Command.
Start with get_organizing_context, then look at my unassigned resources.
Put each one in the right organization and product only when its provider facts (account, host, labels) support it, and explain why.
Where several resources share a stable fact, create a rule instead of one-off assignments.
Then propose a clean overview dashboard for each organization.
Leave anything uncertain unassigned and tell me what you weren't sure about.`;

const ACCESS_HELP: Record<string, string> = {
  read_write: "Reads, and proposes changes you approve",
  read: "Reads only, can't propose",
  off: "Can't see this organization",
};

export default async function ConnectAiPage() {
  const { ctx, db, orgs } = await getShellData();
  const clients = await connectedClients(db, ctx.principal.userId);
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)/.test(env.publicUrl);
  const aiOn = orgs.filter((o) => o.aiAccess !== "off").length;

  return (
    <>
      <TopBar>
        <Crumbs items={[{ label: "Settings", href: "/settings" }, { label: "Connect your AI" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={clients.length} badge="connected" tone={clients.length ? "hot" : "default"} label={clients.length === 1 ? "AI client" : "AI clients"} />
            <Stat value={aiOn} badge={`of ${orgs.length}`} tone={aiOn ? "ok" : "default"} label="Orgs open to AI" />
          </>
        }
      >
        <Link className="cbtn" href="/settings" aria-label="Back to Settings"><ArrowLeftIcon className="i" aria-hidden="true" /></Link>
        <PageTitle>Connect your AI</PageTitle>
      </PageHeader>

      <PageBody>
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-[30px]">
            {/* 1. Add the connector ---------------------------------------------- */}
            <section aria-labelledby="add-h" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SectionHead id="add-h">Add Command as a connector</SectionHead>
                <span className="op">step 1</span>
              </div>
              {!env.mcpEnabled ? (
                <p className="card m-0 flex gap-2.5 p-5" style={{ color: "var(--amber-tx)" }}>
                  <TriangleAlertIcon className="i flex-none" aria-hidden="true" />
                  The MCP server is turned off on this instance (COMMAND_MCP_ENABLED=false).
                </p>
              ) : (
                <div className="card flex flex-col gap-4 p-5 sm:p-6">
                  <div className="flex flex-col gap-2">
                    <span className="lbl">Connector URL</span>
                    <CopyField value={env.mcpResource} label="Copy URL" />
                  </div>
                  {isLocal && (
                    <p className="m-0 flex gap-2.5 rounded-[14px] p-3.5" style={{ background: "var(--amber-soft)", color: "var(--amber-tx)", fontSize: 13 }}>
                      <TriangleAlertIcon className="i mt-px flex-none" style={{ width: 16, height: 16 }} aria-hidden="true" />
                      <span>
                        Claude.ai and ChatGPT connect from the internet, so they can’t reach <span className="mono">localhost</span>. Start the tunnel profile (
                        <span className="mono">docker compose --profile tunnel up</span>) and set <span className="mono">COMMAND_PUBLIC_URL</span> to its HTTPS address. Claude Code and other clients on this machine work as is.
                      </span>
                    </p>
                  )}
                  <ul className="m-0 flex list-none flex-col p-0">
                    <ClientStep logo="claude" name="Claude" detail="Web, desktop and mobile">
                      Settings → Connectors → Add custom connector → paste the URL → Connect. You’ll sign in to Command and choose what to allow.
                    </ClientStep>
                    <ClientStep logo="chatgpt" name="ChatGPT" detail="Developer mode">
                      Settings → Apps &amp; Connectors → Advanced → Developer mode → Create → paste the URL, OAuth authentication. Availability depends on your ChatGPT plan.
                    </ClientStep>
                    <ClientStep logo={null} name="Claude Code" detail="On this machine" last>
                      <CopyField value={`claude mcp add --transport http command ${env.mcpResource}`} label="Copy command" />
                    </ClientStep>
                  </ul>
                </div>
              )}
            </section>

            {/* 2. Ask it to organize --------------------------------------------- */}
            <section aria-labelledby="ask-h" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SectionHead id="ask-h">Ask it to organize</SectionHead>
                <span className="op">step 2</span>
              </div>
              <div className="card flex flex-col gap-3 p-5 sm:p-6">
                <p className="m-0" style={{ color: "var(--muted)" }}>Paste this into your AI. It reads what you can see and proposes changes as one change set. You approve them in Review.</p>
                <CopyField value={STARTER_PROMPT} multiline label="Copy prompt" solid />
              </div>
            </section>

            {/* AI access per organization ---------------------------------------- */}
            <section id="access" aria-labelledby="access-h" className="flex scroll-mt-6 flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SectionHead id="access-h" count={orgs.length}>AI access per organization</SectionHead>
                <span style={{ color: "var(--muted)", fontSize: 13 }}>Owners and admins can change it</span>
              </div>
              <ul className="card m-0 flex list-none flex-col p-0">
                {orgs.map((o, i) => {
                  const canChange = ctx.can("member:manage", o.id);
                  return (
                    <li key={o.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5" style={{ borderBottom: i === orgs.length - 1 ? undefined : "1px solid var(--line)" }}>
                      <EntityLogo name={o.name} logo={o.logo} size={34} />
                      <span className="flex min-w-[160px] flex-1 flex-col">
                        <span className="font-medium">{o.name}</span>
                        <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{ACCESS_HELP[o.aiAccess]}</span>
                      </span>
                      <Chip>{roleLabel(o.role)}</Chip>
                      <AiAccessSelect organizationId={o.id} organizationName={o.name} value={o.aiAccess} disabled={!canChange} />
                    </li>
                  );
                })}
                {orgs.length === 0 && <li className="px-5 py-4" style={{ color: "var(--muted)" }}>You’re not in any organization yet.</li>}
              </ul>
              <p className="m-0 px-1" style={{ color: "var(--muted)", fontSize: 13 }}>
                command.yaml sets each organization’s <span className="mono" style={{ color: "var(--text)" }}>ai_access</span> again on every restart, so put lasting changes there.
              </p>
            </section>

            {/* Connected clients -------------------------------------------------- */}
            <section aria-labelledby="clients-h" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SectionHead id="clients-h" count={clients.length}>Connected AI clients</SectionHead>
                <span style={{ color: "var(--muted)", fontSize: 13 }}>Clients you allowed to act as you</span>
              </div>
              {clients.length ? (
                <ul className="card m-0 flex list-none flex-col p-0">
                  {clients.map((c, i) => (
                    <li key={c.clientId} className="flex items-start gap-3 px-5 py-4" style={{ borderBottom: i === clients.length - 1 ? undefined : "1px solid var(--line)" }}>
                      {c.assistant && providerIconSrc(c.assistant) ? (
                        <ProviderLogo name={c.assistant} size={36} />
                      ) : (
                        <span className="ri" style={{ width: 36, height: 36, borderRadius: "50%", background: "var(--violet-soft)", color: "var(--violet-tx)" }} aria-hidden="true"><BotIcon /></span>
                      )}
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex flex-wrap items-baseline gap-x-3">
                          {/* Client names come from the client itself: plain text only. */}
                          <span className="font-medium">{c.name ?? "Unnamed client"}</span>
                          <span className="ml-auto" style={{ color: "var(--faint)", fontSize: 12.5 }}>Allowed {ago(c.createdAt)}</span>
                        </div>
                        <span className="mono truncate" style={{ color: "var(--faint)", fontSize: 12, marginTop: -6 }}>{c.uri ?? c.clientId}</span>
                        <span className="flex flex-wrap gap-1.5">
                          {c.scopes.map((s) => (
                            <span key={s} className={s.endsWith(":write") || s.endsWith(":organize") ? "chip hot" : "chip"} title={SCOPE_DESCRIPTIONS[s as keyof typeof SCOPE_DESCRIPTIONS]}>{s}</span>
                          ))}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="nc dashed flex flex-col gap-1.5 p-5">
                  <span className="disp" style={{ fontSize: 18, fontWeight: 500 }}>No AI client has connected yet</span>
                  <span style={{ color: "var(--muted)" }}>Add the connector above. When you allow it, it shows up here.</span>
                </div>
              )}
            </section>
          </div>

          {/* Aside: what it can do --------------------------------------------- */}
          <aside aria-label="What your AI can do" className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
            <section className="card flex flex-col gap-3.5 p-5" aria-labelledby="can-h">
              <span className="flex items-center">
                <ProviderLogo name="claude" size={42} />
                <ProviderLogo name="chatgpt" size={42} className="-ml-3" />
                <Chip className="ml-auto">Any MCP client</Chip>
              </span>
              <h2 id="can-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>What your AI can do</h2>
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {Object.entries(SCOPE_DESCRIPTIONS).map(([scope, desc]) => (
                  <li key={scope} className="flex gap-2.5">
                    <span className="grid flex-none place-items-center" style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--green-soft)", color: "var(--green-tx)" }}>
                      <CheckIcon style={{ width: 13, height: 13 }} strokeWidth={2.4} aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span style={{ fontSize: 13.5 }}>{desc}</span>
                      <span className="mono" style={{ fontSize: 11.5, color: "var(--faint)" }}>{scope}</span>
                    </span>
                  </li>
                ))}
                <li className="flex gap-2.5" style={{ color: "var(--muted)", fontSize: 13.5 }}>
                  <span className="grid flex-none place-items-center" style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--card2)" }}>
                    <XIcon style={{ width: 13, height: 13 }} strokeWidth={2.4} aria-hidden="true" />
                  </span>
                  It can never see credentials, change members or permissions, or approve its own proposals.{" "}
                  Only the content calendar changes without your approval, and each change there can be undone.
                </li>
              </ul>
            </section>
            <section className="card flex flex-col gap-4 p-5" aria-labelledby="flow-h">
              <h2 id="flow-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>How it works</h2>
              <Steps>
                <Step n={1} tone="conn" title="It acts as you">Same organizations and roles as you, limited by each organization’s AI access.</Step>
                <Step n={2} tone="rule" title="It proposes a change set">Assignments, rules, products and dashboards, all in one proposal.</Step>
                <Step n={3} tone="hot" title="You approve in Review">
                  Nothing changes until you do. <Link className="lnk" href="/review">Open Review</Link>
                </Step>
              </Steps>
            </section>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function ClientStep({ logo, name, detail, last, children }: { logo: string | null; name: string; detail: string; last?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-3.5 py-3.5" style={{ borderBottom: last ? undefined : "1px solid var(--line)" }}>
      {logo ? (
        <ProviderLogo name={logo} size={36} />
      ) : (
        <span className="ri" style={{ width: 36, height: 36, borderRadius: "50%" }} aria-hidden="true"><TerminalIcon /></span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold">{name}</span>
          <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{detail}</span>
        </span>
        <div style={{ color: "var(--muted)", fontSize: 13.5 }}>{children}</div>
      </div>
    </li>
  );
}
