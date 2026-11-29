/**
 * Managing people, organizations and memberships in Command (ADR-0012).
 *
 * command.yaml still works, but whatever is changed here is marked
 * (person_settings, organization_settings.*_in_ui) and the file stops
 * overwriting it: the UI wins.
 *
 * Who may:
 *  - Everyone: their own name, email and password.
 *  - Instance admins: add people, change anyone's details, access and
 *    password, block and unblock, create organizations.
 *  - Organization owners and admins (org:update / member:manage): rename the
 *    organization, add and remove members and change roles. Only owners make
 *    or unmake owners, and an organization always keeps someone who can
 *    manage it. Personal spaces never take members.
 *  - AI clients: none of it.
 */
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Database, type Tx } from "@command/db";
import { ORG_ROLES, normalizeRole, roleHas, type AuthContext, type OrgRole } from "./authz";
import { recordAudit } from "./audit";
import type { PasswordHasher } from "./config";
import { CommandError, forbidden, notFound } from "./errors";
import { ensureDefaultWorkspace } from "./orgs";

const PLACEHOLDER_EMAIL_DOMAIN = "users.command.invalid";
const BLOCKED = "Blocked in Command";
const u = schema.user;

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

const nameField = z.string().trim().min(1, "Enter a name").max(120);
const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => !v || z.email().safeParse(v).success, "Enter a valid email")
  .refine((v) => !v.endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`), "Enter a real email")
  .nullish()
  .transform((v) => v || null);
const passwordField = z.string().min(10, "Passwords need at least 10 characters").max(200);

export const profileSchema = z.object({ name: nameField, email: emailField });
export const newPersonSchema = z.object({
  username: z.string().trim().toLowerCase().regex(USERNAME, "2–40 characters: lowercase letters, digits, dots, dashes or underscores"),
  name: nameField,
  email: emailField,
  password: passwordField,
  instanceAdmin: z.boolean().default(false),
  twoFactorRequired: z.boolean().default(false),
});
export const personSchema = z.object({ name: nameField, email: emailField, instanceAdmin: z.boolean(), twoFactorRequired: z.boolean() });
export const organizationSchema = z.object({
  name: nameField,
  slug: z.string().trim().toLowerCase().regex(SLUG, "Lowercase letters, digits and dashes"),
});
const roleField = z.enum(ORG_ROLES);

export type ProfileInput = z.input<typeof profileSchema>;
export type NewPersonInput = z.input<typeof newPersonSchema>;
export type PersonInput = z.input<typeof personSchema>;
export type OrganizationInput = z.input<typeof organizationSchema>;

function assertPerson(ctx: AuthContext) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't change people or organizations");
}

function assertInstanceAdmin(ctx: AuthContext) {
  assertPerson(ctx);
  if (!ctx.principal.isInstanceAdmin) throw forbidden("Only instance admins can do that");
}

const emailFor = (email: string | null, username: string) => email ?? `${username}@${PLACEHOLDER_EMAIL_DOMAIN}`;

async function assertEmailFree(tx: Tx, email: string, exceptUserId?: string) {
  const [taken] = await tx
    .select({ id: u.id })
    .from(u)
    .where(and(sql`lower(${u.email}) = ${email.toLowerCase()}`, exceptUserId ? ne(u.id, exceptUserId) : undefined));
  if (taken) throw new CommandError("conflict", "Someone else already uses that email");
}

async function markPerson(tx: Tx, userId: string, flags: { createdInUi?: true; profileInUi?: true; accessInUi?: true }) {
  await tx
    .insert(schema.personSettings)
    .values({ userId, ...flags, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.personSettings.userId, set: { ...flags, updatedAt: new Date() } });
}

export async function markOrganization(tx: Tx, organizationId: string, flags: { createdInUi?: true; detailsInUi?: true; membersInUi?: true }) {
  await tx
    .insert(schema.organizationSettings)
    .values({ organizationId, ...flags, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.organizationSettings.organizationId, set: { ...flags, updatedAt: new Date() } });
}

async function setPasswordHash(tx: Tx, userId: string, hash: string) {
  const now = new Date();
  const [current] = await tx
    .select({ id: schema.account.id })
    .from(schema.account)
    .where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential")));
  if (current) await tx.update(schema.account).set({ password: hash, updatedAt: now }).where(eq(schema.account.id, current.id));
  else await tx.insert(schema.account).values({ id: newId("account"), accountId: userId, providerId: "credential", userId, password: hash, createdAt: now, updatedAt: now });
}

/** There must always be an instance admin who can sign in. */
async function assertAnotherAdmin(tx: Tx, userId: string) {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(u)
    .where(and(eq(u.role, "admin"), eq(u.banned, false), ne(u.id, userId)));
  if (!row?.n) throw new CommandError("conflict", "Command needs at least one instance admin who can sign in. Make someone else an instance admin first");
}

/* -------------------------------------------------------------------------- */
/* Your own profile                                                           */
/* -------------------------------------------------------------------------- */

/** Change your own name and email. command.yaml stops overwriting them. */
export async function updateOwnProfile(db: Database, ctx: AuthContext, input: ProfileInput) {
  assertPerson(ctx);
  const data = profileSchema.parse(input);
  return db.transaction(async (tx) => {
    const [me] = await tx.select().from(u).where(eq(u.id, ctx.principal.userId));
    if (!me) throw notFound("Person");
    const email = emailFor(data.email, me.username ?? me.id);
    await assertEmailFree(tx, email, me.id);
    await tx.update(u).set({ name: data.name, email, updatedAt: new Date() }).where(eq(u.id, me.id));
    await markPerson(tx, me.id, { profileInUi: true });
    await recordAudit(tx, { actorUserId: me.id, via: ctx.principal.via, action: "person.profile_changed", targetType: "user", targetId: me.id, result: "success", details: { fields: ["name", "email"] } });
  });
}

/** Change your own password. Signs you out everywhere else. */
export async function changeOwnPassword(
  db: Database,
  ctx: AuthContext,
  passwords: PasswordHasher,
  input: { currentPassword: string; newPassword: string },
  keepSessionId: string,
) {
  assertPerson(ctx);
  const next = passwordField.parse(input.newPassword);
  const userId = ctx.principal.userId;
  const [cred] = await db
    .select({ password: schema.account.password })
    .from(schema.account)
    .where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential")));
  const ok = cred?.password ? await passwords.verify({ hash: cred.password, password: input.currentPassword }) : false;
  if (!ok) throw new CommandError("invalid", "Your current password isn't right");
  const hash = await passwords.hash(next);
  await db.transaction(async (tx) => {
    await setPasswordHash(tx, userId, hash);
    await tx.delete(schema.session).where(and(eq(schema.session.userId, userId), ne(schema.session.id, keepSessionId)));
    await markPerson(tx, userId, { profileInUi: true });
    await recordAudit(tx, { actorUserId: userId, via: ctx.principal.via, action: "person.password_changed", targetType: "user", targetId: userId, result: "success" });
  });
}

/* -------------------------------------------------------------------------- */
/* People (instance admins)                                                   */
/* -------------------------------------------------------------------------- */

export type PersonRow = {
  userId: string;
  name: string;
  username: string | null;
  /** Instance admins only; null when not set. */
  email: string | null;
  instanceAdmin: boolean;
  twoFactorRequired: boolean;
  twoFactorEnabled: boolean;
  blocked: boolean;
  /** Where each part is managed now. */
  inCommand: { created: boolean; profile: boolean; access: boolean };
  isYou: boolean;
};

export type OwnSession = { id: string; token: string; userAgent: string | null; ipAddress: string | null; createdAt: Date; updatedAt: Date };

/**
 * The signed-in person's own unexpired sessions, for the Settings and Account
 * pages. Better Auth's listSessions refuses sessions older than a day
 * ("Session is not fresh"), which broke those pages once a sign-in aged.
 */
export async function listOwnSessions(db: Tx, ctx: AuthContext): Promise<OwnSession[]> {
  const s = schema.session;
  return db
    .select({ id: s.id, token: s.token, userAgent: s.userAgent, ipAddress: s.ipAddress, createdAt: s.createdAt, updatedAt: s.updatedAt })
    .from(s)
    .where(and(eq(s.userId, ctx.principal.userId), gt(s.expiresAt, new Date())));
}

/**
 * Everyone on the instance. Instance admins see everyone with emails; people who
 * manage an organization's members see the active people, to add them.
 */
export async function listPeople(db: Tx, ctx: AuthContext): Promise<PersonRow[]> {
  assertPerson(ctx);
  const admin = ctx.principal.isInstanceAdmin;
  if (!admin && !ctx.orgIdsWith("member:manage").length) return [];
  const rows = await db
    .select({
      userId: u.id,
      name: u.name,
      username: u.username,
      email: u.email,
      role: u.role,
      twoFactorRequired: u.twoFactorRequired,
      twoFactorEnabled: u.twoFactorEnabled,
      banned: u.banned,
      created: schema.personSettings.createdInUi,
      profile: schema.personSettings.profileInUi,
      access: schema.personSettings.accessInUi,
    })
    .from(u)
    .leftJoin(schema.personSettings, eq(schema.personSettings.userId, u.id))
    .where(admin ? undefined : eq(u.banned, false))
    .orderBy(u.name);
  return rows.map((r) => ({
    userId: r.userId,
    name: r.name,
    username: r.username,
    email: admin && !r.email.endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`) ? r.email : null,
    instanceAdmin: r.role === "admin",
    twoFactorRequired: Boolean(r.twoFactorRequired),
    twoFactorEnabled: Boolean(r.twoFactorEnabled),
    blocked: Boolean(r.banned),
    inCommand: { created: Boolean(r.created), profile: Boolean(r.profile), access: Boolean(r.access) },
    isYou: r.userId === ctx.principal.userId,
  }));
}

