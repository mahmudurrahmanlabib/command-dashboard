/**
 * command.yaml sync (ADR-0007) and the health read models.
 * Runs against the real test database, like the other integration tests.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  ConfigError,
  decryptSecret,
  getDomainExpiry,
  getHosting,
  getIssues,
  getUptime,
  parseCommandConfig,
  syncCommandConfig,
  type PasswordHasher,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const hasher: PasswordHasher = {
  hash: async (p) => `test-hash:${p}`,
  verify: async ({ hash, password }) => hash === `test-hash:${password}`,
};

const YAML = (extra = "") => `
version: 1
users:
  - username: cfg-owner
    name: Config Owner
    password: \${CFG_OWNER_PASSWORD}
    instance_admin: true
    two_factor: required
  - username: cfg-viewer
    name: Config Viewer
    password_hash: "precomputed-hash-value-000000"
organizations:
  - slug: cfg-alpha
    name: Alpha Co
    ai_access: read
    members: { cfg-owner: owner, cfg-viewer: viewer }
  - slug: cfg-beta
    name: Beta Co
    members: { cfg-owner: owner }
connections:
  - id: cfg-docker
    provider: docker
    name: Docker on test-host
    config: { hosting: { provider: Hetzner, region: fsn1 } }
    credentials: { token: "\${CFG_DOCKER_TOKEN}" }
${extra}`;

const env = { CFG_OWNER_PASSWORD: "owner-password-123", CFG_DOCKER_TOKEN: "s3cret-token" };

beforeAll(async () => {
  process.env.COMMAND_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  ({ db, pool } = createDb(TEST_DB_URL));
});

afterAll(async () => {
  await pool.end();
});

describe("command.yaml parsing", () => {
  it("resolves ${ENV} references and applies defaults", () => {
    const c = parseCommandConfig(YAML(), env);
    expect(c.users[0]!.password).toBe("owner-password-123");
    expect(c.users[1]!.two_factor).toBe("optional");
    expect(c.organizations[1]!.ai_access).toBe("read_write");
    expect(c.connections[0]!.credentials).toEqual({ token: "s3cret-token" });
  });

  it("names every problem: missing env vars, unknown members, duplicates, no admin", () => {
    expect(() => parseCommandConfig(YAML(), {})).toThrow(/CFG_OWNER_PASSWORD/);
    const bad = `
version: 1
users:
  - { username: a1, name: A, password_hash: "xxxxxxxxxxxxxxxxxxxxxxxx" }
  - { username: a1, name: B, password_hash: "xxxxxxxxxxxxxxxxxxxxxxxx" }
organizations:
  - { slug: o1, name: O, members: { ghost: owner } }
`;
    try {
      parseCommandConfig(bad, {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as Error).message;
      expect(msg).toMatch(/declared twice/);
      expect(msg).toMatch(/instance_admin/);
      expect(msg).toMatch(/No user "ghost"/);
    }
  });

  it("rejects a user with both or neither password fields", () => {
    expect(() => parseCommandConfig(`version: 1\nusers:\n  - { username: zz, name: Z, instance_admin: true }\n`, {})).toThrow(/password_hash or password/);
  });
});

describe("command.yaml sync", () => {
  it("creates users, organizations, memberships, AI access and encrypted connections", async () => {
    const r = await syncCommandConfig(db, parseCommandConfig(YAML(), env), hasher);
    expect(r.users.created).toBe(2);
    // Two from the file, plus a personal space for each of the two people.
    expect(r.organizations.created).toBe(4);
    expect(r.memberships.added).toBe(5);

    const [owner] = await db.select().from(schema.user).where(eq(schema.user.username, "cfg-owner"));
    expect(owner).toMatchObject({ role: "admin", twoFactorRequired: true, banned: false });
    expect(owner!.email).toBe("cfg-owner@users.command.invalid");
    const [cred] = await db.select().from(schema.account).where(eq(schema.account.userId, owner!.id));
    expect(cred!.password).toBe("test-hash:owner-password-123");

    const [alpha] = await db.select().from(schema.organization).where(eq(schema.organization.slug, "cfg-alpha"));
    const [settings] = await db.select().from(schema.organizationSettings).where(eq(schema.organizationSettings.organizationId, alpha!.id));
    expect(settings!.aiAccess).toBe("read");

    const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.configKey, "cfg-docker"));
    expect(conn!.ownerOrganizationId).toBeNull();
    expect(conn!.credentialCiphertext).not.toContain("s3cret");
    expect(JSON.parse(decryptSecret(conn!.credentialCiphertext!, conn!.credentialKeyVersion!, conn!.id))).toEqual({ token: "s3cret-token" });
  });

  it("is idempotent: applying the same file twice changes nothing", async () => {
    const r = await syncCommandConfig(db, parseCommandConfig(YAML(), env), hasher);
    expect(r.users).toMatchObject({ created: 0, updated: 0 });
    expect(r.memberships).toEqual({ added: 0, changed: 0, removed: 0 });
  });

  it("blocks and signs out people removed from the file, and follows role and org changes", async () => {
    const [viewer] = await db.select().from(schema.user).where(eq(schema.user.username, "cfg-viewer"));
    const now = new Date();
    await db.insert(schema.session).values({ id: "ses_cfg_viewer", token: "tok_cfg_viewer", userId: viewer!.id, expiresAt: new Date(Date.now() + 3_600_000), createdAt: now, updatedAt: now });

    const next = YAML().replace(/  - username: cfg-viewer[\s\S]*?precomputed-hash-value-000000"\n/, "").replace("cfg-owner: owner, cfg-viewer: viewer", "cfg-owner: admin");
    const withoutBeta = next.replace(/  - slug: cfg-beta[\s\S]*?members: \{ cfg-owner: owner \}\n/, "");
    const r = await syncCommandConfig(db, parseCommandConfig(withoutBeta, env), hasher);
    expect(r.memberships.changed).toBe(1);

    const [after] = await db.select().from(schema.user).where(eq(schema.user.id, viewer!.id));
    expect(after).toMatchObject({ banned: true, banReason: "Removed from command.yaml" });
    expect(await db.select().from(schema.session).where(eq(schema.session.userId, viewer!.id))).toHaveLength(0);
    expect(await db.select().from(schema.member).where(eq(schema.member.userId, viewer!.id))).toHaveLength(0);

    const [beta] = await db.select().from(schema.organization).where(eq(schema.organization.slug, "cfg-beta"));
    expect(beta).toBeDefined(); // Kept, never deleted…
    expect(await db.select().from(schema.member).where(eq(schema.member.organizationId, beta!.id))).toHaveLength(0); // …but nobody can open it.

    // Putting the person back lifts the block the file put there.
    await syncCommandConfig(db, parseCommandConfig(YAML(), env), hasher);
    const [restored] = await db.select().from(schema.user).where(eq(schema.user.id, viewer!.id));
    expect(restored!.banned).toBe(false);
  });

  it("re-hashes a changed password and signs that person out", async () => {
    const [owner] = await db.select().from(schema.user).where(eq(schema.user.username, "cfg-owner"));
    const now = new Date();
    await db.insert(schema.session).values({ id: "ses_cfg_owner", token: "tok_cfg_owner", userId: owner!.id, expiresAt: new Date(Date.now() + 3_600_000), createdAt: now, updatedAt: now });
    await syncCommandConfig(db, parseCommandConfig(YAML(), { ...env, CFG_OWNER_PASSWORD: "a-brand-new-password" }), hasher);
    const [cred] = await db.select().from(schema.account).where(eq(schema.account.userId, owner!.id));
    expect(cred!.password).toBe("test-hash:a-brand-new-password");
    expect(await db.select().from(schema.session).where(eq(schema.session.userId, owner!.id))).toHaveLength(0);
  });
});

describe("health read models", () => {
  const DAY = 86_400_000;
  let alphaId: string;
  let ownerId: string;
  let outsiderId: string;

  beforeAll(async () => {
    await syncCommandConfig(db, parseCommandConfig(YAML(), env), hasher);
    const [alpha] = await db.select().from(schema.organization).where(eq(schema.organization.slug, "cfg-alpha"));
    alphaId = alpha!.id;
    const [owner] = await db.select().from(schema.user).where(eq(schema.user.username, "cfg-owner"));
    ownerId = owner!.id;
    const [viewer] = await db.select().from(schema.user).where(eq(schema.user.username, "cfg-viewer"));
    outsiderId = viewer!.id;
    // The viewer only belongs to beta from here on.
    await db.delete(schema.member).where(and(eq(schema.member.userId, outsiderId), eq(schema.member.organizationId, alphaId)));

    const now = Date.now();
    const res = (id: string, extra: Partial<typeof schema.resource.$inferInsert>) =>
      db.insert(schema.resource).values({ id, type: "application", displayName: id, source: "manual", createdVia: "system", organizationId: alphaId, ...extra });
    await res("res_hd_soon", { type: "domain", expiresAt: new Date(now + 5 * DAY + 3_600_000) });
    await res("res_hd_late", { type: "domain", expiresAt: new Date(now + 200 * DAY + 3_600_000) });
    await res("res_hd_gone", { type: "domain", expiresAt: new Date(now - 2 * DAY) });
    await res("res_hd_app", { hostingProvider: "Hetzner", hostingRegion: "fsn1" });
    await res("res_hd_ctr", { type: "container", hostingProvider: "Hetzner", hostingRegion: "nbg1" });
    await res("res_hd_bare", { type: "server" });
    for (let i = 0; i < 10; i++) {
      await db.insert(schema.uptimeCheck).values({ id: `chk_hd_${i}`, resourceId: "res_hd_app", checkedAt: new Date(now - i * 3_600_000), ok: i !== 0, latencyMs: 100 });
    }
    await db.insert(schema.incident).values([
      { id: "inc_hd_open", resourceId: "res_hd_app", title: "App is down", severity: "critical", status: "open", startedAt: new Date(now - 30 * 60_000) },
      { id: "inc_hd_done", resourceId: "res_hd_ctr", title: "Restarting", severity: "warning", status: "resolved", startedAt: new Date(now - 2 * DAY), resolvedAt: new Date(now - 2 * DAY + 60 * 60_000) },
    ]);
  });

  it("computes expiry, uptime, concurrent issues and hosting for an organization", async () => {
    const ctx = await AuthContext.load(db, { userId: ownerId, via: "ui", isInstanceAdmin: true });
    const scope = { organizationId: alphaId };

    const expiry = await getDomainExpiry(db, ctx, scope);
    expect(expiry.items.map((d) => d.id)).toEqual(["res_hd_gone", "res_hd_soon", "res_hd_late"]);
    expect(expiry).toMatchObject({ expired: 1, soon: 1, total: 3 });
    expect(expiry.items[1]!.daysLeft).toBe(5);

    const uptime = await getUptime(db, ctx, scope, { days: 7 });
    expect(uptime.overallPct).toBe(90);
    expect(uptime).toMatchObject({ upNow: 0, downNow: 1 });
    expect(uptime.series).toHaveLength(7);

    const issues = await getIssues(db, ctx, scope, { days: 7 });
    expect(issues.openCount).toBe(1);
    expect(issues.bySeverity.critical).toBe(1);
    expect(issues.resolvedInWindow).toBe(1);
    expect(issues.mttrMinutes).toBe(60);
    expect(issues.series.at(-1)!.open).toBe(1);

    const hosting = await getHosting(db, ctx, scope);
    expect(hosting.total).toBe(3);
    expect(hosting.providers[0]).toMatchObject({ provider: "Hetzner", count: 2 });
    expect(hosting.providers.at(-1)!.provider).toBe("Not reported");
  });

  it("shows nothing from an organization the viewer isn't in, even when asked for it by id", async () => {
    const ctx = await AuthContext.load(db, { userId: outsiderId, via: "ui", isInstanceAdmin: false });
    const scope = { organizationId: alphaId };
    expect((await getDomainExpiry(db, ctx, scope)).total).toBe(0);
    expect((await getUptime(db, ctx, scope)).overallPct).toBeNull();
    expect((await getIssues(db, ctx, scope)).openCount).toBe(0);
    expect((await getHosting(db, ctx, scope)).total).toBe(0);
  });
});
