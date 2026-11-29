"use client";
/**
 * Editing people, organizations, members and connections in Command
 * (ADR-0012). Every control calls a server action; core decides who may.
 * Changes made here stick: command.yaml stops overwriting them.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { BanIcon, KeyRoundIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon, UserPlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import {
  addMemberAction,
  changePasswordAction,
  createOrganizationAction,
  createPersonAction,
  removeMemberAction,
  returnOrganizationToConfigAction,
  returnPersonToConfigAction,
  setMemberRoleAction,
  setPersonBlockedAction,
  setPersonPasswordAction,
  updateOrganizationAction,
  updatePersonAction,
  updateProfileAction,
} from "@/app/admin-actions";
import { Actions, Field, Frame } from "@/components/forms/org-forms";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

function useRun() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return {
    pending,
    run: (fn: () => Promise<Result>, done?: (data: unknown) => void) =>
      start(async () => {
        const res = await fn();
        if (!res.ok) return void toast.error(res.error);
        done?.(res.data);
        router.refresh();
      }),
  };
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const on = (fd: FormData, k: string) => fd.get(k) === "on";

const ROLES = [
  { id: "owner", label: "Owner" },
  { id: "admin", label: "Admin" },
  { id: "editor", label: "Editor" },
  { id: "member", label: "Member" },
  { id: "viewer", label: "Viewer" },
] as const;
type Role = (typeof ROLES)[number]["id"];

function Check({ name, label, hint, defaultChecked }: { name: string; label: string; hint: string; defaultChecked?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[14px] p-3" style={{ background: "var(--card2)" }}>
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-1 size-4 accent-[var(--orange)]" />
      <span className="flex flex-col">
        <span className="font-medium">{label}</span>
        <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{hint}</span>
      </span>
    </label>
  );
}

/** "Changes here stick" — said once in every form that writes what command.yaml could also set. */
function SticksNote() {
  return (
    <p className="m-0" style={{ color: "var(--faint)", fontSize: 12.5 }}>
      Saved in Command. From now on command.yaml won’t overwrite this.
    </p>
  );
}

/* -------------------------------------------------------------------------- */
/* Your own profile                                                           */
/* -------------------------------------------------------------------------- */

export function EditProfileButton({ name, email }: { name: string; email: string | null }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill" onClick={() => setOpen(true)}><PencilIcon aria-hidden="true" />Edit profile</button>
      <Frame title="Edit profile" description="Your name as everyone in Command sees it, and your email.">
        <form
          className="flex flex-col gap-4"
          action={(fd) => run(() => updateProfileAction({ name: str(fd, "name"), email: str(fd, "email") }), () => { setOpen(false); toast.success("Profile saved"); })}
        >
          <Field id="pf-name" label="Name"><input id="pf-name" name="name" className="inp" defaultValue={name} required maxLength={120} autoFocus /></Field>
          <Field id="pf-email" label="Email (optional)"><input id="pf-email" name="email" type="email" className="inp" defaultValue={email ?? ""} maxLength={254} /></Field>
          <SticksNote />
          <Actions pending={pending} label="Save" busy="Saving…" />
        </form>
      </Frame>
    </Dialog>
  );
}

