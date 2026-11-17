/**
 * Shell read models (overview.ts): sidebar counts, the organized gauge, the
 * Today strip, and the Connections/Rules lists. They must apply the same
 * visibility rules as the catalog.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@command/db";
import { AuthContext, getActivity, getNavSummary, listConnections, listRules, redactHost, type Principal } from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = {
  admin: "usr_ovadmin",
  member: "usr_ovmember",
  orgA: "org_ova",
  orgB: "org_ovb",
  productA: "prd_ovaaaaaaaaaaaaa",
  shared: "con_ovshared0000000",
  ownedB: "con_ovownedb000000",
};
const ui = (userId: string, isInstanceAdmin = false): Principal => ({ userId, via: "ui", isInstanceAdmin });

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values([
    { id: ids.admin, name: "Ov Admin", email: "ovadmin@test.test", role: "admin", createdAt: now, updatedAt: now },
    { id: ids.member, name: "Ov Member", email: "ovmember@test.test", role: "user", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.organization).values([
    { id: ids.orgA, name: "Ov A", slug: "ov-a", createdAt: now },
    { id: ids.orgB, name: "Ov B", slug: "ov-b", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "ovm1", organizationId: ids.orgA, userId: ids.admin, role: "owner", createdAt: now },
    { id: "ovm2", organizationId: ids.orgB, userId: ids.admin, role: "owner", createdAt: now },
    { id: "ovm3", organizationId: ids.orgB, userId: ids.member, role: "member", createdAt: now },
  ]);
  await db.insert(schema.product).values({ id: ids.productA, organizationId: ids.orgA, name: "Ov Alpha", slug: "ov-alpha" });
  await db.insert(schema.connection).values([
    { id: ids.shared, provider: "cloudflare", name: "Ov shared CF", lastSyncAt: now, config: { accountId: "acct-ov" } },
    { id: ids.ownedB, provider: "docker", name: "Ov docker B", ownerOrganizationId: ids.orgB, lastSyncAt: now },
  ]);
  const res = (id: string, extra: Partial<typeof schema.resource.$inferInsert>) =>
    db.insert(schema.resource).values({ id, type: "domain", displayName: id, source: "connector", createdVia: "system", ...extra });
  await res("res_ova1aaaaaaaaaaaa", { organizationId: ids.orgA, productId: ids.productA, connectionId: ids.shared, externalId: "ov1" });
  await res("res_ovb1bbbbbbbbbbbb", { organizationId: ids.orgB, type: "container", connectionId: ids.ownedB, externalId: "ov2" });
  await res("res_ovb2bbbbbbbbbbbb", { organizationId: ids.orgB, type: "container", connectionId: ids.ownedB, externalId: "ov3", status: "missing" });
  await res("res_ovun1uuuuuuuuuuu", { connectionId: ids.shared, externalId: "ov4" });
  await res("res_ovun2uuuuuuuuuuu", { connectionId: ids.shared, externalId: "ov5" });
  await db.insert(schema.rule).values({
    id: "rul_ovaaaaaaaaaaaaa",
    organizationId: ids.orgA,
    productId: ids.productA,
    name: "Ov rule",
    match: { connectionId: ids.shared, conditions: [{ fact: "cloudflare.accountId", op: "equals", value: "acct-ov" }] },
    createdVia: "ui",
    createdByUserId: ids.admin,
  });
});

afterAll(async () => {
  await pool.end();
});

describe("shell read models", () => {
  it("counts per organization, Unassigned and the organized gauge for an instance admin", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin, true));
    const s = await getNavSummary(db, ctx);
    expect(s.orgs[ids.orgA]).toMatchObject({ products: 1, resources: 1, rules: 1 });
    expect(s.orgs[ids.orgB]).toMatchObject({ resources: 2, connections: 1 });
    // Other test files share the database, so check at least our own rows.
    expect(s.unassigned).toBeGreaterThanOrEqual(2);
    expect(s.organized).toBeGreaterThanOrEqual(3);
    expect(s.totalResources).toBe(s.organized + s.unassigned);
    expect(s.missing).toBeGreaterThanOrEqual(1);
  });

  it("shows a member only their organization: no Unassigned, no connections, no other org's rules", async () => {
    const ctx = await AuthContext.load(db, ui(ids.member));
    const s = await getNavSummary(db, ctx);
    expect(Object.keys(s.orgs)).toEqual([ids.orgB]);
    expect(s.unassigned).toBe(0);
    expect(s.totalResources).toBe(2);
    // Members don't hold connection:read, so they see no connections or syncs at all.
    expect(await listConnections(db, ctx)).toEqual([]);
    expect((await getActivity(db, ctx)).filter((e) => e.kind === "sync")).toEqual([]);
    expect(await listRules(db, ctx, ids.orgA)).toEqual([]);
  });

  it("lists rules with how many resources each placed, and never returns connection credentials", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin, true));
    const rules = await listRules(db, ctx, ids.orgA);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ productName: "Ov Alpha", placed: 0 });
    const conns = await listConnections(db, ctx);
    expect(conns.find((c) => c.id === ids.ownedB)).toMatchObject({ resources: 2, missing: 1, manageable: true });
    const shared = conns.find((c) => c.id === ids.shared)!;
    expect(shared).toMatchObject({ unassigned: 2, manageable: true });
    expect(Object.keys(shared)).not.toContain("credentialCiphertext");
    expect(shared.config).toMatchObject({ accountId: "acct-ov" });
  });

  it("reports today's syncs with what each connection found", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin, true));
    const events = await getActivity(db, ctx);
    const sync = events.find((e) => e.kind === "sync" && e.connectionId === ids.shared);
    expect(sync).toBeDefined();
    if (sync?.kind === "sync") expect(sync.found).toEqual([{ type: "domain", count: 3 }]);
  });

  it("never shows credentials embedded in a connection host", () => {
    expect(redactHost("tcp://deploy:s3cret@docker.test:2376")).toBe("tcp://••••@docker.test:2376");
    expect(redactHost("deploy:s3cret@docker.test")).toBe("••••@docker.test");
    expect(redactHost("demo-host-1")).toBe("demo-host-1");
    expect(redactHost(42)).toBeUndefined();
  });
});
