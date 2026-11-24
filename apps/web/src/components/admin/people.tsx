/**
 * Member lists for Settings → People and access. People come from
 * command.yaml or are managed in Command (ADR-0012); the controls are shown
 * only to people core lets manage them.
 */
import type { OrgPeopleView, OrgRole, PersonRow, PersonView, RemovedPersonView } from "@command/core";
import { AddMemberButton, EditOrganizationButton, MemberControls, PersonMenu } from "@/components/admin/manage";
import { Chip } from "@/components/cmd/primitives";
import { EntityLogo } from "@/components/logo";

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  );
}

const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", editor: "Editor", member: "Member", viewer: "Viewer" };
export const roleLabel = (role: string) => ROLE_LABEL[role] ?? role;

export function PersonAvatar({ name, size = 38, dashed }: { name: string; size?: number; dashed?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="grid flex-none place-items-center"
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: dashed ? "transparent" : "var(--card2)",
        border: dashed ? "1px dashed var(--line2)" : undefined,
        fontWeight: 600,
        fontSize: Math.round(size * 0.34),
      }}
    >
      {initials(name)}
    </span>
  );
}

function TwoFactorChip({ person }: { person: PersonView }) {
  if (person.twoFactorEnabled) return <Chip tone="ok">2FA on</Chip>;
  if (person.twoFactorRequired) return <Chip tone="warn">2FA required · not set up</Chip>;
  return <Chip>2FA off</Chip>;
}

const BLOCKED_TEXT: Record<NonNullable<PersonView["blocked"]>, string> = {
  disabled: "Disabled in command.yaml · signed out",
  removed: "Removed from command.yaml · signed out",
  other: "Blocked · signed out",
};

type Manage = { orgId: string; viewerIsOwner: boolean };

function MemberRow({ person, last, manage }: { person: PersonView; last: boolean; manage?: Manage }) {
  const blocked = person.blocked;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3" style={{ borderBottom: last ? undefined : "1px solid var(--line)", opacity: blocked ? 0.7 : 1 }}>
      <PersonAvatar name={person.name} dashed={Boolean(blocked)} />
      <span className="flex min-w-[120px] flex-1 flex-col">
        <span className="flex items-center gap-2 font-medium">
          {person.name}
          {person.isYou && <Chip size="xs">You</Chip>}
        </span>
        {blocked ? (
          <span style={{ color: "var(--faint)", fontSize: 12 }}>{BLOCKED_TEXT[blocked]}</span>
        ) : (
          <span className="mono" style={{ color: "var(--faint)", fontSize: 12 }}>
            {person.username ?? "no username"}
            {person.instanceAdmin && <span style={{ fontFamily: "var(--font-sans)" }}> · instance admin</span>}
          </span>
        )}
      </span>
      <span className="ml-auto flex flex-wrap justify-end gap-1.5">
        {blocked ? (
          <Chip tone="bad">Blocked</Chip>
        ) : (
          <>
            <TwoFactorChip person={person} />
            {manage ? (
              <MemberControls orgId={manage.orgId} userId={person.userId} name={person.name} role={person.role} viewerIsOwner={manage.viewerIsOwner} />
            ) : (
              <Chip>{roleLabel(person.role)}</Chip>
            )}
          </>
        )}
      </span>
    </li>
  );
}

/**
 * "weDevs members", one row per person. With `addable` (the viewer manages
 * members) it gets role pickers, remove buttons and "Add member".
 */