export function ChangePasswordButton() {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill" onClick={() => setOpen(true)}><KeyRoundIcon aria-hidden="true" />Change password</button>
      <Frame title="Change password" description="You stay signed in here. Every other device is signed out.">
        <form
         
          className="flex flex-col gap-4"
          action={(fd) => {
            if (str(fd, "next") !== str(fd, "again")) return void toast.error("The new passwords don’t match");
            run(() => changePasswordAction({ currentPassword: String(fd.get("current") ?? ""), newPassword: String(fd.get("next") ?? "") }), () => { setOpen(false); toast.success("Password changed"); });
          }}
        >
          <Field id="pw-cur" label="Current password"><input id="pw-cur" name="current" type="password" className="inp" required autoComplete="current-password" autoFocus /></Field>
          <Field id="pw-new" label="New password"><input id="pw-new" name="next" type="password" className="inp" required minLength={10} autoComplete="new-password" /></Field>
          <Field id="pw-again" label="New password again"><input id="pw-again" name="again" type="password" className="inp" required minLength={10} autoComplete="new-password" /></Field>
          <SticksNote />
          <Actions pending={pending} label="Change password" busy="Changing…" />
        </form>
      </Frame>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* People (instance admins)                                                   */
/* -------------------------------------------------------------------------- */

export function AddPersonButton() {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill" onClick={() => setOpen(true)}><UserPlusIcon aria-hidden="true" />Add person</button>
      <Frame title="Add a person" description="They sign in with this username and password, and get their own Personal space. Add them to organizations afterwards.">
        <form
         
          className="flex flex-col gap-4"
          action={(fd) =>
            run(
              () =>
                createPersonAction({
                  username: str(fd, "username"),
                  name: str(fd, "name"),
                  email: str(fd, "email"),
                  password: String(fd.get("password") ?? ""),
                  instanceAdmin: on(fd, "admin"),
                  twoFactorRequired: on(fd, "twofa"),
                }),
              () => { setOpen(false); toast.success("Person added"); },
            )
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="np-user" label="Username"><input id="np-user" name="username" className="inp mono" required pattern="[a-z0-9][a-z0-9._\-]{1,39}" title="2–40 lowercase letters, digits, dots, dashes or underscores" autoComplete="off" autoFocus /></Field>
            <Field id="np-name" label="Name"><input id="np-name" name="name" className="inp" required maxLength={120} autoComplete="off" /></Field>
          </div>
          <Field id="np-email" label="Email (optional)"><input id="np-email" name="email" type="email" className="inp" autoComplete="off" /></Field>
          <Field id="np-pw" label="Password"><input id="np-pw" name="password" type="password" className="inp" required minLength={10} autoComplete="new-password" /></Field>
          <Check name="admin" label="Instance admin" hint="Adds people, makes organizations and manages shared connections." />
          <Check name="twofa" label="Require two-factor" hint="They set up an authenticator app before they can use Command." />
          <Actions pending={pending} label="Add person" busy="Adding…" />
        </form>
      </Frame>
    </Dialog>
  );
}

export type ManagedPerson = {
  userId: string;
  name: string;
  username: string | null;
  email: string | null;
  instanceAdmin: boolean;
  twoFactorRequired: boolean;
  blocked: boolean;
  inCommand: { created: boolean; profile: boolean; access: boolean };
  isYou: boolean;
};

/** The "…" menu on a person, for instance admins. */
export function PersonMenu({ person }: { person: ManagedPerson }) {
  const [dialog, setDialog] = useState<null | "edit" | "password" | "block">(null);
  const { pending, run } = useRun();
  const close = (next: boolean) => !next && setDialog(null);
  const managed = person.inCommand.profile || person.inCommand.access || person.inCommand.created;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="cbtn" style={{ width: 34, height: 34 }} aria-label={`Manage ${person.name}`}><MoreHorizontalIcon className="i" aria-hidden="true" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60 rounded-2xl p-2">
          <DropdownMenuItem onSelect={() => setDialog("edit")}><PencilIcon />Edit details</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("password")}><KeyRoundIcon />Set password</DropdownMenuItem>
          {!person.isYou &&
            (person.blocked ? (
              <DropdownMenuItem onSelect={() => run(() => setPersonBlockedAction(person.userId, false), () => toast.success(`${person.name} can sign in again`))}><RotateCcwIcon />Unblock</DropdownMenuItem>
            ) : (
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("block")}><BanIcon />Block…</DropdownMenuItem>
            ))}
          {managed && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => run(() => returnPersonToConfigAction(person.userId), () => toast.success("command.yaml manages them again on its next apply"))}>
                <RotateCcwIcon />Let command.yaml manage
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialog === "edit"} onOpenChange={close}>
        <Frame title={`Edit ${person.name}`} description={person.username ? `Signs in as ${person.username}` : "No username"}>
          <form
            className="flex flex-col gap-4"
            action={(fd) =>
              run(
                () => updatePersonAction(person.userId, { name: str(fd, "name"), email: str(fd, "email"), instanceAdmin: on(fd, "admin"), twoFactorRequired: on(fd, "twofa") }),
                () => { setDialog(null); toast.success("Saved"); },
              )
            }
          >
            <Field id={`ep-name-${person.userId}`} label="Name"><input id={`ep-name-${person.userId}`} name="name" className="inp" defaultValue={person.name} required maxLength={120} /></Field>
            <Field id={`ep-email-${person.userId}`} label="Email (optional)"><input id={`ep-email-${person.userId}`} name="email" type="email" className="inp" defaultValue={person.email ?? ""} /></Field>
            <Check name="admin" label="Instance admin" hint="Adds people, makes organizations and manages shared connections." defaultChecked={person.instanceAdmin} />
            <Check name="twofa" label="Require two-factor" hint="They set up an authenticator app before they can use Command." defaultChecked={person.twoFactorRequired} />
            <SticksNote />
            <Actions pending={pending} label="Save" busy="Saving…" />
          </form>
        </Frame>
      </Dialog>

      <Dialog open={dialog === "password"} onOpenChange={close}>
        <Frame title={`Set a password for ${person.name}`} description={person.isYou ? "Your other devices stay signed in. To sign them out, use Change password in your account." : "They’re signed out everywhere and sign in with the new password."}>
          <form
           
            className="flex flex-col gap-4"
            action={(fd) => run(() => setPersonPasswordAction(person.userId, String(fd.get("password") ?? "")), () => { setDialog(null); toast.success("Password set"); })}
          >
            <Field id={`sp-${person.userId}`} label="New password"><input id={`sp-${person.userId}`} name="password" type="password" className="inp" required minLength={10} autoComplete="new-password" autoFocus /></Field>
            <SticksNote />
            <Actions pending={pending} label="Set password" busy="Saving…" />
          </form>
        </Frame>
      </Dialog>

      <Dialog open={dialog === "block"} onOpenChange={close}>
        <Frame title={`Block ${person.name}?`} description="They’re signed out right away and can’t sign in. Their history stays, and you can unblock them any time.">
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose className="pill" type="button">Cancel</DialogClose>
            <button type="button" className="pill solid" disabled={pending} onClick={() => run(() => setPersonBlockedAction(person.userId, true), () => { setDialog(null); toast.success(`${person.name} is blocked`); })}>
              {pending ? "Blocking…" : "Block"}
            </button>
          </div>
        </Frame>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Organizations                                                              */