/** Add a person, with a password and their own Personal space. */
export async function createPerson(db: Database, ctx: AuthContext, passwords: PasswordHasher, input: NewPersonInput) {
  assertInstanceAdmin(ctx);
  const data = newPersonSchema.parse(input);
  const hash = await passwords.hash(data.password);
  return db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: u.id }).from(u).where(eq(u.username, data.username));
    if (taken) throw new CommandError("conflict", `The username "${data.username}" is taken`);
    const email = emailFor(data.email, data.username);
    await assertEmailFree(tx, email);
    const now = new Date();
    const userId = newId("user");
    await tx.insert(u).values({
      id: userId,
      name: data.name,
      email,
      emailVerified: true,
      username: data.username,
      displayUsername: data.username,
      role: data.instanceAdmin ? "admin" : "user",
      banned: false,
      twoFactorRequired: data.twoFactorRequired,
      createdAt: now,
      updatedAt: now,
    });
    await setPasswordHash(tx, userId, hash);
    await markPerson(tx, userId, { createdInUi: true, profileInUi: true, accessInUi: true });

    // Their Personal space, as the config sync would make it.
    const orgId = newId("organization");
    await tx.insert(schema.organization).values({ id: orgId, name: "Personal", slug: `personal.${data.username}`, createdAt: now });
    await tx.insert(schema.organizationSettings).values({ organizationId: orgId, personalForUserId: userId, updatedAt: now });
    await ensureDefaultWorkspace(tx, orgId);
    await tx.insert(schema.member).values({ id: newId("member"), organizationId: orgId, userId, role: "owner", createdAt: now });

    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      action: "person.created",
      targetType: "user",
      targetId: userId,
      result: "success",
      details: { username: data.username, instanceAdmin: data.instanceAdmin, twoFactorRequired: data.twoFactorRequired },
    });
    return { userId };
  });
}

