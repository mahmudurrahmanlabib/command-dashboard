/**
 * Hand-written resource details, editing, removal, the monthly-cost total and
 * a resource's own icon. All of it must respect the same visibility rules as
 * the catalog, and none of it is open to AI clients.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  aiSafeMetadata,
  assignResources,
  createDashboard,
  createResource,
  deleteResource,
  getMedia,
  getMonthlyCost,
  getResource,
  getResourceOverview,
  parseStoredLayout,
  readResourceDetails,
  saveDashboardLayout,
  setLogo,
  syncConnection,
  updateResource,
  type Principal,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = { owner: "usr_raowner", viewer: "usr_raviewer", outsider: "usr_raoutsider", orgA: "org_raa", orgB: "org_rab", product: "prd_raaaaaaaaaaaaaaa", conn: "con_raaaaaaaaaaaaaaa" };
const ui = (userId: string): Principal => ({ userId, via: "ui", isInstanceAdmin: false });
const ctxOf = (userId: string, via: "ui" | "mcp" = "ui") =>
  AuthContext.load(db, via === "ui" ? ui(userId) : { userId, via: "mcp", clientId: "ra-client", scopes: new Set(["resource:read", "resource:organize"]), isInstanceAdmin: false });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values([
    { id: ids.owner, name: "Ra Owner", email: "raowner@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.viewer, name: "Ra Viewer", email: "raviewer@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.outsider, name: "Ra Outsider", email: "raoutsider@test.test", role: "user", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.organization).values([
    { id: ids.orgA, name: "Ra A", slug: "ra-a", createdAt: now },
    { id: ids.orgB, name: "Ra B", slug: "ra-b", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "ram1", organizationId: ids.orgA, userId: ids.owner, role: "owner", createdAt: now },
    { id: "ram2", organizationId: ids.orgB, userId: ids.owner, role: "owner", createdAt: now },
    { id: "ram3", organizationId: ids.orgA, userId: ids.viewer, role: "viewer", createdAt: now },
    { id: "ram4", organizationId: ids.orgB, userId: ids.outsider, role: "owner", createdAt: now },
  ]);
  await db.insert(schema.product).values({ id: ids.product, organizationId: ids.orgA, name: "Ra Alpha", slug: "ra-alpha" });
  await db.insert(schema.connection).values({ id: ids.conn, provider: "docker", name: "Ra docker", ownerOrganizationId: ids.orgA });
});

afterAll(async () => {
  await pool.end();
});

const server = (extra: Record<string, unknown> = {}) => ({
  organizationId: ids.orgA,
  productId: ids.product,
  type: "server" as const,
  displayName: "Ra support server",
  hostingProvider: "Azure",
  hostingRegion: "israelcentral",
  expiresAt: "2027-01-31",
  details: { address: "10.0.0.7", sshUser: "labib", sshPort: 22, sshKeyName: "ra-laptop", os: "Ubuntu", cost: 42.5, currency: "usd", tags: ["chatwoot", "support"] },
  ...extra,
});

describe("hand-written details", () => {
  it("stores a server's details apart from provider facts", async () => {
    const ctx = await ctxOf(ids.owner);
    const id = await createResource(db, ctx, server());
    const row = await getResource(db, ctx, id);
    expect(readResourceDetails(row.metadata)).toMatchObject({ address: "10.0.0.7", sshUser: "labib", sshKeyName: "ra-laptop", cost: 42.5, billingPeriod: "monthly", currency: "USD", tags: ["chatwoot", "support"] });
    expect(row.hostingProvider).toBe("Azure");
    expect(row.expiresAt?.toISOString().slice(0, 10)).toBe("2027-01-31");
    const overview = await getResourceOverview(db, ctx, id);
    expect(overview.details.address).toBe("10.0.0.7");
    expect(overview.canChange).toBe(true);
    // The details card shows them; the provider-facts table must not.
    expect(overview.facts.some((f) => f.key.startsWith("manual"))).toBe(false);
  });

  it("refuses key material in place of a key name", async () => {
    const ctx = await ctxOf(ids.owner);
    await expect(createResource(db, ctx, server({ details: { sshKeyName: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeFakeFakeFake" } }))).rejects.toThrow();
    await expect(createResource(db, ctx, server({ details: { address: "https://example.test/x y" } }))).rejects.toThrow();
  });

  it("keeps addresses, sign-in details, costs and notes away from AI clients", () => {
    const safe = aiSafeMetadata({ docker: { host: "h1" }, manual: { address: "10.0.0.7", sshUser: "labib", sshKeyName: "k", cost: 9, currency: "USD", notes: "n", os: "Ubuntu", tags: ["a"] } });
    expect(safe).toEqual({ docker: { host: "h1" }, manual: { os: "Ubuntu", tags: ["a"] } });
  });

  it("lets an editor change them, and nobody else", async () => {
    const owner = await ctxOf(ids.owner);
    const id = await createResource(db, owner, server({ displayName: "Ra editable" }));
    const input = { displayName: "Ra renamed", type: "server" as const, url: "", description: "", hostingProvider: "Hetzner", hostingRegion: "", expiresAt: "", details: { address: "ra.example.test", cost: 120, billingPeriod: "yearly" as const, currency: "EUR" } };
    await expect(updateResource(db, await ctxOf(ids.viewer), id, input)).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateResource(db, await ctxOf(ids.outsider), id, input)).rejects.toMatchObject({ code: "not_found" });
    await expect(updateResource(db, await ctxOf(ids.owner, "mcp"), id, input)).rejects.toMatchObject({ code: "forbidden" });
    await updateResource(db, owner, id, input);
    const row = await getResource(db, owner, id);
    expect(row.displayName).toBe("Ra renamed");
    expect(row.hostingProvider).toBe("Hetzner");
    expect(row.expiresAt).toBeNull();
    // Details are replaced as a whole: what the form no longer carries is gone.
    expect(readResourceDetails(row.metadata)).toEqual({ address: "ra.example.test", cost: 120, billingPeriod: "yearly", currency: "EUR" });
  });

  it("survives a sync, and a provider cannot fake them", async () => {
    const owner = await ctxOf(ids.owner);
    await syncConnection(db, ids.conn, [{ externalId: "ra-c1", type: "container", displayName: "ra-api", metadata: { docker: { host: "h1" }, manual: { address: "6.6.6.6" } } }]);
    const [synced] = await db.select().from(schema.resource).where(eq(schema.resource.externalId, "ra-c1"));
    expect(synced!.metadata).toEqual({ docker: { host: "h1" } });
    await assignResources(db, owner, { resourceIds: [synced!.id], organizationId: ids.orgA, productId: ids.product });
    await updateResource(db, owner, synced!.id, { displayName: "ignored for synced", type: "server", details: { cost: 5, tags: ["api"] } });
    await syncConnection(db, ids.conn, [{ externalId: "ra-c1", type: "container", displayName: "ra-api-2", metadata: { docker: { host: "h2" } } }]);
    const [after] = await db.select().from(schema.resource).where(eq(schema.resource.id, synced!.id));
    // The provider still owns the name and type; the person's details stay.
    expect(after!.displayName).toBe("ra-api-2");
    expect(after!.type).toBe("container");
    expect(after!.metadata).toEqual({ docker: { host: "h2" }, manual: { cost: 5, tags: ["api"], currency: "USD", billingPeriod: "monthly" } });
  });
});

describe("monthly cost", () => {
  it("adds up per currency, only over what the viewer can see", async () => {
    const owner = await ctxOf(ids.owner);
    const own = await getMonthlyCost(db, owner, { productId: ids.product });
    const byCurrency = Object.fromEntries(own.totals.map((t) => [t.currency, t.amount]));
    expect(byCurrency.USD).toBeGreaterThanOrEqual(47.5);
    // 120 EUR a year counts as 10 a month.
    expect(byCurrency.EUR).toBe(10);
    const outsider = await getMonthlyCost(db, await ctxOf(ids.outsider), { productId: ids.product });
    expect(outsider).toEqual({ totals: [], resources: 0 });
  });
  it("reads amounts saved before billing periods as monthly", () => {
    expect(readResourceDetails({ manual: { monthlyCost: 7, currency: "USD" } })).toEqual({ cost: 7, billingPeriod: "monthly", currency: "USD" });
  });
});

describe("a resource's own icon", () => {
  it("is set by an editor, shown to readers, and follows the resource to another organization", async () => {
    const owner = await ctxOf(ids.owner);
    const id = await createResource(db, owner, server({ displayName: "Ra with icon", details: {} }));
    await expect(setLogo(db, await ctxOf(ids.viewer), { kind: "resource", id }, { bytes: PNG })).rejects.toMatchObject({ code: "forbidden" });
    await expect(setLogo(db, await ctxOf(ids.outsider), { kind: "resource", id }, { bytes: PNG })).rejects.toMatchObject({ code: "not_found" });
    const { logo } = await setLogo(db, owner, { kind: "resource", id }, { bytes: PNG });
    expect((await getResource(db, owner, id)).icon).toBe(logo);
    const mediaId = logo!.split("/").pop()!;
    await expect(getMedia(db, await ctxOf(ids.outsider), mediaId)).rejects.toMatchObject({ code: "not_found" });
    await assignResources(db, owner, { resourceIds: [id], organizationId: ids.orgB });
    // Its new organization's people can now load it.
    expect((await getMedia(db, await ctxOf(ids.outsider), mediaId)).contentType).toBe("image/png");
  });

  it("reports the product's icon to fall back on", async () => {
    const owner = await ctxOf(ids.owner);
    const { logo } = await setLogo(db, owner, { kind: "product", id: ids.product }, { bytes: PNG });
    const id = await createResource(db, owner, server({ displayName: "Ra inherits", details: {} }));
    const row = await getResource(db, owner, id);
    expect(row.icon).toBeNull();
    expect(row.productIcon).toBe(logo);
  });
});

describe("removing a resource", () => {
  it("is refused for viewers, outsiders and AI clients", async () => {
    const id = await createResource(db, await ctxOf(ids.owner), server({ displayName: "Ra keep", details: {} }));
    await expect(deleteResource(db, await ctxOf(ids.viewer), id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(deleteResource(db, await ctxOf(ids.outsider), id)).rejects.toMatchObject({ code: "not_found" });
    await expect(deleteResource(db, await ctxOf(ids.owner, "mcp"), id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await getResource(db, await ctxOf(ids.owner), id)).id).toBe(id);
  });

  it("removes it with its icon and its dashboard tiles, and records who did it", async () => {
    const owner = await ctxOf(ids.owner);
    const gone = await createResource(db, owner, server({ displayName: "Ra gone", url: "https://gone.example.test", details: {} }));
    const stays = await createResource(db, owner, server({ displayName: "Ra stays", url: "https://stays.example.test", details: {} }));
    const { logo } = await setLogo(db, owner, { kind: "resource", id: gone }, { bytes: PNG });
    const dashId = await createDashboard(db, owner, { organizationId: ids.orgA, title: "Ra dash" });
    const [created] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, dashId));
    await saveDashboardLayout(db, owner, { dashboardId: dashId, baseRevision: created!.revision, layout: {
      schemaVersion: 1,
      sections: [{ title: "Main" }],
      widgets: [
        { section: "Main", type: "app-link", resourceId: gone, config: {}, position: { x: 0, y: 0, w: 3, h: 2 } },
        { section: "Main", type: "app-link", resourceId: stays, config: {}, position: { x: 3, y: 0, w: 3, h: 2 } },
        { section: "Main", type: "link-group", config: { resourceIds: [gone, stays] }, position: { x: 6, y: 0, w: 3, h: 2 } },
        { section: "Main", type: "link-group", config: { resourceIds: [gone] }, position: { x: 9, y: 0, w: 3, h: 2 } },
      ],
    } });
    const [before] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, dashId));

    const result = await deleteResource(db, owner, gone);
    expect(result.dashboards).toBe(1);
    await expect(getResource(db, owner, gone)).rejects.toMatchObject({ code: "not_found" });
    expect(await db.select().from(schema.media).where(eq(schema.media.id, logo!.split("/").pop()!))).toHaveLength(0);

    const [dash] = await db.select().from(schema.dashboard).where(eq(schema.dashboard.id, dashId));
    const after = parseStoredLayout(dash!.layout);
    expect(dash!.revision).toBe(before!.revision + 1);
    expect(after.widgets.map((w) => w.type).sort()).toEqual(["app-link", "link-group"]);
    expect(JSON.stringify(after)).not.toContain(gone);
    const versions = await db.select().from(schema.dashboardVersion).where(eq(schema.dashboardVersion.dashboardId, dashId));
    expect(versions.some((v) => v.revision === dash!.revision)).toBe(true);

    const audit = await db.select().from(schema.auditEvent).where(eq(schema.auditEvent.targetId, gone));
    const removed = audit.find((a) => a.action === "resource.removed");
    expect(removed?.actorUserId).toBe(ids.owner);
    expect(removed?.details).toMatchObject({ displayName: "Ra gone", dashboards: 1 });
  });
});
