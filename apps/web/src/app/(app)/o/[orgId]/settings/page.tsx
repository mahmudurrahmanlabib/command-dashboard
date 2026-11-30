import { notFound } from "next/navigation";
import { getBusinessProfile, getPeopleAndAccess, listPeople } from "@command/core";
import { EditBusinessButton } from "@/components/business/business-forms";
import { MembersCard } from "@/components/admin/people";
import { Crumbs, PageBody, PageHeader, SectionHead, Stat } from "@/components/cmd/primitives";
import { LogoButton } from "@/components/logo-editor";
import { OrgScope } from "@/components/shell/org-scope";
import { OrgTabs } from "@/components/shell/org-tabs";
import { PersonalMark } from "@/components/shell/personal-mark";
import { TopBar } from "@/components/shell/top-bar";
import { iconSearchEnabled } from "@/lib/icon-search";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Organization settings" };

const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", editor: "Editor", member: "Member", viewer: "Viewer" };

function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="lbl">{label}</span>
      <span className="truncate" style={{ color: value ? "var(--text)" : "var(--faint)" }}>{value || "Not set"}</span>
    </div>
  );
}

/** An organization's settings: its details, and who's in it (the one place its members and name are managed). */
export default async function OrgSettingsPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const { ctx, db, orgs } = await getShellData();
  const org = orgs.find((o) => o.id === orgId);
  if (!org) notFound();

  // Personal spaces have no members to manage and keep their name.
  const canManageMembers = !org.personal && ctx.can("member:manage", orgId);
  const canRename = !org.personal && ctx.can("org:update", orgId);
  const canEditProfile = ctx.can("org:update", orgId);
  const [access, profile, people] = await Promise.all([
    org.personal ? Promise.resolve(null) : getPeopleAndAccess(db, ctx),
    getBusinessProfile(db, ctx, orgId),
    canManageMembers ? listPeople(db, ctx) : Promise.resolve([]),
  ]);
  const members = access?.organizations.find((o) => o.organizationId === orgId) ?? null;
  const addable = people.filter((p) => !p.blocked).map((p) => ({ userId: p.userId, name: p.name, username: p.username }));

  return (
    <>
      <OrgScope orgId={orgId} />
      <TopBar>
        <Crumbs items={[{ label: "Organizations", href: "/organizations" }, { label: org.personal ? "Personal" : org.name, href: `/o/${orgId}` }, { label: "Settings" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            {members && <Stat value={members.members.length} label={members.members.length === 1 ? "Member" : "Members"} />}
            <Stat value={ROLE_LABEL[org.role] ?? org.role} label="Your role" />
          </>
        }
      >
        <LogoButton
          target={{ kind: "organization", id: orgId }}
          name={org.name}
          logo={org.logo}
          canEdit={ctx.can("org:update", orgId)}
          iconSearch={iconSearchEnabled()}
          size={60}
          placeholder={org.personal ? <PersonalMark size={60} /> : undefined}
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="disp m-0 truncate" style={{ fontSize: 28, fontWeight: 600, lineHeight: 1.1 }}>{org.personal ? "Personal" : org.name}</h1>
          <span className="text-[13px]" style={{ color: "var(--muted)" }}>{org.personal ? "Your own space. Only you can see it." : `/${org.slug}`}</span>
        </div>
      </PageHeader>

      <PageBody>
        <OrgTabs org={org} active="settings" />

        <section aria-labelledby="sec-details" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="sec-details">Details</SectionHead>
            <span className="ml-auto flex flex-wrap gap-2">
              {canEditProfile && <EditBusinessButton organizationId={orgId} name={org.name} profile={profile} />}
            </span>
          </div>
          <div className="card grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Currency" value={profile.currency ? `${profile.currency} (used for money everywhere)` : null} />
            <Fact label="Website" value={profile.website} />
            <Fact label="Stage" value={profile.stage} />
            <Fact label="Time zone" value={profile.timeZone} />
            <div className="sm:col-span-2 lg:col-span-4">
              <Fact label="What it does" value={profile.description} />
            </div>
          </div>
        </section>

        {members && <MembersCard org={members} addable={canManageMembers ? addable : undefined} canRename={canRename} canReturn={ctx.principal.isInstanceAdmin} />}
      </PageBody>
    </>
  );
}