async function lockPerson(tx: Tx, userId: string) {
  const [row] = await tx.select().from(u).where(eq(u.id, userId)).for("update");
  if (!row) throw notFound("Person");
  return row;
}

/** Change someone's name, email, instance-admin status and two-factor requirement. */
export async function updatePerson(db: Database, ctx: AuthContext, userId: string, input: PersonInput) {
  assertInstanceAdmin(ctx);
  const data = personSchema.parse(input);
  return db.transaction(async (tx) => {
    const current = await lockPerson(tx, userId);
    const email = emailFor(data.email, current.username ?? current.id);
    await assertEmailFree(tx, email, userId);
    const wasAdmin = current.role === "admin";
    if (wasAdmin && !data.instanceAdmin) await assertAnotherAdmin(tx, userId);
    const profileChanged = current.name !== data.name || current.email !== email;
    const accessChanged = wasAdmin !== data.instanceAdmin || Boolean(current.twoFactorRequired) !== data.twoFactorRequired;
    await tx
      .update(u)
      .set({ name: data.name, email, role: data.instanceAdmin ? "admin" : "user", twoFactorRequired: data.twoFactorRequired, updatedAt: new Date() })
      .where(eq(u.id, userId));
    if (profileChanged || accessChanged) {
      await markPerson(tx, userId, { ...(profileChanged ? { profileInUi: true as const } : {}), ...(accessChanged ? { accessInUi: true as const } : {}) });
    }
    const changed = [profileChanged && "profile", wasAdmin !== data.instanceAdmin && "instanceAdmin", Boolean(current.twoFactorRequired) !== data.twoFactorRequired && "twoFactorRequired"].filter(Boolean);
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, action: "person.updated", targetType: "user", targetId: userId, result: "success", details: { changed } });
    return { changed };
  });
}

