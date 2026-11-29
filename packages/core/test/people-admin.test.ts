/**
 * Managing people, organizations, members and connections in Command
 * (ADR-0012): what's changed there sticks, and command.yaml stops
 * overwriting it.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createDb, newId, schema, type Database } from "@command/db";
import {
  AuthContext,
  addMember,
  changeOwnPassword,
  createConnection,
  createOrganization,
  createPerson,
  decryptSecret,
  deleteConnection,
  getConnectionForEdit,
  listOrganizations,
  listPeople,
  parseCommandConfig,
  removeMember,
  returnPersonToConfig,
  setMemberRole,
  setPersonBlocked,
  syncCommandConfig,
  updateConnection,
  updateOrganization,
  updateOwnProfile,
  updatePerson,
  type PasswordHasher,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const hasher: PasswordHasher = { hash: async (p) => `test-hash:${p}`, verify: async ({ hash, password }) => hash === `test-hash:${password}` };

const yaml = (teamName = "Pa Team") => `
version: 1
users:
  - username: pa-root
    name: Pa Root
    email: pa-root@test.test
    password_hash: "test-hash:root-password-1"
    instance_admin: true
  - username: pa-lee
    name: Pa Lee
    password_hash: "test-hash:lee-password-1"
organizations:
  - slug: pa-team
    name: ${teamName}
    ai_access: read
    members: { pa-root: owner, pa-lee: viewer }
connections:
  - id: pa-cf
    provider: cloudflare
    name: Pa Cloudflare
    organization: pa-team
    credentials: { apiToken: "file-token" }
`;

const apply = (text = yaml()) => syncCommandConfig(db, parseCommandConfig(text, {}), hasher);
const user = async (username: string) => (await db.select().from(schema.user).where(eq(schema.user.username, username)))[0]!;
const ctxFor = async (id: string, extra: Partial<{ via: "ui" | "mcp"; isInstanceAdmin: boolean }> = {}) =>
  AuthContext.load(db, { userId: id, via: extra.via ?? "ui", isInstanceAdmin: extra.isInstanceAdmin ?? false });
const orgBySlug = async (slug: string) => (await db.select().from(schema.organization).where(eq(schema.organization.slug, slug)))[0]!;
const settingsOf = async (orgId: string) => (await db.select().from(schema.organizationSettings).where(eq(schema.organizationSettings.organizationId, orgId)))[0]!;
const membersOf = async (orgId: string) => db.select().from(schema.member).where(eq(schema.member.organizationId, orgId));

let root: string;
let lee: string;
let team: string;

beforeAll(async () => {
  process.env.COMMAND_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  ({ db, pool } = createDb(TEST_DB_URL));
  await apply();
  root = (await user("pa-root")).id;
  lee = (await user("pa-lee")).id;
  team = (await orgBySlug("pa-team")).id;
});

afterAll(async () => {
  await pool.end();
});

describe("your own profile", () => {
  it("keeps a name, email and password changed in Command when command.yaml is applied again", async () => {
    const ctx = await ctxFor(lee);
    await updateOwnProfile(db, ctx, { name: "Lee Changed", email: "lee@new.test" });
    const [s] = await db.insert(schema.session).values({ id: "pa-sess-keep", userId: lee, token: "pa-tok-keep", expiresAt: new Date(Date.now() + 1e6), updatedAt: new Date() }).returning();
    await db.insert(schema.session).values({ id: "pa-sess-other", userId: lee, token: "pa-tok-other", expiresAt: new Date(Date.now() + 1e6), updatedAt: new Date() });
    await changeOwnPassword(db, ctx, hasher, { currentPassword: "lee-password-1", newPassword: "lee-password-2" }, s!.id);

    const sessions = await db.select({ id: schema.session.id }).from(schema.session).where(eq(schema.session.userId, lee));
    expect(sessions.map((x) => x.id)).toEqual(["pa-sess-keep"]);

    const result = await apply();
    const after = await user("pa-lee");
    expect(after.name).toBe("Lee Changed");
    expect(after.email).toBe("lee@new.test");
    const [cred] = await db.select().from(schema.account).where(and(eq(schema.account.userId, lee), eq(schema.account.providerId, "credential")));
    expect(cred!.password).toBe("test-hash:lee-password-2");
    expect(result.warnings.some((w) => w.includes("pa-lee"))).toBe(true);
  });

  it("refuses a wrong current password, and AI clients entirely", async () => {
    await expect(changeOwnPassword(db, await ctxFor(lee), hasher, { currentPassword: "nope-nope-nope", newPassword: "lee-password-3" }, "x")).rejects.toThrow(/current password/);
    await expect(updateOwnProfile(db, await ctxFor(lee, { via: "mcp" }), { name: "AI" })).rejects.toThrow(/AI clients/);
  });
});

describe("people", () => {
  it("adds a person who survives command.yaml, with a Personal space", async () => {
    const admin = await ctxFor(root, { isInstanceAdmin: true });
    const { userId } = await createPerson(db, admin, hasher, { username: "pa-new", name: "Pa New", password: "new-password-1" });
    await apply();
    const person = await user("pa-new");
    expect(person.banned).toBe(false);
    const orgs = await listOrganizations(db, await ctxFor(userId));
    expect(orgs.map((o) => o.name)).toEqual(["Personal"]);
    expect((await listPeople(db, admin)).find((p) => p.userId === userId)?.inCommand.created).toBe(true);
  });

  it("is instance-admin only, and keeps one instance admin", async () => {
    await expect(createPerson(db, await ctxFor(lee), hasher, { username: "pa-x", name: "X", password: "x-password-1" })).rejects.toThrow(/instance admins/);
    const admin = await ctxFor(root, { isInstanceAdmin: true });
    await expect(updatePerson(db, admin, root, { name: "Pa Root", email: "pa-root@test.test", instanceAdmin: false, twoFactorRequired: false })).rejects.toThrow(/at least one instance admin/);
    await expect(setPersonBlocked(db, admin, root, true)).rejects.toThrow(/yourself/);
  });

  it("keeps a block made in Command, and hands a person back to the file", async () => {
    const admin = await ctxFor(root, { isInstanceAdmin: true });
    await setPersonBlocked(db, admin, lee, true);
    await apply();
    expect((await user("pa-lee")).banned).toBe(true);
    await returnPersonToConfig(db, admin, lee);
    await apply();
    const back = await user("pa-lee");
    expect(back.banned).toBe(false);
    expect(back.name).toBe("Pa Lee");
  });
});

describe("organizations and members", () => {
  it("creates an organization that command.yaml leaves alone", async () => {
    const admin = await ctxFor(root, { isInstanceAdmin: true });
    const { id } = await createOrganization(db, admin, { name: "Pa Made Here", slug: "pa-made-here" });
    await apply();
    expect((await membersOf(id)).map((m) => [m.userId, m.role])).toEqual([[root, "owner"]]);
  });

  it("keeps a rename, AI access and members changed in Command", async () => {
    const owner = await ctxFor(root, { isInstanceAdmin: true });
    await updateOrganization(db, owner, team, { name: "Pa Renamed", slug: "pa-team" });
    await setMemberRole(db, owner, team, lee, "editor");
    await apply(yaml("Pa Team From File"));
    expect((await orgBySlug("pa-team")).name).toBe("Pa Renamed");
    expect((await membersOf(team)).find((m) => m.userId === lee)?.role).toBe("editor");
    const s = await settingsOf(team);
    expect([s.detailsInUi, s.membersInUi, s.aiAccess]).toEqual([true, true, "read"]);
  });

  it("guards roles: only owners make owners, someone always manages, personal spaces take nobody", async () => {
    const owner = await ctxFor(root);
    const { id: newbie } = { id: (await user("pa-new")).id };
    await addMember(db, owner, team, { userId: newbie, role: "admin" });
    const admin = await ctxFor(newbie);
    await expect(setMemberRole(db, admin, team, newbie, "owner")).rejects.toThrow(/owner/);
    await expect(removeMember(db, admin, team, root)).rejects.toThrow(/owner/);
    await removeMember(db, owner, team, newbie);
    await expect(removeMember(db, owner, team, root)).rejects.toThrow(/stay an owner or admin/);
    const personal = (await listOrganizations(db, owner)).find((o) => o.personal)!;
    await expect(addMember(db, owner, personal.id, { userId: lee, role: "viewer" })).rejects.toThrow(/personal space/);
    await expect(updateOrganization(db, owner, personal.id, { name: "Mine", slug: "mine" })).rejects.toThrow(/personal space/);
  });
});

describe("connections", () => {
  it("adds one with write-only credentials, and command.yaml doesn't disable it", async () => {
    const owner = await ctxFor(root);
    const { id } = await createConnection(db, owner, { provider: "docker", name: "Pa Docker", organizationId: team, config: { endpoint: "tcp://10.0.0.9:2376" }, credentials: { tlsCert: "CERT", tlsKey: "KEY" } });
    const owner2 = await ctxFor(root);
    const view = await getConnectionForEdit(db, owner2, id);
    expect(view.credentialFields.sort()).toEqual(["tlsCert", "tlsKey"]);
    expect(JSON.stringify(view)).not.toContain("CERT");

    await updateConnection(db, owner2, id, { provider: "docker", name: "Pa Docker 2", organizationId: team, config: { endpoint: view.config.endpoint }, credentials: { tlsKey: "", tlsCa: "CA" } });
    const [row] = await db.select().from(schema.connection).where(eq(schema.connection.id, id));
    expect(JSON.parse(decryptSecret(row!.credentialCiphertext!, row!.credentialKeyVersion!, id))).toEqual({ tlsCert: "CERT", tlsKey: "KEY", tlsCa: "CA" });
    expect(row!.config).toEqual({ endpoint: "tcp://10.0.0.9:2376" });

    await apply();
    expect((await db.select().from(schema.connection).where(eq(schema.connection.id, id)))[0]!.enabled).toBe(true);
  });

  it("only removes one with no unassigned resources, and is closed to viewers", async () => {
    const owner = await ctxFor(root);
    const { id } = await createConnection(db, owner, { provider: "cloudflare", name: "Pa CF 2", organizationId: team, config: { accountIds: "acc" }, credentials: { apiToken: "test-token-not-real-000000" } });
    await db.insert(schema.resource).values({ id: newId("resource"), connectionId: id, externalId: "z1", type: "domain", displayName: "pa.test", source: "connector", createdVia: "system" });
    const fresh = await ctxFor(root);
    await expect(deleteConnection(db, fresh, id)).rejects.toThrow(/unassigned/);
    await db.delete(schema.resource).where(eq(schema.resource.connectionId, id));
    expect(await deleteConnection(db, fresh, id)).toEqual({ fromConfig: false });
    await expect(createConnection(db, await ctxFor(lee), { provider: "cloudflare", name: "Nope", organizationId: team })).rejects.toThrow();
    await expect(createConnection(db, await ctxFor(root), { provider: "cloudflare", name: "Shared", organizationId: null })).rejects.toThrow(/instance admins/);
  });
});