/* -------------------------------------------------------------------------- */

const slugify = (v: string) => v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);

function OrganizationForm({ initial, pending, label, busy, onSubmit }: { initial?: { name: string; slug: string }; pending: boolean; label: string; busy: string; onSubmit: (v: { name: string; slug: string }) => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [touched, setTouched] = useState(Boolean(initial));
  return (
    <form className="flex flex-col gap-4" action={() => onSubmit({ name, slug })}>
      <Field id="org-name" label="Name">
        <input id="org-name" className="inp" value={name} required maxLength={120} autoFocus onChange={(e) => { setName(e.target.value); if (!touched) setSlug(slugify(e.target.value)); }} />
      </Field>
      <Field id="org-slug" label="Slug">
        <input id="org-slug" className="inp mono" value={slug} required pattern="[a-z0-9][a-z0-9\-]{0,62}" title="Lowercase letters, digits and dashes" onChange={(e) => { setTouched(true); setSlug(e.target.value); }} />
      </Field>
      <p className="m-0" style={{ color: "var(--faint)", fontSize: 12.5 }}>The slug is how command.yaml refers to it. Changing it doesn’t break links in Command.</p>
      <Actions pending={pending} label={label} busy={busy} />
    </form>
  );
}

export function NewOrganizationButton() {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill" onClick={() => setOpen(true)}><PlusIcon aria-hidden="true" />New organization</button>
      <Frame title="New organization" description="You become its owner. Add members after it’s made.">
        <OrganizationForm
          pending={pending}
          label="Create organization"
          busy="Creating…"
          onSubmit={(v) =>
            run(() => createOrganizationAction(v), (data) => {
              setOpen(false);
              toast.success(`Created ${v.name}`);
              const id = (data as { id?: string } | undefined)?.id;
              if (id) router.push(`/o/${id}`);
            })
          }
        />
      </Frame>
    </Dialog>
  );
}