/**
 * Block someone (signed out at once, history kept) or let them back in.
 * Letting someone back in also keeps them when they aren't in command.yaml.
 */
export async function setPersonBlocked(db: Database, ctx: AuthContext, userId: string, blocked: boolean) {
  assertInstanceAdmin(ctx);
  if (userId === ctx.principal.userId) throw new CommandError("invalid", "You can't block yourself");
  return db.transaction(async (tx) => {
    const current = await lockPerson(tx, userId);
    if (blocked && current.role === "admin") await assertAnotherAdmin(tx, userId);
    await tx
      .update(u)
      .set({ banned: blocked, banReason: blocked ? BLOCKED : null, banExpires: null, updatedAt: new Date() })
      .where(eq(u.id, userId));
    if (blocked) await tx.delete(schema.session).where(eq(schema.session.userId, userId));
    await markPerson(tx, userId, blocked ? { accessInUi: true } : { accessInUi: true, createdInUi: true });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, action: blocked ? "person.blocked" : "person.unblocked", targetType: "user", targetId: userId, result: "success" });
  });
}

/** Set someone's password for them. Signs them out everywhere. */
export async function setPersonPassword(db: Database, ctx: AuthContext, passwords: PasswordHasher, userId: string, password: string) {
  assertInstanceAdmin(ctx);
  const hash = await passwords.hash(passwordField.parse(password));
  await db.transaction(async (tx) => {
    await lockPerson(tx, userId);
    await setPasswordHash(tx, userId, hash);
    if (userId !== ctx.principal.userId) await tx.delete(schema.session).where(eq(schema.session.userId, userId));
    await markPerson(tx, userId, { profileInUi: true });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, action: "person.password_set", targetType: "user", targetId: userId, result: "success" });
  });
}

/** Hand a person back to command.yaml: the next apply manages all of them again. */
export async function returnPersonToConfig(db: Database, ctx: AuthContext, userId: string) {
  assertInstanceAdmin(ctx);
  await db.transaction(async (tx) => {
    await lockPerson(tx, userId);
    await tx.delete(schema.personSettings).where(eq(schema.personSettings.userId, userId));
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, action: "person.returned_to_config", targetType: "user", targetId: userId, result: "success" });
  });
}

