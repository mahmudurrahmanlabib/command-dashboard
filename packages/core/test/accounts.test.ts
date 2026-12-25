/**
 * Cloud accounts (resource type `account`) and the domain/server details that
 * point at them: name servers, auto-renew, login and plan. Links may only go
 * to accounts the person can see, holdings count only visible resources, and
 * an account's login never reaches AI clients.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  accountHoldings,
  aiSafeMetadata,
  createResource,
  getResource,
  listAccountOptions,
  readResourceDetails,
  resourceDetailsSchema,
  updateResource,
  type Principal,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = { owner: "usr_acowner", other: "usr_acother", orgA: "org_aca", orgB: "org_acb" };
const ui = (userId: string): Principal => ({ userId, via: "ui", isInstanceAdmin: false });
const ctxOf = (userId: string) => AuthContext.load(db, ui(userId));

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values([
    { id: ids.owner, name: "Ac Owner", email: "acowner@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.other, name: "Ac Other", email: "acother@test.test", role: "user", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.organization).values([
    { id: ids.orgA, name: "Ac A", slug: "ac-a", createdAt: now },
    { id: ids.orgB, name: "Ac B", slug: "ac-b", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "acm1", organizationId: ids.orgA, userId: ids.owner, role: "owner", createdAt: now },
    { id: "acm2", organizationId: ids.orgB, userId: ids.other, role: "owner", createdAt: now },
  ]);
});

afterAll(async () => {
  await pool.end();
});

describe("cloud accounts", () => {
  it("stores an account's login and plan, and lists it as an option", async () => {
    const ctx = await ctxOf(ids.owner);
    const id = await createResource(db, ctx, {
      organizationId: ids.orgA,
      type: "account",
      displayName: "Cloudflare · personal",
      hostingProvider: "Cloudflare",
      details: { login: "me@example.com", plan: "Free" },
    });
    const row = await getResource(db, ctx, id);
    expect(row.type).toBe("account");
    expect(readResourceDetails(row.metadata)).toMatchObject({ login: "me@example.com", plan: "Free" });
    const options = await listAccountOptions(db, ctx);
    expect(options.map((o) => o.id)).toContain(id);
  });

  it("links a domain to its registrar and DNS accounts, with name servers and auto-renew", async () => {
    const ctx = await ctxOf(ids.owner);
    const acct = await createResource(db, ctx, { organizationId: ids.orgA, type: "account", displayName: "Spaceship · personal", hostingProvider: "Spaceship" });
    const dns = await createResource(db, ctx, { organizationId: ids.orgA, type: "account", displayName: "Cloudflare · dns", hostingProvider: "Cloudflare" });
    const domain = await createResource(db, ctx, {
      organizationId: ids.orgA,
      type: "domain",
      displayName: "example-ac.com",
      expiresAt: "2027-06-29",
      details: { registrarAccountId: acct, dnsAccountId: dns, nameservers: ["NORAH.ns.cloudflare.com", "west.ns.cloudflare.com"], autoRenew: false },
    });
    const d = readResourceDetails((await getResource(db, ctx, domain)).metadata);
    expect(d).toMatchObject({ registrarAccountId: acct, dnsAccountId: dns, autoRenew: false });
    expect(d.nameservers).toEqual(["norah.ns.cloudflare.com", "west.ns.cloudflare.com"]);

    const holdings = await accountHoldings(db, ctx, [acct, dns]);
    expect(holdings[acct]).toMatchObject({ registrar: 1, dns: 0, total: 1 });
    expect(holdings[dns]).toMatchObject({ registrar: 0, dns: 1, total: 1 });
  });

  it("refuses links to something that isn't a visible account", async () => {
    const owner = await ctxOf(ids.owner);
    const other = await ctxOf(ids.other);
    const notAccount = await createResource(db, owner, { organizationId: ids.orgA, type: "server", displayName: "Ac server" });
    const hidden = await createResource(db, other, { organizationId: ids.orgB, type: "account", displayName: "Ac hidden account" });
    await expect(
      createResource(db, owner, { organizationId: ids.orgA, type: "domain", displayName: "bad-a.com", details: { registrarAccountId: notAccount } }),
    ).rejects.toThrow(/cloud account/);
    await expect(
      createResource(db, owner, { organizationId: ids.orgA, type: "domain", displayName: "bad-b.com", details: { dnsAccountId: hidden } }),
    ).rejects.toThrow(/cloud account/);
    // The same rule applies when editing, and a resource can't be its own account.
    const acct = await createResource(db, owner, { organizationId: ids.orgA, type: "account", displayName: "Ac self" });
    await expect(
      updateResource(db, owner, acct, { displayName: "Ac self", type: "account", details: { hostingAccountId: acct } }),
    ).rejects.toThrow(/itself/);
  });

  it("validates name servers and refuses key material as a login", () => {
    expect(resourceDetailsSchema.safeParse({ nameservers: ["not a host"] }).success).toBe(false);
    expect(resourceDetailsSchema.safeParse({ nameservers: ["ns1.example.com"] }).success).toBe(true);
    expect(resourceDetailsSchema.safeParse({ login: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKeyMaterial0000" }).success).toBe(false);
    expect(resourceDetailsSchema.safeParse({ registrarAccountId: "not-an-id" }).success).toBe(false);
  });

  it("keeps an account's login and links away from AI clients", () => {
    const meta = { manual: { login: "me@example.com", plan: "Free", nameservers: ["ns1.example.com"], autoRenew: true, registrarAccountId: "res_abc", notes: "secret-ish" } };
    const safe = aiSafeMetadata(meta);
    expect(safe.manual).toEqual({ plan: "Free", nameservers: ["ns1.example.com"], autoRenew: true });
  });
});
