/**
 * Home and dashboard read models (home.ts): per-organization health,
 * pending change sets by organization, down-resource context, dashboard
 * summaries and members. They must apply the same visibility rules as the
 * catalog and change sets.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  createDashboard,
  getDashboardEditor,
  getOrgHealthRollup,
  getPendingByOrg,
  getRecentlyResolvedIncidents,
  getResourceHealthContext,
  listDashboardSummaries,
  listOrgMembers,
  proposeChangeSet,
  type Principal,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = {
  admin: "usr_hmadmin",
  member: "usr_hmmember",
  orgA: "org_hma",
  orgB: "org_hmb",
  productA: "prd_hmaaaaaaaaaaaaa",
  conn: "con_hmshared000000",
  appA: "res_hmappaaaaaaaaaa",
  appB: "res_hmappbbbbbbbbbb",
  loose: "res_hmlooseuuuuuuuu",
};
// Nobody here is an instance admin, and the connection belongs to org A, so other test files never see these rows.
const ui = (userId: string): Principal => ({ userId, via: "ui", isInstanceAdmin: false });
const HOUR = 3_600_000;

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values([
    { id: ids.admin, name: "Hm Admin", email: "hmadmin@test.test", username: "hm-admin", role: "user", createdAt: now, updatedAt: now },
    { id: ids.member, name: "Hm Member", email: "hmmember@test.test", username: "hm-member", role: "user", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.organization).values([
    { id: ids.orgA, name: "Hm A", slug: "hm-a", createdAt: now },
    { id: ids.orgB, name: "Hm B", slug: "hm-b", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "hmm1", organizationId: ids.orgA, userId: ids.admin, role: "owner", createdAt: now },
    { id: "hmm2", organizationId: ids.orgB, userId: ids.admin, role: "owner", createdAt: now },
    { id: "hmm3", organizationId: ids.orgB, userId: ids.member, role: "member", createdAt: now },
  ]);
  await db.insert(schema.product).values({ id: ids.productA, organizationId: ids.orgA, name: "Hm Alpha", slug: "hm-alpha" });
  await db.insert(schema.connection).values({ id: ids.conn, provider: "cloudflare", name: "Hm CF", ownerOrganizationId: ids.orgA, lastSyncAt: now });
  const res = (id: string, extra: Partial<typeof schema.resource.$inferInsert>) =>
    db.insert(schema.resource).values({ id, type: "application", displayName: id, source: "manual", createdVia: "ui", ...extra });
  await res(ids.appA, { organizationId: ids.orgA, productId: ids.productA, hostingProvider: "Hetzner", hostingRegion: "fsn1" });
  await res(ids.appB, { organizationId: ids.orgB });
  await res(ids.loose, { type: "domain", source: "connector", createdVia: "system", connectionId: ids.conn, externalId: "hm-loose", expiresAt: new Date(Date.now() + 12 * 24 * HOUR) });

  // App A: up for a day, then down for the last two checks. App B: always up.
  const t = Date.now();
  const checks = [];
  for (let i = 0; i < 6; i++) {
    checks.push({ id: `chk_hma_${i}`, resourceId: ids.appA, checkedAt: new Date(t - i * HOUR), ok: i >= 2, latencyMs: 100, statusCode: i >= 2 ? 200 : 502 });
    checks.push({ id: `chk_hmb_${i}`, resourceId: ids.appB, checkedAt: new Date(t - i * HOUR), ok: true, latencyMs: 80, statusCode: 200 });
  }
  await db.insert(schema.uptimeCheck).values(checks);
  await db.insert(schema.incident).values([
    { id: "inc_hm_open", resourceId: ids.appA, title: "Hm A is down", severity: "critical", status: "open", startedAt: new Date(t - 2 * HOUR) },
    { id: "inc_hm_done", resourceId: ids.appA, title: "Hm A was slow", severity: "warning", status: "resolved", startedAt: new Date(t - 30 * HOUR), resolvedAt: new Date(t - 29 * HOUR) },
  ]);

  const adminCtx = await AuthContext.load(db, ui(ids.admin));
  await proposeChangeSet(db, adminCtx, {
    title: "Hm: place the loose domain",
    operations: [{ op: "assign_resource", resourceId: ids.loose, organizationId: ids.orgA, productId: ids.productA }],
  });
});

afterAll(async () => {
  await pool.end();
});

describe("home read models", () => {
  it("rolls up uptime and open issues per organization", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin));
    const rollup = await getOrgHealthRollup(db, ctx, { days: 30 });
    expect(rollup[ids.orgA]).toMatchObject({ uptimePct: 66.67, openIssues: 1, critical: 1 });
    expect(rollup[ids.orgB]).toMatchObject({ uptimePct: 100, openIssues: 0 });
  });

  it("never shows a member another organization's health", async () => {
    const ctx = await AuthContext.load(db, ui(ids.member));
    const rollup = await getOrgHealthRollup(db, ctx);
    expect(rollup[ids.orgA]).toBeUndefined();
    expect(rollup[ids.orgB]?.uptimePct).toBe(100);
  });

  it("lists what pending change sets would bring to each organization", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin));
    const pending = await getPendingByOrg(db, ctx);
    const a = pending[ids.orgA]!;
    expect(a.proposals).toHaveLength(1);
    expect(a.newResources).toBe(1);
    expect(a.resources[0]).toMatchObject({ resourceId: ids.loose, productId: ids.productA, currentOrganizationId: null, type: "domain" });
    expect(a.resources[0]!.expiresAt).not.toBeNull();
    expect(pending[ids.orgB]).toBeUndefined();
  });

  it("hides pending change sets from people who can't review them", async () => {
    const ctx = await AuthContext.load(db, ui(ids.member));
    expect(await getPendingByOrg(db, ctx)).toEqual({});
  });

  it("explains why a resource is down, and only for visible resources", async () => {
    const admin = await AuthContext.load(db, ui(ids.admin));
    const c = await getResourceHealthContext(db, admin, [ids.appA, ids.appB]);
    expect(c[ids.appA]).toMatchObject({ lastOk: false, lastStatusCode: 502, hostingProvider: "Hetzner", hostingRegion: "fsn1", organizationId: ids.orgA });
    // The failure streak started with the second-newest check.
    expect(new Date(c[ids.appA]!.downSince!).getTime()).toBeLessThan(Date.now() - 0.5 * HOUR);
    expect(c[ids.appB]).toMatchObject({ lastOk: true, downSince: null });
    const member = await AuthContext.load(db, ui(ids.member));
    expect(await getResourceHealthContext(db, member, [ids.appA])).toEqual({});
  });

  it("lists recently resolved incidents in scope", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin));
    const resolved = await getRecentlyResolvedIncidents(db, ctx, { organizationId: ids.orgA }, { days: 7 });
    expect(resolved.map((r) => r.id)).toEqual(["inc_hm_done"]);
    expect(await getRecentlyResolvedIncidents(db, ctx, { organizationId: ids.orgB })).toEqual([]);
  });

  it("summarizes dashboards with who edited them", async () => {
    const ctx = await AuthContext.load(db, ui(ids.admin));
    const id = await createDashboard(db, ctx, { organizationId: ids.orgA, title: "Hm board", template: "blank" });
    const [d] = await listDashboardSummaries(db, ctx, ids.orgA);
    expect(d).toMatchObject({ id, title: "Hm board", sections: ["Overview"], widgets: 1, widgetTypes: { clock: 1 } });
    expect(d!.editedBy?.userId).toBe(ids.admin);
    expect((await getDashboardEditor(db, ctx, id))?.name).toBe("Hm Admin");
    const member = await AuthContext.load(db, ui(ids.member));
    expect(await listDashboardSummaries(db, member, ids.orgA)).toEqual([]);
    await expect(getDashboardEditor(db, member, id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("lists members only to people in the organization", async () => {
    const admin = await AuthContext.load(db, ui(ids.admin));
    expect((await listOrgMembers(db, admin, ids.orgB)).map((m) => m.username).sort()).toEqual(["hm-admin", "hm-member"]);
    const member = await AuthContext.load(db, ui(ids.member));
    await expect(listOrgMembers(db, member, ids.orgA)).rejects.toMatchObject({ code: "not_found" });
  });
});