/* -------------------------------------------------------------------------- */
/* Organizations                                                              */
/* -------------------------------------------------------------------------- */

async function assertSlugFree(tx: Tx, slug: string, exceptOrgId?: string) {
  const [taken] = await tx
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(and(eq(schema.organization.slug, slug), exceptOrgId ? ne(schema.organization.id, exceptOrgId) : undefined));
  if (taken) throw new CommandError("conflict", `The slug "${slug}" is taken`);
}

async function personalOwner(tx: Tx, organizationId: string) {
  const [row] = await tx
    .select({ userId: schema.organizationSettings.personalForUserId })
    .from(schema.organizationSettings)
    .where(eq(schema.organizationSettings.organizationId, organizationId));
  return row?.userId ?? null;
}

/** A new organization, with you as its owner. Instance admins only. */
export async function createOrganization(db: Database, ctx: AuthContext, input: OrganizationInput) {
  assertInstanceAdmin(ctx);
  const data = organizationSchema.parse(input);
  return db.transaction(async (tx) => {
    await assertSlugFree(tx, data.slug);
    const now = new Date();
    const id = newId("organization");
    await tx.insert(schema.organization).values({ id, name: data.name, slug: data.slug, createdAt: now });
    await markOrganization(tx, id, { createdInUi: true, detailsInUi: true, membersInUi: true });
    await ensureDefaultWorkspace(tx, id);
    await tx.insert(schema.member).values({ id: newId("member"), organizationId: id, userId: ctx.principal.userId, role: "owner", createdAt: now });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, organizationId: id, action: "organization.created", targetType: "organization", targetId: id, result: "success", details: data });
    return { id };
  });
}

/** Rename an organization or change its slug. Not for personal spaces. */
export async function updateOrganization(db: Database, ctx: AuthContext, organizationId: string, input: OrganizationInput) {
  assertPerson(ctx);
  ctx.assert("org:update", organizationId);
  const data = organizationSchema.parse(input);
  return db.transaction(async (tx) => {
    if (await personalOwner(tx, organizationId)) throw new CommandError("invalid", "A personal space keeps its name");
    await assertSlugFree(tx, data.slug, organizationId);
    await tx.update(schema.organization).set({ name: data.name, slug: data.slug }).where(eq(schema.organization.id, organizationId));
    await markOrganization(tx, organizationId, { detailsInUi: true });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, organizationId, action: "organization.updated", targetType: "organization", targetId: organizationId, result: "success", details: data });
  });
}

/** Hand an organization's name, AI access and members back to command.yaml. Its next apply manages them again. */
export async function returnOrganizationToConfig(db: Database, ctx: AuthContext, organizationId: string) {
  assertInstanceAdmin(ctx);
  ctx.assert("org:read", organizationId);
  await db.transaction(async (tx) => {
    await tx
      .update(schema.organizationSettings)
      .set({ createdInUi: false, detailsInUi: false, membersInUi: false, updatedAt: new Date() })
      .where(eq(schema.organizationSettings.organizationId, organizationId));
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, organizationId, action: "organization.returned_to_config", targetType: "organization", targetId: organizationId, result: "success" });
  });
}

/* -------------------------------------------------------------------------- */
/* Members                                                                    */
/* -------------------------------------------------------------------------- */

async function lockMembers(tx: Tx, ctx: AuthContext, organizationId: string) {
  assertPerson(ctx);
  ctx.assert("member:manage", organizationId);
  if (await personalOwner(tx, organizationId)) throw new CommandError("invalid", "Only you can be in your personal space");
  return tx.select().from(schema.member).where(eq(schema.member.organizationId, organizationId)).for("update");
}