export function EditOrganizationButton({ org, canReturn, size }: { org: { id: string; name: string; slug: string }; canReturn?: boolean; size?: "sm" }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className={size === "sm" ? "pill sm" : "pill"} onClick={() => setOpen(true)}><PencilIcon aria-hidden="true" />Edit organization</button>
      <Frame title={`Edit ${org.name}`} description="Its name everywhere in Command, and its slug.">
        <OrganizationForm
          initial={{ name: org.name, slug: org.slug }}
          pending={pending}
          label="Save"
          busy="Saving…"
          onSubmit={(v) => run(() => updateOrganizationAction(org.id, v), () => { setOpen(false); toast.success("Saved"); })}
        />
        {canReturn && (
          <button type="button" className="lnk self-start" style={{ fontSize: 13 }} onClick={() => run(() => returnOrganizationToConfigAction(org.id), () => { setOpen(false); toast.success("command.yaml manages it again on its next apply"); })}>
            Let command.yaml manage its name, AI access and members again
          </button>
        )}
      </Frame>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Members                                                                    */
/* -------------------------------------------------------------------------- */

/** Role picker and remove button on a member row. Only owners see "Owner" as a choice. */
export function MemberControls({ orgId, userId, name, role, viewerIsOwner }: { orgId: string; userId: string; name: string; role: Role; viewerIsOwner: boolean }) {
  const { pending, run } = useRun();
  const locked = role === "owner" && !viewerIsOwner;
  return (
    <span className="flex items-center gap-1.5">
      <select
        className="inp"
        style={{ height: 32, padding: "0 10px", fontSize: 13, width: "auto" }}
        aria-label={`Role for ${name}`}
        value={role}
        disabled={pending || locked}
        onChange={(e) => run(() => setMemberRoleAction(orgId, userId, e.target.value as Role), () => toast.success(`${name} is now ${ROLES.find((r) => r.id === e.target.value)?.label}`))}
      >
        {ROLES.filter((r) => viewerIsOwner || r.id !== "owner" || role === "owner").map((r) => (
          <option key={r.id} value={r.id}>{r.label}</option>
        ))}
      </select>
      <button type="button" className="cbtn" style={{ width: 32, height: 32 }} aria-label={`Remove ${name}`} disabled={pending || locked} onClick={() => run(() => removeMemberAction(orgId, userId), () => toast.success(`Removed ${name}`))}>
        <XIcon className="i" aria-hidden="true" />
      </button>
    </span>
  );
}

export function AddMemberButton({ orgId, orgName, people, viewerIsOwner }: { orgId: string; orgName: string; people: { userId: string; name: string; username: string | null }[]; viewerIsOwner: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className="pill sm" onClick={() => setOpen(true)} disabled={!people.length} title={people.length ? undefined : "Everyone is already a member"}>
        <UserPlusIcon aria-hidden="true" />Add member
      </button>
      <Frame title={`Add to ${orgName}`} description="They see it the next time they open a page.">
        <form className="flex flex-col gap-4" action={(fd) => run(() => addMemberAction(orgId, str(fd, "person"), str(fd, "role") as Role), () => { setOpen(false); toast.success("Member added"); })}>
          <Field id={`am-p-${orgId}`} label="Person">
            <select id={`am-p-${orgId}`} name="person" className="inp" required defaultValue="">
              <option value="" disabled>Choose someone</option>
              {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}{p.username ? ` (${p.username})` : ""}</option>)}
            </select>
          </Field>
          <Field id={`am-r-${orgId}`} label="Role">
            <select id={`am-r-${orgId}`} name="role" className="inp" defaultValue="member">
              {ROLES.filter((r) => viewerIsOwner || r.id !== "owner").map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </Field>
          <SticksNote />
          <Actions pending={pending} label="Add member" busy="Adding…" />
        </form>
      </Frame>
    </Dialog>
  );
}
