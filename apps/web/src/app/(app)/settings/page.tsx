import Link from "next/link";
import { MonitorSmartphoneIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import { FEATURES, getPeopleAndAccess, listOwnSessions, listPeople } from "@command/core";
import { FeatureSwitches } from "@/components/features/feature-switches";
import { AddPersonButton, NewOrganizationButton } from "@/components/admin/manage";
import { ConfigStatusChip, ConfigYaml } from "@/components/admin/config-yaml";
import { EveryoneCard, PersonAvatar, RemovedCard } from "@/components/admin/people";
import { AI_ACCESS_LABEL, describeDevice } from "@/components/admin/labels";
import { Chip, Crumbs, NotchArrow, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { CopyField } from "@/components/copy-field";
import { EntityLogo } from "@/components/logo";
import type { SessionRow } from "@/components/sessions-list";
import { TopBar } from "@/components/shell/top-bar";
import { configStatus } from "@/lib/config-status";
import { env } from "@/lib/env";
import { getShellData } from "@/lib/shell-data";
import { connectedClients } from "./ai-clients";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { ctx, db, session, orgs, features } = await getShellData();
  const [people, everyone_, clients, sessions] = await Promise.all([
    getPeopleAndAccess(db, ctx),
    listPeople(db, ctx),
    connectedClients(db, ctx.principal.userId),
    listOwnSessions(db, ctx) as Promise<SessionRow[]>,
  ]);
  const user = session.user as typeof session.user & { username?: string | null; twoFactorEnabled?: boolean | null; twoFactorRequired?: boolean | null };
  const twoFactorOn = Boolean(user.twoFactorEnabled);
  const thisDevice = describeDevice(sessions.find((s) => s.id === session.session.id)?.userAgent ?? session.session.userAgent);

  // Everyone the viewer can see, once, whichever organizations they're in.
  const everyone = new Map(people.organizations.flatMap((o) => o.members.map((m) => [m.userId, m] as const)));
  const active = [...everyone.values()].filter((m) => !m.blocked);
  const withTwoFactor = active.filter((m) => m.twoFactorEnabled).length;

  // Apply status only for people core lets see the config; details only for instance admins.
  const status = people.configAccess === "none" ? undefined : configStatus();
  const full = people.configAccess === "full";
  const admin = ctx.principal.isInstanceAdmin;
  const teams = people.organizations.filter((o) => !o.personal);

  return (
    <>
      <TopBar>
        <Crumbs items={[{ label: "Admin" }, { label: "Settings" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={active.length} badge={`${withTwoFactor} with 2FA`} tone={withTwoFactor === active.length ? "ok" : "default"} label="People" />
            <Stat value={orgs.length} badge="command.yaml" label={orgs.length === 1 ? "Organization" : "Organizations"} />
            <Stat value={clients.length} badge="connected" tone={clients.length ? "hot" : "default"} label={clients.length === 1 ? "AI client" : "AI clients"} />
          </>
        }
      >
        <PageTitle>Settings</PageTitle>
      </PageHeader>

      <PageBody>
        {/* Features ------------------------------------------------------------- */}
        <section aria-labelledby="feat-h" id="features" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionHead id="feat-h">Features</SectionHead>
            <span style={{ color: "var(--muted)", fontSize: 13 }}>What you see in Command. Only for you; switching one off only hides it</span>
          </div>
          <div className="card p-4 sm:p-5">
            <FeatureSwitches options={FEATURES.map((f) => ({ ...f }))} initial={features.features} defaults={features.defaults} mode="settings" />
          </div>
        </section>

        {/* Account and security ------------------------------------------------ */}
        <section aria-labelledby="acct-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionHead id="acct-h">Account and security</SectionHead>
            <span style={{ color: "var(--muted)", fontSize: 13 }}>Only you see this</span>
          </div>
          <div className="g12">
            <Link href="/settings/account" className="nc flex min-h-[156px] flex-col gap-[22px] p-[18px]" style={{ gridColumn: "span 4" }} aria-label={`Your account: ${user.name}`}>
              <NotchArrow />
              <PersonAvatar name={user.name} size={44} />
              <span className="mt-auto flex min-w-0 flex-col gap-0.5">
                <span className="disp truncate" style={{ fontSize: 18, fontWeight: 500 }}>{user.name}</span>
                <span className="mono truncate" style={{ color: "var(--faint)" }}>
                  {user.username}
                  {ctx.principal.isInstanceAdmin && <span style={{ fontFamily: "var(--font-sans)" }}> · instance admin</span>}
                </span>
              </span>
            </Link>
            <Link href="/settings/account#two-factor" className="nc flex min-h-[156px] flex-col gap-[22px] p-[18px]" style={{ gridColumn: "span 4" }} aria-label={`Two-factor: ${twoFactorOn ? "on" : "off"}`}>
              <NotchArrow />
              <span className="tile" style={{ width: 44, height: 44, background: "var(--violet-soft)", color: "var(--violet-tx)" }} aria-hidden="true"><ShieldCheckIcon /></span>
              <span className="mt-auto flex min-w-0 flex-col gap-1">
                <span className="flex items-center gap-2">
                  <span className="disp" style={{ fontSize: 18, fontWeight: 500 }}>Two-factor</span>
                  {twoFactorOn ? <Chip tone="ok" size="xs">On</Chip> : <Chip tone={user.twoFactorRequired ? "warn" : "default"} size="xs">Off</Chip>}
                </span>
                <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{user.twoFactorRequired ? "Required by command.yaml" : twoFactorOn ? "Authenticator app and backup codes" : "Optional. Add an authenticator app"}</span>
              </span>
            </Link>
            <Link href="/settings/account#sessions" className="nc flex min-h-[156px] flex-col gap-[22px] p-[18px]" style={{ gridColumn: "span 4" }} aria-label={`Sessions: ${sessions.length} signed in`}>
              <NotchArrow />
              <span className="tile" style={{ width: 44, height: 44, background: "var(--blue-soft)", color: "var(--blue-tx)" }} aria-hidden="true"><MonitorSmartphoneIcon /></span>
              <span className="mt-auto flex min-w-0 flex-col gap-1">
                <span className="disp" style={{ fontSize: 18, fontWeight: 500 }}>{sessions.length} {sessions.length === 1 ? "session" : "sessions"}</span>
                <span className="truncate" style={{ color: "var(--faint)", fontSize: 12.5 }}>This device: {thisDevice.label}</span>
              </span>
            </Link>
          </div>
        </section>

        {/* Connect your AI ------------------------------------------------------ */}
        <section aria-labelledby="ai-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionHead id="ai-h" count={clients.length || undefined}>Connect your AI</SectionHead>
            <span style={{ color: "var(--muted)", fontSize: 13 }}>It proposes, you approve in Review. The content calendar it can change directly</span>
          </div>
          <div className="g12">
            <article className="nc flex flex-col gap-3.5 p-5 pr-[84px] max-md:pr-5" style={{ gridColumn: "span 7" }} aria-labelledby="ai-card-h">
              <NotchArrow href="/settings/ai" label="Open Connect your AI" />
              <span className="flex items-center">
                <ProviderLogo name="claude" size={42} />
                <ProviderLogo name="chatgpt" size={42} className="-ml-3" />
                <Chip className="ml-3">Any MCP client</Chip>
              </span>
              <h3 id="ai-card-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Add Command to Claude, ChatGPT or any MCP client</h3>
              <p className="m-0" style={{ color: "var(--muted)" }}>It reads your catalog as you, with your permissions, and proposes how to organize it. Nothing changes until you approve.</p>
              {env.mcpEnabled ? (
                <CopyField value={env.mcpResource} label="Copy URL" />
              ) : (
                <p className="m-0" style={{ color: "var(--amber-tx)", fontSize: 13 }}>The MCP server is turned off on this instance (COMMAND_MCP_ENABLED=false).</p>
              )}
              <span style={{ color: "var(--faint)", fontSize: 12.5 }}>
                {clients.length ? `${clients.length} AI client${clients.length === 1 ? "" : "s"} connected as you` : "No AI client has connected yet"}
              </span>
            </article>
            <article className="nc flex flex-col gap-3 p-5" style={{ gridColumn: "span 5" }} aria-labelledby="access-card-h">
              <NotchArrow href="/settings/ai#access" label="Change AI access" />
              <h3 id="access-card-h" className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>AI access</h3>
              <span style={{ color: "var(--muted)", fontSize: 13 }}>What assistants may do in each organization</span>
              <ul className="m-0 flex list-none flex-col p-0">
                {orgs.map((o, i) => (
                  <li key={o.id} className="flex items-center gap-2.5 py-2.5" style={{ borderBottom: i === orgs.length - 1 ? undefined : "1px solid var(--line)" }}>
                    <EntityLogo name={o.name} logo={o.logo} size={26} />
                    <span className="min-w-0 flex-1 truncate font-medium">{o.name}</span>
                    <Chip tone={o.aiAccess === "read_write" ? "ok" : o.aiAccess === "off" ? "bad" : "default"}>{AI_ACCESS_LABEL[o.aiAccess] ?? o.aiAccess}</Chip>
                  </li>
                ))}
                {orgs.length === 0 && <li style={{ color: "var(--muted)" }}>You’re not in any organization yet.</li>}
              </ul>
            </article>
          </div>
        </section>

        {/* People and access ---------------------------------------------------- */}
        <section aria-labelledby="people-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionHead id="people-h" count={active.length}>People and access</SectionHead>
            <span style={{ color: "var(--muted)", fontSize: 13 }}>Manage here or in command.yaml. Changes made here stick.</span>
            {admin && (
              <span className="flex flex-wrap gap-2 sm:ml-auto">
                <AddPersonButton />
                <NewOrganizationButton />
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-start gap-4">
            {people.config && (
              <section aria-labelledby="yaml-h" className="card flex min-w-0 flex-[3_1_520px] flex-col gap-3.5 p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 id="yaml-h" className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>command.yaml</h3>
                  <Chip>Edit, then restart Command</Chip>
                  <span className="sm:ml-auto">
                    <ConfigStatusChip status={status} lastAppliedAt={people.lastAppliedAt} />
                  </span>
                </div>
                {status?.state === "invalid" &&
                  (full ? (
                    <div role="alert" className="flex flex-col gap-1.5 rounded-[14px] p-3.5" style={{ background: "var(--red-soft)", color: "var(--red-tx)" }}>
                      <span className="flex items-center gap-2 font-semibold"><TriangleAlertIcon className="i" aria-hidden="true" />The last edit wasn’t applied. The settings below are still in effect.</span>
                      <pre className="mono m-0 whitespace-pre-wrap" style={{ fontSize: 12 }}>{status.message}</pre>
                    </div>
                  ) : (
                    <p role="alert" className="m-0" style={{ color: "var(--red-tx)", fontSize: 13 }}>The last edit wasn’t applied, so the settings below are still in effect. Whoever runs Command can see why in the server log.</p>
                  ))}
                {status?.state === "applied" && full && status.result.warnings.length > 0 && (
                  <ul className="m-0 flex list-none flex-col gap-1.5 rounded-[14px] p-3.5" style={{ background: "var(--amber-soft)", color: "var(--amber-tx)", fontSize: 13 }}>
                    {status.result.warnings.map((w) => (
                      <li key={w} className="flex gap-2"><TriangleAlertIcon className="i mt-px flex-none" style={{ width: 15, height: 15 }} aria-hidden="true" />{w}</li>
                    ))}
                  </ul>
                )}
                <ConfigYaml config={people.config} scoped={!full} label="Effective command.yaml, without secrets" />
                <p className="m-0" style={{ color: "var(--muted)", fontSize: 13 }}>
                  What’s in effect now. Passwords, password hashes and credentials are never shown, and values read from the environment stay there.
                  {full && status && "file" in status && (
                    <> File: <span className="mono" style={{ color: "var(--text)", overflowWrap: "anywhere" }}>{status.file}</span></>
                  )}
                </p>
              </section>
            )}
            <div className={people.config ? "flex min-w-0 flex-[2_1_360px] flex-col gap-4" : "flex min-w-0 flex-1 flex-col gap-4"}>
              <div className={people.config ? "flex flex-col gap-4" : "grid gap-4"} style={people.config ? undefined : { gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 380px), 1fr))" }}>
                {admin && <EveryoneCard people={everyone_} />}
                {teams.length > 0 && (
                  <section className="card flex flex-col gap-1.5 p-5 sm:p-6" aria-labelledby="orgs-h">
                    <h3 id="orgs-h" className="disp m-0 pb-1" style={{ fontSize: 20, fontWeight: 500 }}>Organizations</h3>
                    <p className="m-0 pb-1" style={{ color: "var(--muted)", fontSize: 13 }}>Each organization’s members, name and details are on its own Settings tab.</p>
                    <ul className="m-0 flex list-none flex-col p-0">
                      {teams.map((o, i) => {
                        const inCommand = o.inCommand.created || o.inCommand.details || o.inCommand.members;
                        return (
                          <li key={o.organizationId} className="flex items-center gap-3 py-2.5" style={i ? { borderTop: "1px solid var(--line)" } : undefined}>
                            <EntityLogo name={o.name} logo={o.logo} size={30} />
                            <Link href={`/o/${o.organizationId}/settings`} className="min-w-0 flex-1 truncate font-medium hover:underline">{o.name}</Link>
                            <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{o.members.length} member{o.members.length === 1 ? "" : "s"}</span>
                            <Chip size="xs" tone={inCommand ? "hot" : "default"}>{inCommand ? "Managed in Command" : "From command.yaml"}</Chip>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
                <RemovedCard people={people.removed} />
              </div>
              <p className="m-0 px-1" style={{ color: "var(--muted)", fontSize: 13 }}>
                Whatever you change here sticks: <span className="mono" style={{ color: "var(--text)" }}>command.yaml</span> stops managing that part, and its apply lists what it skipped. Use “Let command.yaml manage” to hand it back. Blocking someone signs them out right away. Their history stays.
              </p>
            </div>
          </div>
        </section>
      </PageBody>
    </>
  );
}
