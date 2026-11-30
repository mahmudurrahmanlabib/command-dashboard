/**
 * An organization's page is its own Overview dashboard: created once from a
 * suggested layout, one per organization and one per product, and after that
 * an ordinary dashboard people reshape (KPI widgets show the numbers chosen).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import { AuthContext, createDashboard, ensureOverviewDashboard, getDashboard, getNavSummary, listDashboards, overviewLayout, saveDashboardLayout, type Principal } from "../src/index";
import { WIDGETS } from "../src/widgets";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = { owner: "usr_odbowner", viewer: "usr_odbviewer", outsider: "usr_odboutsider", org: "org_odba", other: "org_odbb", product: "prd_odbaaaaaaaaaaaa" };
const ctxOf = (userId: string) => AuthContext.load(db, { userId, via: "ui", isInstanceAdmin: false } satisfies Principal);

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values([
    { id: ids.owner, name: "Ov Owner", email: "ovowner-odb@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.viewer, name: "Ov Viewer", email: "ovviewer-odb@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.outsider, name: "Ov Outsider", email: "ovoutsider-odb@test.test", role: "user", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.organization).values([
    { id: ids.org, name: "Ov A", slug: "odb-a", createdAt: now },
    { id: ids.other, name: "Ov B", slug: "odb-b", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "odbm1", organizationId: ids.org, userId: ids.owner, role: "owner", createdAt: now },
    { id: "odbm2", organizationId: ids.org, userId: ids.viewer, role: "viewer", createdAt: now },
    { id: "odbm3", organizationId: ids.other, userId: ids.outsider, role: "owner", createdAt: now },
  ]);
  await db.insert(schema.product).values({ id: ids.product, organizationId: ids.org, name: "Ov Alpha", slug: "odb-alpha" });
});

afterAll(async () => {
  await pool.end();
});

describe("organization overview dashboards", () => {
  it("creates the overview once, from a valid layout, even when a viewer opens it first", async () => {
    const viewer = await ctxOf(ids.viewer);
    const first = await ensureOverviewDashboard(db, viewer, { organizationId: ids.org });
    const again = await ensureOverviewDashboard(db, await ctxOf(ids.owner), { organizationId: ids.org });
    expect(again).toBe(first);

    const [row] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, first));
    expect(row!.overviewOf).toBe(ids.org);
    const d = await getDashboard(db, viewer, first);
    expect(d.canEdit).toBe(false);
    const types = d.layout.widgets.map((w) => w.type);
    expect(types).toContain("business-kpis");
    expect(types).not.toContain("product-summary");
    expect(d.layout.sections.map((s) => s.title)).toEqual(["Money", "Growth", "Operations", "Schedule and activity"]);
    for (const w of d.layout.widgets) expect(WIDGETS.get(w.type)!.config.safeParse(w.config).success).toBe(true);
  });

  it("gives each product its own overview, scoped to that product", async () => {
    const owner = await ctxOf(ids.owner);
    const org = await ensureOverviewDashboard(db, owner, { organizationId: ids.org });
    const prod = await ensureOverviewDashboard(db, owner, { organizationId: ids.org, productId: ids.product });
    expect(prod).not.toBe(org);
    const d = await getDashboard(db, owner, prod);
    expect(d.dashboard.title).toBe("Ov Alpha overview");
    expect(d.layout.sections.some((s) => s.title === "Products")).toBe(false);
    const scoped = d.layout.widgets.filter((w) => w.type !== "integration-health");
    expect(scoped.every((w) => (w.config as { productId?: string }).productId === ids.product)).toBe(true);
  });

  it("keeps what people change, including which numbers a KPI widget shows", async () => {
    const owner = await ctxOf(ids.owner);
    const id = await ensureOverviewDashboard(db, owner, { organizationId: ids.org });
    const d = await getDashboard(db, owner, id);
    const money = d.layout.widgets.find((w) => w.type === "business-kpis")!;
    const layout = {
      schemaVersion: 1 as const,
      sections: [{ id: money.sectionId, title: "Money" }],
      widgets: [{ id: money.id, section: money.sectionId, type: money.type, config: { ...money.config, kpis: ["mrr", "support_tickets_open"] }, position: money.position }],
    };
    await saveDashboardLayout(db, owner, { dashboardId: id, baseRevision: d.dashboard.revision, layout });
    expect(await ensureOverviewDashboard(db, owner, { organizationId: ids.org })).toBe(id);
    const after = await getDashboard(db, owner, id);
    expect(after.layout.widgets).toHaveLength(1);
    expect((after.layout.widgets[0]!.config as { kpis: string[] }).kpis).toEqual(["mrr", "support_tickets_open"]);
    expect(Object.keys(after.data.extra[money.id] as object)).toContain("kpis");
  });

  it("keeps overviews out of the dashboards list and counts, and says what they are", async () => {
    const owner = await ctxOf(ids.owner);
    const overview = await ensureOverviewDashboard(db, owner, { organizationId: ids.org });
    const made = await createDashboard(db, owner, { organizationId: ids.org, title: "Ops", template: "blank" });
    const listed = (await listDashboards(db, owner, ids.org)).map((d) => d.id);
    expect(listed).toContain(made);
    expect(listed).not.toContain(overview);
    expect((await getNavSummary(db, owner)).orgs[ids.org]!.dashboards).toBe(1);
    expect((await getDashboard(db, owner, overview)).dashboard.overviewOf).toBe(ids.org);
    expect((await getDashboard(db, owner, made)).dashboard.overviewOf).toBeNull();
  });

  it("starts a personal space and its products from health and schedule, not company money", () => {
    for (const layout of [overviewLayout({ personal: true }), overviewLayout({ personal: true, productId: ids.product })]) {
      expect(layout.sections.map((s) => s.title)).toEqual(["Health", "Schedule and activity"]);
      expect(layout.widgets.some((w) => w.type === "business-kpis")).toBe(false);
      for (const w of layout.widgets) expect(WIDGETS.get(w.type)!.config.safeParse(w.config).success).toBe(true);
    }
    expect(overviewLayout({ personal: true, productId: ids.product }).widgets.every((w) => (w.config as { productId?: string }).productId === ids.product)).toBe(true);
  });

  it("refuses KPI keys that don't exist, and people outside the organization", async () => {
    expect(WIDGETS.get("business-kpis")!.config.safeParse({ kpis: ["made_up"] }).success).toBe(false);
    const outsider = await ctxOf(ids.outsider);
    await expect(ensureOverviewDashboard(db, outsider, { organizationId: ids.org })).rejects.toMatchObject({ code: "not_found" });
    await expect(ensureOverviewDashboard(db, await ctxOf(ids.owner), { organizationId: ids.org, productId: "prd_nopenopenopenope" })).rejects.toMatchObject({ code: "not_found" });
  });
});