export function MembersCard({ org, addable, canRename, canReturn }: { org: OrgPeopleView; addable?: { userId: string; name: string; username: string | null }[]; canRename?: boolean; canReturn?: boolean }) {
  const id = `members-${org.organizationId}`;
  const manage = addable ? { orgId: org.organizationId, viewerIsOwner: org.viewerRole === "owner" } : undefined;
  const inCommand = org.inCommand.created || org.inCommand.details || org.inCommand.members;
  return (
    <section className="card flex flex-col gap-1.5 p-5 sm:p-6" aria-labelledby={id}>
      <div className="flex items-center gap-2.5 pb-1">
        <EntityLogo name={org.name} logo={org.logo} size={30} />
        <h3 id={id} className="disp m-0 min-w-0" style={{ fontSize: 20, fontWeight: 500, lineHeight: 1.2 }}>
          {org.name} members
        </h3>
        <Chip className="ml-auto" tone={inCommand ? "hot" : "default"}>{inCommand ? "Managed in Command" : manage ? "From command.yaml" : "Read-only"}</Chip>
      </div>
      {(manage || canRename) && (
        <div className="flex flex-wrap gap-2 pb-1">
          {manage && <AddMemberButton orgId={org.organizationId} orgName={org.name} viewerIsOwner={manage.viewerIsOwner} people={addable!.filter((p) => !org.members.some((m) => m.userId === p.userId))} />}
          {canRename && <EditOrganizationButton org={{ id: org.organizationId, name: org.name, slug: org.slug }} canReturn={canReturn && inCommand} size="sm" />}
        </div>
      )}
      {org.members.length ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {org.members.map((m, i) => (
            <MemberRow key={m.userId} person={m} last={i === org.members.length - 1} manage={m.blocked ? undefined : manage} />
          ))}
        </ul>
      ) : (
        <p className="m-0 py-3" style={{ color: "var(--muted)" }}>Nobody is a member yet.</p>
      )}
    </section>
  );
}

/** People who were in command.yaml before and aren't anymore. Instance admins only. */
export function RemovedCard({ people }: { people: RemovedPersonView[] }) {
  if (!people.length) return null;
  return (
    <section className="card flex flex-col gap-1.5 p-5 sm:p-6" aria-labelledby="removed-h">
      <div className="flex items-center gap-2.5 pb-1">
        <h3 id="removed-h" className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>No longer in command.yaml</h3>
        <Chip className="ml-auto">{people.length}</Chip>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {people.map((p, i) => (
          <li key={p.userId} className="flex items-center gap-3 py-3" style={{ borderBottom: i === people.length - 1 ? undefined : "1px solid var(--line)", opacity: 0.7 }}>
            <PersonAvatar name={p.name} dashed />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">{p.name}</span>
              <span style={{ color: "var(--faint)", fontSize: 12 }}>
                {p.username && <span className="mono">{p.username} · </span>}Removed from command.yaml · signed out
              </span>
            </span>
            <Chip tone="bad">Blocked</Chip>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everyone on the instance, with what an instance admin can do to each. */
export function EveryoneCard({ people }: { people: PersonRow[] }) {
  return (
    <section className="card flex flex-col gap-1.5 p-5 sm:p-6" aria-labelledby="everyone-h">
      <div className="flex items-center gap-2.5 pb-1">
        <h3 id="everyone-h" className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>Everyone</h3>
        <Chip className="ml-auto">{people.length}</Chip>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {people.map((p, i) => {
          const where = p.inCommand.created ? "Added in Command" : p.inCommand.profile || p.inCommand.access ? "Changed in Command" : "From command.yaml";
          return (
            <li key={p.userId} className="flex items-center gap-3 py-3" style={{ borderBottom: i === people.length - 1 ? undefined : "1px solid var(--line)", opacity: p.blocked ? 0.7 : 1 }}>
              <PersonAvatar name={p.name} dashed={p.blocked} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 font-medium">
                  <span className="truncate">{p.name}</span>
                  {p.isYou && <Chip size="xs">You</Chip>}
                </span>
                <span className="truncate" style={{ color: "var(--faint)", fontSize: 12 }}>
                  {p.username && <span className="mono">{p.username} · </span>}
                  {p.instanceAdmin && "instance admin · "}
                  {where}
                </span>
              </span>
              {p.blocked && <Chip tone="bad">Blocked</Chip>}
              <PersonMenu person={p} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export type { OrgRole };
