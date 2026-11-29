/**
 * Dashboard share links: only owners and admins make them, the token opens one
 * dashboard read-only, financial data needs its own opt-in, meetings lose their
 * links and attendees, and a link dies when revoked, expired, or when its maker
 * loses the right to share.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  createDashboard,
  createDashboardShare,
  encryptSecret,
  getDashboard,
  getSharedDashboard,
  listDashboardShares,
  recordManualMetric,
  registerConnector,
  revokeDashboardShare,
  runConnectionSync,
  saveDashboardLayout,
  unregisterConnector,
  type ConnectorDefinition,
  type MetricWidgetData,
  type Principal,
  type UnifiedEvent,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

process.env.COMMAND_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let db: Database;
let pool: { end: () => Promise<void> };

const ids = { owner: "usr_showner", admin: "usr_shadmin", member: "usr_shmember", stranger: "usr_shstranger", org: "org_shbiz", other: "org_shother", conn: "con_shcal00000001" };
const ui = (userId: string): Principal => ({ userId, via: "ui", isInstanceAdmin: false });
const ctxOf = (userId: string) => AuthContext.load(db, ui(userId));
const now = new Date();
const hours = (h: number) => new Date(now.getTime() + h * 3_600_000);
const today = now.toISOString().slice(0, 10);

const fake: ConnectorDefinition<Record<string, unknown>, { apiKey: string }> = {
  provider: "fake-share",
  displayName: "Fake calendar",
  description: "Test connector",
  category: "calendar",
  auth: { kind: "api_key" },
  configFields: [],
  credentialFields: [{ key: "apiKey", label: "Key", kind: "secret", required: true }],
  configSchema: z.object({}).passthrough(),
  secretSchema: z.object({ apiKey: z.string() }),
  capabilities: ["calendar"],
  requiredPermissions: [],
  minSyncIntervalSeconds: 60,
  async sync() {
    return {
      calendars: {
        window: { from: hours(-24), to: hours(48) },
        calendars: [
          {
            externalId: "team",
            name: "Team",
            events: [
              {
                externalId: "board",
                title: "Board meeting",
                description: "Secret agenda",
                location: "Room 4",
                meetingUrl: "https://meet.example.com/abc-defg",
                status: "confirmed",
                startsAt: hours(2),
                endsAt: hours(3),
                attendees: [{ email: "ceo@example.com", name: "CEO" }, { email: "me@example.com", self: true }],
              },
            ],
          },
        ],
      },
    };
  },
};

let dashboardId = "";
let otherDashboardId = "";

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  registerConnector(fake);
  const t = new Date();
  for (const id of [ids.owner, ids.admin, ids.member, ids.stranger]) await db.insert(schema.user).values({ id, name: id, email: `${id}@test.test`, role: "user", createdAt: t, updatedAt: t });
  await db.insert(schema.organization).values([
    { id: ids.org, name: "Share Biz", slug: "sh-biz", createdAt: t },
    { id: ids.other, name: "Share Other", slug: "sh-other", createdAt: t },
  ]);
  await db.insert(schema.member).values([
    { id: "mem_sh1", organizationId: ids.org, userId: ids.owner, role: "owner", createdAt: t },
    { id: "mem_sh2", organizationId: ids.org, userId: ids.admin, role: "admin", createdAt: t },
    { id: "mem_sh3", organizationId: ids.org, userId: ids.member, role: "member", createdAt: t },
    { id: "mem_sh4", organizationId: ids.other, userId: ids.stranger, role: "owner", createdAt: t },
  ]);
  const { ciphertext, keyVersion } = encryptSecret(JSON.stringify({ apiKey: "x" }), ids.conn);
  await db.insert(schema.connection).values({ id: ids.conn, provider: "fake-share", name: "Team calendar", ownerOrganizationId: ids.org, credentialCiphertext: ciphertext, credentialKeyVersion: keyVersion });
  expect((await runConnectionSync(db, ids.conn)).ok).toBe(true);

  const owner = await ctxOf(ids.owner);
  await recordManualMetric(db, owner, { organizationId: ids.org, key: "revenue", currency: "USD", day: today, value: 1234 });
  await recordManualMetric(db, owner, { organizationId: ids.org, key: "customers_total", day: today, value: 42 });
  dashboardId = await createDashboard(db, owner, { organizationId: ids.org, title: "Shared board" });
  otherDashboardId = await createDashboard(db, owner, { organizationId: ids.org, title: "Private board" });
  await saveDashboardLayout(db, owner, {
    dashboardId,
    baseRevision: 1,
    layout: {
      schemaVersion: 1,
      sections: [{ title: "Main" }],
      widgets: [
        { section: "Main", type: "metric", config: { metric: "revenue", days: 30 } },
        { section: "Main", type: "metric", config: { metric: "customers_total", days: 30 } },
        { section: "Main", type: "calendar-agenda", config: { days: 7 } },
        { section: "Main", type: "integration-health", config: {} },
      ],
    },
  });
});

afterAll(async () => {
  unregisterConnector("fake-share");
  await pool.end();
});

const widget = (d: Awaited<ReturnType<typeof getSharedDashboard>>, type: string, metric?: string) =>
  d.layout.widgets.find((w) => w.type === type && (!metric || (w.config as { metric?: string }).metric === metric))!;

describe("making share links", () => {
  it("is for owners and admins, never members, other organizations or AI clients", async () => {
    await expect(createDashboardShare(db, await ctxOf(ids.member), { dashboardId })).rejects.toMatchObject({ code: "forbidden" });
    await expect(createDashboardShare(db, await ctxOf(ids.stranger), { dashboardId })).rejects.toMatchObject({ code: "not_found" });
    await expect(createDashboardShare(db, await AuthContext.load(db, { ...ui(ids.owner), via: "mcp", scopes: new Set(["dashboard:read", "dashboard:write"]) }), { dashboardId })).rejects.toMatchObject({ code: "forbidden" });
    const { id, token } = await createDashboardShare(db, await ctxOf(ids.admin), { dashboardId, label: "Investors" });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await db.select().from(schema.dashboardShare).where(eq(schema.dashboardShare.id, id));
    expect(row!.tokenHash).not.toContain(token);
    expect(await listDashboardShares(db, await ctxOf(ids.member), dashboardId)).toEqual([]);
    expect((await listDashboardShares(db, await ctxOf(ids.owner), dashboardId)).map((s) => s.label)).toContain("Investors");
  });
});

describe("opening a share link", () => {
  it("shows the dashboard read-only, without financial data unless the link includes it", async () => {
    const { token } = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId });
    const d = await getSharedDashboard(db, token, { timeZone: "UTC" });
    expect(d.dashboard.title).toBe("Shared board");
    expect(d.org.name).toBe("Share Biz");
    expect((d.data.extra[widget(d, "metric", "revenue").id] as MetricWidgetData).reason).toBe("restricted");
    expect((d.data.extra[widget(d, "metric", "customers_total").id] as MetricWidgetData).kpi?.value).toBe(42);

    const fin = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId, includeFinancial: true });
    const f = await getSharedDashboard(db, fin.token);
    expect((f.data.extra[widget(f, "metric", "revenue").id] as MetricWidgetData).kpi?.value).toBe(1234);
  });

  it("keeps meeting times and titles but drops links, places, notes and attendees", async () => {
    const { token } = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId });
    const d = await getSharedDashboard(db, token);
    const { events } = d.data.extra[widget(d, "calendar-agenda").id] as { events: UnifiedEvent[] };
    const board = events.find((e) => e.title === "Board meeting")!;
    expect(board).toMatchObject({ meetingUrl: null, location: null, description: null, htmlUrl: null, attendees: [], canEdit: false });
    expect(board.attendeeCount).toBe(2);
    // A member sees the full meeting.
    const member = await getDashboard(db, await ctxOf(ids.member), dashboardId);
    const full = (member.data.extra[widget(d, "calendar-agenda").id] as { events: UnifiedEvent[] }).events.find((e) => e.title === "Board meeting")!;
    expect(full.meetingUrl).toBe("https://meet.example.com/abc-defg");
  });

  it("only opens embeds for links that allow them, and only its own dashboard", async () => {
    const plain = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId });
    await expect(getSharedDashboard(db, plain.token, { embed: true })).rejects.toMatchObject({ code: "not_found" });
    const embed = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId, allowEmbed: true });
    expect((await getSharedDashboard(db, embed.token, { embed: true })).share.embed).toBe(true);
    const shareCtx = AuthContext.forShare({ id: embed.id, dashboardId, organizationId: ids.org, includeFinancial: false });
    await expect(getDashboard(db, shareCtx, otherDashboardId)).rejects.toMatchObject({ code: "not_found" });
    expect(shareCtx.can("dashboard:write", ids.org)).toBe(false);
    expect(shareCtx.can("resource:read", ids.other)).toBe(false);
    expect(shareCtx.connectionIdsForUnassigned()).toEqual([]);
  });

  it("refuses unknown, malformed, revoked and expired links alike", async () => {
    await expect(getSharedDashboard(db, "nope")).rejects.toMatchObject({ code: "not_found" });
    await expect(getSharedDashboard(db, randomBytes(32).toString("base64url"))).rejects.toMatchObject({ code: "not_found" });
    const s = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId, expiresInDays: 1 });
    await getSharedDashboard(db, s.token);
    await expect(revokeDashboardShare(db, await ctxOf(ids.stranger), s.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(revokeDashboardShare(db, await ctxOf(ids.member), s.id)).rejects.toMatchObject({ code: "forbidden" });
    await revokeDashboardShare(db, await ctxOf(ids.owner), s.id);
    await expect(getSharedDashboard(db, s.token)).rejects.toMatchObject({ code: "not_found" });
    const e = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId, expiresInDays: 1 });
    await db.update(schema.dashboardShare).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.dashboardShare.id, e.id));
    await expect(getSharedDashboard(db, e.token)).rejects.toMatchObject({ code: "not_found" });
    expect((await listDashboardShares(db, await ctxOf(ids.owner), dashboardId)).find((x) => x.id === e.id)?.status).toBe("expired");
  });

  it("stops working when its maker can no longer share the dashboard", async () => {
    const s = await createDashboardShare(db, await ctxOf(ids.admin), { dashboardId });
    await getSharedDashboard(db, s.token);
    await db.update(schema.member).set({ role: "member" }).where(eq(schema.member.id, "mem_sh2"));
    await expect(getSharedDashboard(db, s.token)).rejects.toMatchObject({ code: "not_found" });
    await db.update(schema.member).set({ role: "admin" }).where(eq(schema.member.id, "mem_sh2"));
    await getSharedDashboard(db, s.token);
    await db.update(schema.user).set({ banned: true }).where(eq(schema.user.id, ids.admin));
    await expect(getSharedDashboard(db, s.token)).rejects.toMatchObject({ code: "not_found" });
  });

  it("hides raw sync errors from shared integration widgets", async () => {
    await db.update(schema.connection).set({ lastError: "connect ECONNREFUSED 10.0.0.12:443" }).where(eq(schema.connection.id, ids.conn));
    const { token } = await createDashboardShare(db, await ctxOf(ids.owner), { dashboardId });
    const d = await getSharedDashboard(db, token);
    const items = d.data.extra[widget(d, "integration-health").id] as { lastError: string | null; manageable: boolean }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => !i.lastError?.includes("10.0.0.12") && !i.manageable)).toBe(true);
  });
});