/** Only owners make, change or remove owners. */
function assertCanTouchRole(ctx: AuthContext, organizationId: string, ...roles: (OrgRole | undefined)[]) {
  if (roles.includes("owner") && ctx.roleIn(organizationId) !== "owner") throw forbidden("Only an owner can make or change owners");
}

/** Someone must still be able to manage the members afterwards. */
function assertStillManaged(members: { userId: string; role: string }[], change: { userId: string; role: OrgRole | null }) {
  const left = members
    .map((m) => (m.userId === change.userId ? { ...m, role: change.role } : m))
    .filter((m) => m.role && roleHas(normalizeRole(m.role) ?? "viewer", "member:manage"));
  if (!left.length) throw new CommandError("conflict", "Someone has to stay an owner or admin of this organization");
}

export async function addMember(db: Database, ctx: AuthContext, organizationId: string, input: { userId: string; role: OrgRole }) {
  const role = roleField.parse(input.role);
  return db.transaction(async (tx) => {
    const members = await lockMembers(tx, ctx, organizationId);
    assertCanTouchRole(ctx, organizationId, role);
    const [person] = await tx.select({ id: u.id, banned: u.banned }).from(u).where(eq(u.id, input.userId));
    if (!person || person.banned) throw notFound("Person");
    if (members.some((m) => m.userId === person.id)) throw new CommandError("conflict", "They're already a member");
    await tx.insert(schema.member).values({ id: newId("member"), organizationId, userId: person.id, role, createdAt: new Date() });
    await markOrganization(tx, organizationId, { membersInUi: true });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, organizationId, action: "member.added", targetType: "user", targetId: person.id, result: "success", details: { role } });
  });
}

export async function setMemberRole(db: Database, ctx: AuthContext, organizationId: string, userId: string, nextRole: OrgRole) {
  const role = roleField.parse(nextRole);
  return db.transaction(async (tx) => {
    const members = await lockMembers(tx, ctx, organizationId);
    const member = members.find((m) => m.userId === userId);
    if (!member) throw notFound("Member");
    assertCanTouchRole(ctx, organizationId, role, normalizeRole(member.role));
    assertStillManaged(members, { userId, role });
    await tx.update(schema.member).set({ role }).where(eq(schema.member.id, member.id));
    await markOrganization(tx, organizationId, { membersInUi: true });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, organizationId, action: "member.role_changed", targetType: "user", targetId: userId, result: "success", details: { from: member.role, to: role } });
  });
}

export async function removeMember(db: Database, ctx: AuthContext, organizationId: string, userId: string) {
  return db.transaction(async (tx) => {
    const members = await lockMembers(tx, ctx, organizationId);
    const member = members.find((m) => m.userId === userId);
    if (!member) throw notFound("Member");
    assertCanTouchRole(ctx, organizationId, normalizeRole(member.role));
    assertStillManaged(members, { userId, role: null });
    await tx.delete(schema.member).where(eq(schema.member.id, member.id));
    // Signed-in sessions pick up the change on their next request: AuthContext loads memberships every time.
    await markOrganization(tx, organizationId, { membersInUi: true });
    await recordAudit(tx, { actorUserId: ctx.principal.userId, via: ctx.principal.via, organizationId, action: "member.removed", targetType: "user", targetId: userId, result: "success", details: { role: member.role } });
  });
}

/** Which organizations each person can be added to by this viewer: those where they manage members, minus personal spaces. */
export async function manageableOrganizationIds(db: Tx, ctx: AuthContext): Promise<string[]> {
  const ids = ctx.orgIdsWith("member:manage");
  if (!ids.length) return [];
  const personal = await db
    .select({ id: schema.organizationSettings.organizationId })
    .from(schema.organizationSettings)
    .where(and(inArray(schema.organizationSettings.organizationId, ids), sql`${schema.organizationSettings.personalForUserId} is not null`));
  const skip = new Set(personal.map((p) => p.id));
  return ids.filter((id) => !skip.has(id));
}
