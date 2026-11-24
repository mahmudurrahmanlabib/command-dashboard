"use server";
/**
 * Server actions for managing people, organizations, members and connections
 * in Command (ADR-0012). Each resolves the signed-in principal and calls
 * @command/core, which does all the authorization.
 */
import { revalidatePath } from "next/cache";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import {
  CommandError,
  addMember,
  changeOwnPassword,
  createConnection,
  createOrganization,
  createPerson,
  deleteConnection,
  removeMember,
  returnOrganizationToConfig,
  returnPersonToConfig,
  setConnectionEnabled,
  setMemberRole,
  setPersonBlocked,
  setPersonPassword,
  updateConnection,
  updateOrganization,
  updateOwnProfile,
  updatePerson,
  type ConnectionInput,
  type NewPersonInput,
  type OrgRole,
  type OrganizationInput,
  type PersonInput,
  type ProfileInput,
} from "@command/core";
import { requireContext } from "@/lib/session";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const passwords = { hash: hashPassword, verify: verifyPassword };

/** Run, refresh every page, and turn domain errors (and Zod's first issue) into a message. */
async function run<T>(fn: (c: Awaited<ReturnType<typeof requireContext>>) => Promise<T>): Promise<Result<T>> {
  try {
    const data = await fn(await requireContext());
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    const issue = (e as { issues?: { message?: string }[] })?.issues?.[0]?.message;
    if (issue) return { ok: false, error: issue };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}

/* Your own profile ----------------------------------------------------------- */

export async function updateProfileAction(input: ProfileInput) {
  return run(({ db, ctx }) => updateOwnProfile(db, ctx, input));
}

export async function changePasswordAction(input: { currentPassword: string; newPassword: string }) {
  return run(({ db, ctx, session }) => changeOwnPassword(db, ctx, passwords, input, session.session.id));
}

/* People ---------------------------------------------------------------------- */

export async function createPersonAction(input: NewPersonInput) {
  return run(({ db, ctx }) => createPerson(db, ctx, passwords, input));
}

export async function updatePersonAction(userId: string, input: PersonInput) {
  return run(({ db, ctx }) => updatePerson(db, ctx, userId, input));
}

export async function setPersonBlockedAction(userId: string, blocked: boolean) {
  return run(({ db, ctx }) => setPersonBlocked(db, ctx, userId, blocked));
}

export async function setPersonPasswordAction(userId: string, password: string) {
  return run(({ db, ctx }) => setPersonPassword(db, ctx, passwords, userId, password));
}

export async function returnPersonToConfigAction(userId: string) {
  return run(({ db, ctx }) => returnPersonToConfig(db, ctx, userId));
}

/* Organizations and members ------------------------------------------------- */

export async function createOrganizationAction(input: OrganizationInput) {
  return run(({ db, ctx }) => createOrganization(db, ctx, input));
}

export async function updateOrganizationAction(organizationId: string, input: OrganizationInput) {
  return run(({ db, ctx }) => updateOrganization(db, ctx, organizationId, input));
}

export async function returnOrganizationToConfigAction(organizationId: string) {
  return run(({ db, ctx }) => returnOrganizationToConfig(db, ctx, organizationId));
}

export async function addMemberAction(organizationId: string, userId: string, role: OrgRole) {
  return run(({ db, ctx }) => addMember(db, ctx, organizationId, { userId, role }));
}

export async function setMemberRoleAction(organizationId: string, userId: string, role: OrgRole) {
  return run(({ db, ctx }) => setMemberRole(db, ctx, organizationId, userId, role));
}

export async function removeMemberAction(organizationId: string, userId: string) {
  return run(({ db, ctx }) => removeMember(db, ctx, organizationId, userId));
}

/* Connections ------------------------------------------------------------------ */

export async function createConnectionAction(input: ConnectionInput) {
  return run(({ db, ctx }) => createConnection(db, ctx, input));
}

export async function updateConnectionAction(id: string, input: ConnectionInput) {
  return run(({ db, ctx }) => updateConnection(db, ctx, id, input));
}

export async function setConnectionEnabledAction(id: string, enabled: boolean) {
  return run(({ db, ctx }) => setConnectionEnabled(db, ctx, id, enabled));
}

export async function deleteConnectionAction(id: string) {
  return run(({ db, ctx }) => deleteConnection(db, ctx, id));
}
