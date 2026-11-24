import Link from "next/link";
import { ChangePasswordButton, EditProfileButton } from "@/components/admin/manage";
import { headers } from "next/headers";
import { ArrowLeftIcon, ShieldCheckIcon, UserRoundIcon } from "lucide-react";
import { PersonAvatar, roleLabel } from "@/components/admin/people";
import { Chip, Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { EntityLogo } from "@/components/logo";
import { SessionsList, type SessionRow } from "@/components/sessions-list";
import { TopBar } from "@/components/shell/top-bar";
import { TwoFactorSetup } from "@/components/two-factor-setup";
import { auth } from "@/lib/auth";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Account" };

export default async function AccountPage() {
  const { session, ctx, orgs } = await getShellData();
  const user = session.user as typeof session.user & { username?: string | null; twoFactorEnabled?: boolean | null; twoFactorRequired?: boolean | null };
  const sessions = ((await auth.api.listSessions({ headers: await headers() })) ?? []) as SessionRow[];
  const email = user.email.endsWith("@users.command.invalid") ? null : user.email;
  const twoFactorOn = Boolean(user.twoFactorEnabled);

  return (
    <>
      <TopBar>
        <Crumbs items={[{ label: "Settings", href: "/settings" }, { label: "Account" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={twoFactorOn ? "On" : "Off"} badge={user.twoFactorRequired ? "required" : "optional"} tone={twoFactorOn ? "ok" : user.twoFactorRequired ? "warn" : "default"} label="Two-factor" />
            <Stat value={sessions.length} badge="signed in" label={sessions.length === 1 ? "Session" : "Sessions"} />
            <Stat value={orgs.length} badge={ctx.principal.isInstanceAdmin ? "instance admin" : undefined} label={orgs.length === 1 ? "Organization" : "Organizations"} />
          </>
        }
      >
        <Link className="cbtn" href="/settings" aria-label="Back to Settings"><ArrowLeftIcon className="i" aria-hidden="true" /></Link>
        <PageTitle>Account</PageTitle>
      </PageHeader>

      <PageBody>
        <div className="g12">
          <section aria-labelledby="profile-h" className="flex flex-col gap-4" style={{ gridColumn: "span 6" }}>
            <SectionHead id="profile-h" className="self-start">Profile</SectionHead>
            <div className="card flex flex-1 flex-col gap-4 p-5 sm:p-6">
              <div className="flex items-center gap-3.5">
                <PersonAvatar name={user.name} size={52} />
                <div className="flex min-w-0 flex-col">
                  <span className="disp truncate" style={{ fontSize: 22, fontWeight: 500 }}>{user.name}</span>
                  <span className="mono" style={{ color: "var(--faint)" }}>{user.username}</span>
                </div>
                {ctx.principal.isInstanceAdmin && <Chip tone="hot" className="ml-auto">Instance admin</Chip>}
              </div>
              <dl className="dl" style={{ gridTemplateColumns: "minmax(96px, 160px) minmax(0, 1fr)" }}>
                <dt>Username</dt>
                <dd className="mono" style={{ fontSize: 13 }}>{user.username}</dd>
                <dt>Email</dt>
                <dd style={{ color: email ? undefined : "var(--faint)" }}>{email ?? "Not set"}</dd>
                <dt>Organizations</dt>
                <dd>
                  <span className="flex flex-wrap gap-1.5">
                    {orgs.map((o) => (
                      <Link key={o.id} href={`/o/${o.id}`} className="chip" style={{ paddingLeft: 3 }}>
                        <EntityLogo name={o.name} logo={o.logo} size={20} />
                        {o.name} · {roleLabel(o.role)}
                      </Link>
                    ))}
                    {orgs.length === 0 && <span style={{ color: "var(--faint)" }}>None yet</span>}
                  </span>
                </dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2">
                <EditProfileButton name={user.name} email={email} />
                <ChangePasswordButton />
              </div>
              <p className="m-0 flex gap-2.5" style={{ color: "var(--muted)", fontSize: 13 }}>
                <UserRoundIcon className="i flex-none" style={{ width: 16, height: 16, marginTop: 1 }} aria-hidden="true" />
                <span>
                  Changes here stick, even if <span className="mono" style={{ color: "var(--text)" }}>command.yaml</span> says otherwise. Owners and admins manage your organizations.
                </span>
              </p>
            </div>
          </section>

          <section id="two-factor" aria-labelledby="tf-h" className="flex scroll-mt-6 flex-col gap-4" style={{ gridColumn: "span 6" }}>
            <SectionHead id="tf-h" className="self-start">Two-factor</SectionHead>
            <div className="card flex flex-1 flex-col gap-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-3">
                <span className="tile" style={{ background: "var(--violet-soft)", color: "var(--violet-tx)" }} aria-hidden="true">
                  <ShieldCheckIcon />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="disp" style={{ fontSize: 19, fontWeight: 500 }}>Authenticator app</span>
                  <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{user.twoFactorRequired ? "Required by your command.yaml entry" : "Optional for your account"}</span>
                </span>
                <span className="ml-auto">{twoFactorOn ? <Chip tone="ok">On</Chip> : <Chip tone={user.twoFactorRequired ? "warn" : "default"}>Off</Chip>}</span>
              </div>
              <div className="max-w-[440px]">
                <TwoFactorSetup enabled={twoFactorOn} required={Boolean(user.twoFactorRequired)} />
              </div>
            </div>
          </section>
        </div>

        <section id="sessions" aria-labelledby="sessions-h" className="flex scroll-mt-6 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionHead id="sessions-h" count={sessions.length}>Sessions</SectionHead>
            <span style={{ color: "var(--muted)", fontSize: 13 }}>Devices and apps signed in as you. Sign out any you don’t recognize.</span>
          </div>
          <SessionsList currentSessionId={session.session.id} initial={sessions} />
        </section>
      </PageBody>
    </>
  );
}
