/**
 * Integration tests against a real PostgreSQL database. They cover the PRD's
 * security acceptance criteria: AC-04 tenant isolation, AC-09/AC-10 change
 * sets, AC-11 one authorization path, plus 18.4 security cases.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createDb, newId, schema, type Database } from "@command/db";
import {
  AuthContext,
  CommandError,
  approveChangeSet,
  getResource,
  proposeChangeSet,
  saveDashboardLayout,
  searchResources,
  setAiAccess,
  getOrganizingContext,
  normalizeLayout,
  ruleMatchSchema,
  type Principal,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = {
  admin: "usr_admin",
  alice: "usr_alice", // editor in A
  bob: "usr_bob", // member in B only
  orgA: "org_a",
  orgB: "org_b",
  productA: "prd_aaaaaaaaaaaaaaaa",
  productB: "prd_bbbbbbbbbbbbbbbb",
  resA: "res_aaaaaaaaaaaaaaaa",
  resB: "res_bbbbbbbbbbbbbbbb",
  conn: "con_cccccccccccccccc",
  un1: "res_un1un1un1un1un1u",
  un2: "res_un2un2un2un2un2u",
  un3: "res_un3un3un3un3un3u",
  dash: "dsh_aaaaaaaaaaaaaaaa",
};

const ui = (userId: string, isInstanceAdmin = false): Principal => ({ userId, via: "ui", isInstanceAdmin });
const ai = (userId: string, scopes: string[], isInstanceAdmin = false): Principal => ({
  userId,
  via: "mcp",
  clientId: "client_test",
  scopes: new Set(scopes),
  isInstanceAdmin,
});
const ALL_SCOPES = ["resource:read", "resource:organize", "dashboard:read", "dashboard:write", "integration:metadata:read"];
const ctxFor = (p: Principal) => AuthContext.load(db, p);

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  for (const [id, role] of [
    [ids.admin, "admin"],
    [ids.alice, "user"],
    [ids.bob, "user"],
  ] as const) {
    await db.insert(schema.user).values({ id, name: id, email: `${id}@test.test`, role, createdAt: now, updatedAt: now });
  }
  await db.insert(schema.organization).values([
    { id: ids.orgA, name: "Org A", slug: "org-a", createdAt: now },
    { id: ids.orgB, name: "Org B", slug: "org-b", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "m1", organizationId: ids.orgA, userId: ids.admin, role: "owner", createdAt: now },
    { id: "m2", organizationId: ids.orgB, userId: ids.admin, role: "owner", createdAt: now },
    { id: "m3", organizationId: ids.orgA, userId: ids.alice, role: "editor", createdAt: now },
    { id: "m4", organizationId: ids.orgB, userId: ids.bob, role: "member", createdAt: now },
  ]);
  await db.insert(schema.product).values([
    { id: ids.productA, organizationId: ids.orgA, name: "Alpha", slug: "alpha" },
    { id: ids.productB, organizationId: ids.orgB, name: "Beta", slug: "beta" },
  ]);
  await db.insert(schema.connection).values({ id: ids.conn, provider: "cloudflare", name: "Shared CF" });
  const res = (id: string, extra: Partial<typeof schema.resource.$inferInsert>) =>
    db.insert(schema.resource).values({ id, type: "domain", displayName: id, source: "connector", createdVia: "system", ...extra });
  await res(ids.resA, { organizationId: ids.orgA, productId: ids.productA, source: "manual", type: "application", url: "https://a.test" });
  await res(ids.resB, { organizationId: ids.orgB, productId: ids.productB, source: "manual", type: "application", url: "https://b.test" });
  await res(ids.un1, { connectionId: ids.conn, externalId: "z1", metadata: { cloudflare: { accountId: "acct-a" } } });
  await res(ids.un2, { connectionId: ids.conn, externalId: "z2", metadata: { cloudflare: { accountId: "acct-a" } } });
  await res(ids.un3, { connectionId: ids.conn, externalId: "z3", metadata: { cloudflare: { accountId: "acct-b" } } });
  await db.insert(schema.workspace).values({ id: "wsp_aaaaaaaaaaaaaaaa", organizationId: ids.orgA, name: "General", slug: "general" });
  const { layout } = normalizeLayout({ sections: [{ id: "sec_aaaaaaaaaaaaaaaa", title: "Apps" }], widgets: [{ id: "wid_aaaaaaaaaaaaaaaa", section: "sec_aaaaaaaaaaaaaaaa", type: "app-link", resourceId: ids.resA, config: {} }] });
  await db.insert(schema.dashboard).values({ id: ids.dash, organizationId: ids.orgA, workspaceId: "wsp_aaaaaaaaaaaaaaaa", title: "A board", layout: layout!, revision: 1 });
});

afterAll(async () => {
  await pool.end();
});

describe("tenant isolation (AC-04, AC-07, AC-11)", () => {
  it("a member of B never sees A's resources in search, lookup or AI context", async () => {
    const bob = await ctxFor(ui(ids.bob));
    const { items } = await searchResources(db, bob, { limit: 200 });
    expect(items.map((r) => r.id)).toEqual([ids.resB]);
    await expect(getResource(db, bob, ids.resA)).rejects.toMatchObject({ code: "not_found" });
    // Changing the organization id in the request doesn't help.
    const forged = await searchResources(db, bob, { organizationId: ids.orgA });
    expect(forged.total).toBe(0);
  });

  it("gives the same answer over MCP as in the UI", async () => {
    const viaUi = await searchResources(db, await ctxFor(ui(ids.bob)), {});
    const viaMcp = await searchResources(db, await ctxFor(ai(ids.bob, ALL_SCOPES)), {});
    expect(viaMcp.items.map((r) => r.id)).toEqual(viaUi.items.map((r) => r.id));
  });

  it("shows Unassigned resources only to people who manage the connection", async () => {
    const alice = await searchResources(db, await ctxFor(ui(ids.alice)), { unassigned: true });
    expect(alice.total).toBe(0);
    // Other test files add shared connections too; count only this file's own.
    const admin = await searchResources(db, await ctxFor(ui(ids.admin, true)), { unassigned: true, limit: 200 });
    expect(admin.items.filter((r) => r.connectionId === ids.conn)).toHaveLength(3);
  });

  it("over MCP, needs resource:organize to see Unassigned", async () => {
    const readOnly = await searchResources(db, await ctxFor(ai(ids.admin, ["resource:read"], true)), { unassigned: true });
    expect(readOnly.total).toBe(0);
  });
});

describe("change sets (AC-09, AC-10)", () => {
  it("validates, previews and changes nothing until a human approves", async () => {
    const aiCtx = await ctxFor(ai(ids.admin, ALL_SCOPES, true));
    const cs = await proposeChangeSet(db, aiCtx, {
      title: "Organize",
      idempotencyKey: "test-organize-1",
      operations: [
        { op: "create_product", ref: "$gamma", organizationId: ids.orgA, name: "Gamma" },
        { op: "assign_resource", resourceId: ids.un1, organizationId: ids.orgA, productId: "$gamma", reason: "account acct-a" },
        {
          op: "create_rule",
          organizationId: ids.orgA,
          productId: "$gamma",
          name: "acct-a domains",
          match: { connectionId: ids.conn, resourceType: "domain", conditions: [{ fact: "cloudflare.accountId", op: "equals", value: "acct-a" }] },
        },
      ],
    });
    expect(cs.status).toBe("pending");
    expect(cs.validation.ok).toBe(true);
    expect(cs.validation.operations[1]!.summary).toContain("Org A / Gamma");

    const [stillUnassigned] = await db.select().from(schema.resource).where(eq(schema.resource.id, ids.un1));
    expect(stillUnassigned!.organizationId).toBeNull();

    // Retrying with the same idempotency key returns the same change set.
    const again = await proposeChangeSet(db, aiCtx, { title: "Organize", idempotencyKey: "test-organize-1", operations: [{ op: "create_product", organizationId: ids.orgA, name: "X" }] });
    expect(again.id).toBe(cs.id);
    expect(again.deduplicated).toBe(true);

    // An AI client can't approve.
    await expect(approveChangeSet(db, aiCtx, cs.id)).rejects.toBeInstanceOf(CommandError);

    const result = await approveChangeSet(db, await ctxFor(ui(ids.admin, true)), cs.id);
    expect(result.status).toBe("applied");
    // The rule picked up the other acct-a domain (un2) but not acct-b (un3).
    expect(result.rulesAssigned).toBe(1);
    const rows = await db.select().from(schema.resource).where(eq(schema.resource.connectionId, ids.conn));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[ids.un1]!.assignedVia).toBe("ai");
    expect(byId[ids.un2]!.assignedVia).toBe("rule");
    expect(byId[ids.un2]!.productId).toBe(cs.validation.refs.$gamma);
    expect(byId[ids.un3]!.organizationId).toBeNull();
  });

  it("rejects writes the AI's scopes don't cover", async () => {
    const readOnly = await ctxFor(ai(ids.admin, ["resource:read", "dashboard:read"], true));
    const cs = await proposeChangeSet(db, readOnly, { title: "x", operations: [{ op: "create_product", organizationId: ids.orgA, name: "Nope" }] });
    expect(cs.status).toBe("invalid");
  });

  it("respects per-organization AI access", async () => {
    await setAiAccess(db, await ctxFor(ui(ids.admin)), ids.orgB, "read");
    const aiCtx = await ctxFor(ai(ids.admin, ALL_SCOPES, true));
    const cs = await proposeChangeSet(db, aiCtx, { title: "x", operations: [{ op: "create_product", organizationId: ids.orgB, name: "Nope" }] });
    expect(cs.status).toBe("invalid");
    expect(cs.validation.operations[0]!.errors.join(" ")).toMatch(/read-only/);

    await setAiAccess(db, await ctxFor(ui(ids.admin)), ids.orgB, "off");
    const context = await getOrganizingContext(db, await ctxFor(ai(ids.admin, ALL_SCOPES, true)));
    expect(context.organizations.find((o) => o.id === ids.orgB)).toBeUndefined();
    const { items } = await searchResources(db, await ctxFor(ai(ids.admin, ALL_SCOPES, true)), {});
    expect(items.some((r) => r.organizationId === ids.orgB)).toBe(false);
    await setAiAccess(db, await ctxFor(ui(ids.admin)), ids.orgB, "read_write");
  });

  it("refuses cross-organization references", async () => {
    const aiCtx = await ctxFor(ai(ids.admin, ALL_SCOPES, true));
    const cs = await proposeChangeSet(db, aiCtx, {
      title: "x",
      operations: [
        { op: "assign_resource", resourceId: ids.un3, organizationId: ids.orgA, productId: ids.productB },
        {
          op: "create_dashboard",
          organizationId: ids.orgA,
          title: "Leaky",
          layout: { sections: [{ title: "S" }], widgets: [{ section: "S", type: "app-link", resourceId: ids.resB, config: {} }] },
        },
      ],
    });
    expect(cs.status).toBe("invalid");
    expect(cs.validation.operations[0]!.errors.join(" ")).toMatch(/another organization/);
    expect(cs.validation.operations[1]!.errors.join(" ")).toMatch(/not this dashboard's organization/);
  });

  it("an editor in A can't act in B, even with every scope", async () => {
    const aliceAi = await ctxFor(ai(ids.alice, ALL_SCOPES));
    const cs = await proposeChangeSet(db, aliceAi, { title: "x", operations: [{ op: "assign_resource", resourceId: ids.resB, organizationId: ids.orgA }] });
    expect(cs.status).toBe("invalid");
    expect(cs.validation.operations[0]!.errors.join(" ")).toMatch(/not found/);
  });

  it("detects a concurrent dashboard edit between proposal and approval", async () => {
    const aiCtx = await ctxFor(ai(ids.admin, ALL_SCOPES, true));
    const cs = await proposeChangeSet(db, aiCtx, {
      title: "Rename board",
      operations: [{ op: "update_dashboard", dashboardId: ids.dash, baseRevision: 1, title: "Renamed by AI" }],
    });
    expect(cs.status).toBe("pending");
    // A person edits the dashboard in the meantime.
    const [d] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, ids.dash));
    await saveDashboardLayout(db, await ctxFor(ui(ids.admin)), { dashboardId: ids.dash, baseRevision: 1, layout: { schemaVersion: 1, sections: (d!.layout as { sections: [] }).sections, widgets: [] } });
    const result = await approveChangeSet(db, await ctxFor(ui(ids.admin, true)), cs.id);
    expect(result.status).toBe("conflict");
    const [after] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, ids.dash));
    expect(after!.title).toBe("A board");
  });

  it("saving against a stale revision in the editor is a conflict, never an overwrite", async () => {
    await expect(
      saveDashboardLayout(db, await ctxFor(ui(ids.alice)), { dashboardId: ids.dash, baseRevision: 1, layout: { schemaVersion: 1, sections: [], widgets: [] } }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("rules", () => {
  it("can't match on display names", () => {
    const parsed = ruleMatchSchema.safeParse({ connectionId: ids.conn, conditions: [{ fact: "displayName", op: "equals", value: "atlas" }] });
    expect(parsed.success).toBe(false);
  });
});

describe("audit (FR-RBAC-007)", () => {
  it("records AI-originated writes with the client identity", async () => {
    // People can assign by hand too (via "ui"), so look at the AI-originated rows only.
    const rows = await db.select().from(schema.auditEvent).where(and(eq(schema.auditEvent.action, "resource.assigned"), eq(schema.auditEvent.via, "mcp")));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.actorClientId).toBe("client_test");
    expect(rows[0]!.via).toBe("mcp");
  });
});

void newId;
