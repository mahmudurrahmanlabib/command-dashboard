/**
 * Admin read models (admin.ts): Settings → People and access, and the Rules
 * page. Members are visible to anyone who can read the organization; the
 * effective command.yaml only to instance admins (all of it) and org
 * owners/admins (their organizations); secrets never leave the database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import { AuthContext, configAccess, getPeopleAndAccess, listConnectionDetails, listRuleDetails, type Principal } from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = {
  root: "usr_adroot",
  owner: "usr_adowner",
  viewer: "usr_adviewer",
  gone: "usr_adgone",
  off: "usr_adoff",
  orgA: "org_ada",
  orgB: "org_adb",
  product: "prd_adaaaaaaaaaaaaa",
  shared: "con_adshared0000000",
  ownedA: "con_adowneda000000",
  cs: "chg_adaaaaaaaaaaaaa",
};
const users = [ids.root, ids.owner, ids.viewer, ids.gone, ids.off];
const resources = ["res_adun1uuuuuuuuuuu", "res_adun2uuuuuuuuuuu", "res_adplacedaaaaaaaa"];
const ui = (userId: string, isInstanceAdmin = false): Principal => ({ userId, via: "ui", isInstanceAdmin });
const load = (p: Principal) => AuthContext.load(db, p);

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  const user = (id: string, username: string, extra: Partial<typeof schema.user.$inferInsert> = {}) => ({
    id,
    name: `Ad ${username}`,
    email: `${username}@users.command.invalid`,
    username,
    displayUsername: username,
    role: "user",
    createdAt: now,
    updatedAt: now,
    ...extra,
  });
  await db.insert(schema.user).values([
    user(ids.root, "ad-root", { role: "admin", twoFactorEnabled: true, twoFactorRequired: true, email: "root@ad.test" }),
    user(ids.owner, "ad-owner"),
    user(ids.viewer, "ad-viewer"),
    user(ids.gone, "ad-gone", { banned: true, banReason: "Removed from command.yaml" }),
    user(ids.off, "ad-off", { banned: true, banReason: "Disabled in command.yaml" }),
  ]);
  await db.insert(schema.account).values([
    { id: "acc_adroot", accountId: ids.root, providerId: "credential", userId: ids.root, password: "SECRET-HASH-root-0000000000", createdAt: now, updatedAt: now },
    { id: "acc_adowner", accountId: ids.owner, providerId: "credential", userId: ids.owner, password: "SECRET-HASH-owner-000000000", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.organization).values([
    { id: ids.orgA, name: "Ad Alpha", slug: "ad-alpha", createdAt: now },
    { id: ids.orgB, name: "Ad Beta", slug: "ad-beta", createdAt: now },
  ]);
  await db.insert(schema.organizationSettings).values({ organizationId: ids.orgA, aiAccess: "read" });
  await db.insert(schema.member).values([
    { id: "adm1", organizationId: ids.orgA, userId: ids.owner, role: "owner", createdAt: now },
    { id: "adm2", organizationId: ids.orgA, userId: ids.viewer, role: "viewer", createdAt: now },
    { id: "adm3", organizationId: ids.orgA, userId: ids.off, role: "editor", createdAt: now },
    { id: "adm4", organizationId: ids.orgB, userId: ids.root, role: "owner", createdAt: now },
    { id: "adm5", organizationId: ids.orgA, userId: ids.root, role: "owner", createdAt: now },
  ]);
  await db.insert(schema.connection).values([
    {
      id: ids.shared,
      configKey: "ad-shared",
      provider: "cloudflare",
      name: "Ad shared CF",
      config: { accountId: "acct-ad", apiToken: "SECRET-in-config" },
      credentialCiphertext: "SECRET-CIPHERTEXT",
      credentialKeyVersion: 1,
    },
    { id: ids.ownedA, configKey: "ad-docker", provider: "docker", name: "Ad docker A", ownerOrganizationId: ids.orgA, config: { host: "ssh://deploy:SECRET-pw@host-a", endpoint: "tcp://u:SECRET-ep@10.0.0.5:2376", password: "SECRET-in-config" } },
  ]);
  await db.insert(schema.product).values({ id: ids.product, organizationId: ids.orgA, name: "Ad Product", slug: "ad-product" });
  const res = (id: string, extra: Partial<typeof schema.resource.$inferInsert>) =>
    db.insert(schema.resource).values({ id, type: "domain", displayName: id, source: "connector", createdVia: "system", connectionId: ids.shared, ...extra });
  await res("res_adun1uuuuuuuuuuu", { externalId: "ad1", metadata: { cloudflare: { accountId: "acct-ad" } } });
  await res("res_adun2uuuuuuuuuuu", { externalId: "ad2", metadata: { cloudflare: { accountId: "acct-other" } } });
  await res("res_adplacedaaaaaaaa", { externalId: "ad3", organizationId: ids.orgA, productId: ids.product, assignedByRuleId: "rul_adaaaaaaaaaaaaa", metadata: { cloudflare: { accountId: "acct-ad" } } });
  await db.insert(schema.changeSet).values({
    id: ids.cs,
    title: "Ad rules",
    status: "applied",
    operations: [],
    validation: { ok: true, counts: { create_rule: 1 }, operations: [], organizationIds: [ids.orgA] },
    organizationIds: [ids.orgA],
    createdByUserId: ids.owner,
    createdVia: "mcp",
    createdByClientId: "client-ad-unknown",
    reviewedByUserId: ids.root,
    reviewedAt: now,
    appliedAt: now,
  });
  await db.insert(schema.rule).values({
    id: "rul_adaaaaaaaaaaaaa",
    organizationId: ids.orgA,
    productId: ids.product,
    name: "Ad rule",
    match: { connectionId: ids.shared, conditions: [{ fact: "cloudflare.accountId", op: "equals", value: "acct-ad" }] },
    createdVia: "mcp",
    createdByUserId: ids.owner,
    changeSetId: ids.cs,
  });
  await db.insert(schema.auditEvent).values({ id: "aud_adconfig", via: "system", action: "config.applied", targetType: "instance", result: "success" });
});

afterAll(async () => {
  // Leave nothing behind: other test files count every unassigned resource an instance admin can see.
  await db.delete(schema.resource).where(inArray(schema.resource.id, resources));
  await db.delete(schema.rule).where(eq(schema.rule.organizationId, ids.orgA));
  await db.delete(schema.changeSet).where(eq(schema.changeSet.id, ids.cs));
  await db.delete(schema.product).where(eq(schema.product.id, ids.product));
  await db.delete(schema.connection).where(inArray(schema.connection.id, [ids.shared, ids.ownedA]));
  await db.delete(schema.member).where(inArray(schema.member.organizationId, [ids.orgA, ids.orgB]));
  await db.delete(schema.organizationSettings).where(eq(schema.organizationSettings.organizationId, ids.orgA));
  await db.delete(schema.organization).where(inArray(schema.organization.id, [ids.orgA, ids.orgB]));
  await db.delete(schema.auditEvent).where(eq(schema.auditEvent.id, "aud_adconfig"));
  await db.delete(schema.user).where(inArray(schema.user.id, users));
  await pool.end();
});

describe("people and access", () => {
  it("decides who sees the effective command.yaml", async () => {
    expect(configAccess(await load(ui(ids.root, true)))).toBe("full");
    expect(configAccess(await load(ui(ids.owner)))).toBe("scoped");
    expect(configAccess(await load(ui(ids.viewer)))).toBe("none");
    expect(configAccess(await load({ ...ui(ids.root, true), via: "mcp", scopes: new Set(["resource:read"]) }))).toBe("none");
  });

  it("shows members, two-factor and blocked people to anyone who can read the organization", async () => {
    const view = await getPeopleAndAccess(db, await load(ui(ids.viewer)));
    expect(view.configAccess).toBe("none");
    expect(view.config).toBeNull();
    expect(view.lastAppliedAt).toBeNull();
    expect(view.removed).toEqual([]);
    expect(view.organizations.map((o) => o.slug)).toEqual(["ad-alpha"]); // Not Beta: not a member.
    const alpha = view.organizations[0]!;
    expect(alpha.aiAccess).toBe("read");
    expect(alpha.viewerRole).toBe("viewer");
    const byName = Object.fromEntries(alpha.members.map((m) => [m.username, m]));
    expect(byName["ad-root"]).toMatchObject({ role: "owner", twoFactorEnabled: true, twoFactorRequired: true, instanceAdmin: true, blocked: null });
    expect(byName["ad-viewer"]).toMatchObject({ role: "viewer", twoFactorEnabled: false, isYou: true });
    expect(byName["ad-off"]).toMatchObject({ role: "editor", blocked: "disabled" });
    expect(alpha.members.at(-1)!.username).toBe("ad-off"); // Blocked people sort last.
  });

  it("gives org owners the part of command.yaml for their organizations, without secrets", async () => {
    const view = await getPeopleAndAccess(db, await load(ui(ids.owner)));
    expect(view.configAccess).toBe("scoped");
    expect(view.removed).toEqual([]); // Instance admins only.
    expect(view.lastAppliedAt).toBeInstanceOf(Date);
    const config = view.config!;
    expect(config.organizations.map((o) => o.slug)).toEqual(["ad-alpha"]);
    expect(config.users.map((u) => u.username).sort()).toEqual(["ad-off", "ad-owner", "ad-root", "ad-viewer"]);
    expect(config.connections.map((c) => c.id)).toEqual(["ad-docker"]); // Not the shared one.
    expect(config.connections[0]!.config.host).toBe("ssh://deploy:‹redacted›@host-a");
    expect(JSON.stringify(view)).not.toMatch(/SECRET/);
  });

  it("gives instance admins everything, including people removed from the file, still without secrets", async () => {
    const view = await getPeopleAndAccess(db, await load(ui(ids.root, true)));
    expect(view.configAccess).toBe("full");
    // Other test files' users may be in the list too; ours must be exactly the removed one.
    expect(view.removed.filter((r) => users.includes(r.userId)).map((r) => r.username)).toEqual(["ad-gone"]);
    const config = view.config!;
    expect(config.users.find((u) => u.username === "ad-gone")).toBeUndefined();
    expect(config.users.find((u) => u.username === "ad-root")).toMatchObject({ hasPassword: true, instanceAdmin: true, twoFactor: "required", email: "root@ad.test" });
    expect(config.users.find((u) => u.username === "ad-viewer")).toMatchObject({ hasPassword: false, email: null });
    expect(config.users.find((u) => u.username === "ad-off")).toMatchObject({ disabled: true });
    const shared = config.connections.find((c) => c.id === "ad-shared")!;
    expect(shared).toMatchObject({ organization: null, hasCredentials: true, config: { accountId: "acct-ad" } });
    expect(config.organizations.find((o) => o.slug === "ad-alpha")!.members).toContainEqual({ username: "ad-owner", role: "owner" });
    expect(JSON.stringify(view)).not.toMatch(/SECRET/);
  });

  it("is not available to AI clients", async () => {
    await expect(getPeopleAndAccess(db, await load({ ...ui(ids.owner), via: "mcp", scopes: new Set(["resource:read"]) }))).rejects.toThrow(/AI clients/);
  });
});

describe("rule details", () => {
  it("says where a rule came from and what it would place now, for people who manage its connection", async () => {
    const { rules, canRun } = await listRuleDetails(db, await load(ui(ids.root, true)));
    expect(canRun).toBe(true);
    const rule = rules.find((r) => r.id === "rul_adaaaaaaaaaaaaa")!;
    expect(rule).toMatchObject({
      provider: "cloudflare",
      connectionName: "Ad shared CF",
      matchesNow: 1,
      placed: 1,
      createdVia: "mcp",
      createdByName: "Ad ad-owner",
      conditions: [{ fact: "cloudflare.accountId", op: "equals", value: "acct-ad" }],
    });
    expect(rule.changeSet).toMatchObject({ id: ids.cs, visible: true, via: "mcp", assistant: "Your AI", approvedByName: "Ad ad-root" });
  });

  it("hides the shared connection and its unassigned resources from organization members", async () => {
    const { rules, canRun } = await listRuleDetails(db, await load(ui(ids.viewer)));
    expect(canRun).toBe(false);
    const rule = rules.find((r) => r.id === "rul_adaaaaaaaaaaaaa")!;
    expect(rule.connectionName).toBeNull();
    expect(rule.matchesNow).toBeNull();
    expect(rule.provider).toBe("cloudflare"); // From the fact, not the connection.
    expect(rule.changeSet!.visible).toBe(false); // Viewers can't review change sets.
    expect(await listRuleDetails(db, await load(ui(ids.viewer)), ids.orgB)).toEqual({ rules: [], canRun: false });
  });
});

describe("connection details", () => {
  it("adds only non-secret settings, and follows connection visibility", async () => {
    const admin = await listConnectionDetails(db, await load(ui(ids.root, true)));
    const docker = admin.find((c) => c.id === ids.ownedA)!;
    expect(docker.details).toEqual({ host: "ssh://deploy:‹redacted›@host-a", endpoint: "tcp://u:‹redacted›@10.0.0.5:2376" });
    expect(admin.find((c) => c.id === ids.shared)!.details).toEqual({ accountId: "acct-ad" });
    expect(JSON.stringify(admin)).not.toMatch(/SECRET/);
    // A viewer can't read connections at all; an owner sees the one their organization owns, not the shared one.
    expect(await listConnectionDetails(db, await load(ui(ids.viewer)))).toEqual([]);
    expect((await listConnectionDetails(db, await load(ui(ids.owner)))).map((c) => c.id)).toEqual([ids.ownedA]);
  });
});
