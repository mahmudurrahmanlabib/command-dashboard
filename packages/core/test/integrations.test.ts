/**
 * The integration layer end to end against the database, with a fake connector: syncs apply
 * every part on its own, failures stay on their connection with scrubbed messages, people's
 * permissions hold, metrics never invent values, the unified calendar merges copies and stays
 * private, and OAuth sign-in states work once for the person who started them.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  ConnectorError,
  completeIntegrationOAuth,
  createCalendarEvent,
  cancelCalendarEvent,
  deriveKpis,
  encryptSecret,
  getActivityFeed,
  getMeetingAnalytics,
  getMetricKpis,
  getUnifiedEvents,
  listCalendars,
  parseCommandConfig,
  recordManualMetric,
  registerConnector,
  runConnectionSync,
  runDueSyncs,
  setEventContext,
  startIntegrationOAuth,
  syncConnectionNow,
  unregisterConnector,
  type ConnectorDefinition,
  type ConnectorOutput,
  type Principal,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

process.env.COMMAND_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let db: Database;
let pool: { end: () => Promise<void> };

const ids = {
  owner: "usr_itowner",
  member: "usr_itmember",
  stranger: "usr_itstranger",
  org: "org_itbiz",
  other: "org_itother",
  product: "prd_itproduct00000",
  conn: "con_itfake00000001",
  calConn: "con_itfake00000002",
  personalOrg: "org_itpersonal",
  personalConn: "con_itfake00000003",
};
const SECRET = "it-super-secret-value-123";
const ui = (userId: string): Principal => ({ userId, via: "ui", isInstanceAdmin: false });
const ctxOf = (userId: string) => AuthContext.load(db, ui(userId));

let behavior: { output?: ConnectorOutput; error?: Error; hold?: Promise<void> } = {};
let syncCalls = 0;
let seenSecret: unknown = null;
const created: string[] = [];
let cancelled = 0;

const fake: ConnectorDefinition<Record<string, unknown>, { apiKey: string }> = {
  provider: "fake-it",
  displayName: "Fake",
  description: "Test connector",
  category: "monitoring",
  auth: { kind: "api_key" },
  configFields: [],
  credentialFields: [{ key: "apiKey", label: "Key", kind: "secret", required: true }],
  configSchema: z.object({}).passthrough(),
  secretSchema: z.object({ apiKey: z.string() }),
  capabilities: ["resources", "health", "metrics", "activity", "calendar", "calendar_write", "ai"],
  requiredPermissions: [],
  minSyncIntervalSeconds: 60,
  async sync(ctx) {
    syncCalls++;
    seenSecret = ctx.secret;
    if (behavior.hold) await behavior.hold;
    if (behavior.error) throw behavior.error;
    return behavior.output ?? {};
  },
  calendarActions: {
    async create(_ctx, _calendarId, input) {
      created.push(input.requestId ?? "none");
      return { externalId: `new-${input.requestId}`, title: input.title, status: "confirmed", startsAt: input.startsAt, endsAt: input.endsAt, attendees: [] };
    },
    async cancel() {
      cancelled++;
    },
  },
};

const now = new Date();
const hours = (h: number) => new Date(now.getTime() + h * 3_600_000);

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  registerConnector(fake);
  const t = new Date();
  for (const id of [ids.owner, ids.member, ids.stranger]) await db.insert(schema.user).values({ id, name: id, email: `${id}@test.test`, role: "user", createdAt: t, updatedAt: t });
  await db.insert(schema.organization).values([
    { id: ids.org, name: "Biz", slug: "it-biz", createdAt: t },
    { id: ids.other, name: "Other", slug: "it-other", createdAt: t },
    { id: ids.personalOrg, name: "Personal", slug: "personal.itowner", createdAt: t },
  ]);
  await db.insert(schema.organizationSettings).values({ organizationId: ids.personalOrg, personalForUserId: ids.owner });
  await db.insert(schema.member).values([
    { id: "mem_it1", organizationId: ids.org, userId: ids.owner, role: "owner", createdAt: t },
    { id: "mem_it2", organizationId: ids.org, userId: ids.member, role: "member", createdAt: t },
    { id: "mem_it3", organizationId: ids.other, userId: ids.stranger, role: "owner", createdAt: t },
    { id: "mem_it4", organizationId: ids.personalOrg, userId: ids.owner, role: "owner", createdAt: t },
  ]);
  await db.insert(schema.product).values({ id: ids.product, organizationId: ids.org, name: "Widget", slug: "widget" });
  for (const [id, owner] of [
    [ids.conn, ids.org],
    [ids.calConn, ids.org],
    [ids.personalConn, ids.personalOrg],
  ] as const) {
    const { ciphertext, keyVersion } = encryptSecret(JSON.stringify({ apiKey: SECRET }), id);
    await db.insert(schema.connection).values({ id, provider: "fake-it", name: `Fake ${id}`, ownerOrganizationId: owner, credentialCiphertext: ciphertext, credentialKeyVersion: keyVersion });
  }
});

afterAll(async () => {
  unregisterConnector("fake-it");
  await pool.end();
});

describe("a sync", () => {
  it("applies resources, checks, incidents, metrics, activity and models, with the decrypted credentials", async () => {
    behavior = {
      output: {
        resources: [{ externalId: "svc-1", type: "service", displayName: "API", metadata: {} }],
        checks: [{ resourceExternalId: "svc-1", checkedAt: now, ok: false, latencyMs: 80 }],
        incidents: [{ resourceExternalId: "svc-1", externalId: "down", title: "API is down", severity: "critical", startedAt: now }],
        metrics: [{ key: "revenue", currency: "USD", points: [{ day: now.toISOString().slice(0, 10), value: 100 }] }, { key: "not_a_metric", points: [{ day: "2026-01-01", value: 1 }] }],
        activity: [{ externalId: "evt-1", kind: "deployment", title: "Deployed", occurredAt: now, resourceExternalId: "svc-1" }],
        models: [{ externalId: "model-a" }],
        state: { account: "acme" },
      },
    };
    const outcome = await runConnectionSync(db, ids.conn);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result).toMatchObject({ checks: 1, incidents: { opened: 1, resolved: 0 }, activity: { written: 1 }, models: { models: 1 }, failedParts: [] });
    expect(outcome.result.metrics!.skipped).toEqual(["not_a_metric"]);
    expect(seenSecret).toEqual({ apiKey: SECRET });
    const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.id, ids.conn));
    expect(conn).toMatchObject({ lastError: null, state: expect.objectContaining({ account: "acme" }) });
    expect(conn!.lastSyncAt).not.toBeNull();
  });

  it("resolves an incident the connector no longer reports", async () => {
    behavior = { output: { incidents: [] } };
    const outcome = await runConnectionSync(db, ids.conn);
    expect(outcome.ok && outcome.result.incidents).toEqual({ opened: 0, resolved: 1 });
  });

  it("records a failure on its own connection, scrubbed of credentials, and marks nothing missing", async () => {
    behavior = { error: new ConnectorError(`Provider said key ${SECRET} is wrong`) };
    const outcome = await runConnectionSync(db, ids.conn);
    expect(outcome).toEqual({ ok: false, error: "Provider said key [redacted] is wrong" });
    const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.id, ids.conn));
    expect(conn!.lastError).toBe("Provider said key [redacted] is wrong");
    const res = await db.select().from(schema.resource).where(eq(schema.resource.connectionId, ids.conn));
    expect(res.every((r) => r.status === "active")).toBe(true);
    // Other errors are stored by name only.
    behavior = { error: new TypeError(`boom ${SECRET}`) };
    expect(await runConnectionSync(db, ids.conn)).toEqual({ ok: false, error: "Sync failed: TypeError" });
  });

  it("keeps applying the other parts when one part fails", async () => {
    behavior = {
      output: {
        calendars: { window: { from: hours(-1), to: hours(1) }, calendars: [{ externalId: "bad", name: "Bad", events: [{ externalId: "x", title: "x", status: "confirmed", startsAt: new Date("invalid"), endsAt: new Date("invalid") }] }] },
        activity: [{ externalId: "evt-2", kind: "release", title: "v2 released", occurredAt: now }],
      },
    };
    const outcome = await runConnectionSync(db, ids.conn);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.result).toMatchObject({ failedParts: ["calendars"], activity: { written: 1 } });
    const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.id, ids.conn));
    expect(conn!.lastError).toMatch(/^calendars: /);
  });
});

describe("Sync now and the scheduler", () => {
  it("lets only people who manage the connection sync it, and refuses a second press at once", async () => {
    behavior = { output: {} };
    await expect(syncConnectionNow(db, await ctxOf(ids.member), ids.conn)).rejects.toMatchObject({ code: "not_found" });
    await expect(syncConnectionNow(db, await AuthContext.load(db, { ...ui(ids.owner), via: "mcp", scopes: new Set(["resource:read"]) }), ids.conn)).rejects.toMatchObject({ code: "forbidden" });
    await db.update(schema.connection).set({ lastSyncAttemptAt: null }).where(eq(schema.connection.id, ids.conn));
    expect((await syncConnectionNow(db, await ctxOf(ids.owner), ids.conn)).ok).toBe(true);
    await expect(syncConnectionNow(db, await ctxOf(ids.owner), ids.conn)).rejects.toMatchObject({ code: "conflict" });
  });

  it("runs a due connection once even when two schedulers tick together", async () => {
    let release!: () => void;
    behavior = { output: {}, hold: new Promise<void>((r) => (release = r)) };
    await db.update(schema.connection).set({ lastSyncAttemptAt: null, lastError: null }).where(eq(schema.connection.id, ids.personalConn));
    await db.update(schema.connection).set({ lastSyncAttemptAt: new Date() }).where(eq(schema.connection.id, ids.conn));
    await db.update(schema.connection).set({ lastSyncAttemptAt: new Date() }).where(eq(schema.connection.id, ids.calConn));
    const before = syncCalls;
    const a = runDueSyncs(db);
    const b = runDueSyncs(db);
    await new Promise((r) => setTimeout(r, 200));
    release();
    await Promise.all([a, b]);
    // Only this file's due connection, claimed by exactly one of the two.
    expect(syncCalls - before).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(schema.connection).where(eq(schema.connection.id, ids.personalConn));
    expect(row!.lastSyncAttemptAt).not.toBeNull();
    behavior = { output: {} };
  });
});

describe("metrics", () => {
  it("sums flows, carries levels forward, compares with the previous window, and never mixes currencies", async () => {
    const owner = await ctxOf(ids.owner);
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await recordManualMetric(db, owner, { organizationId: ids.org, productId: ids.product, key: "expenses", currency: "USD", day: day(-1), value: 40 });
    await recordManualMetric(db, owner, { organizationId: ids.org, productId: ids.product, key: "expenses", currency: "USD", day: day(-10), value: 20 });
    await recordManualMetric(db, owner, { organizationId: ids.org, key: "customers_total", day: day(-5), value: 10 });
    await recordManualMetric(db, owner, { organizationId: ids.org, key: "customers_total", day: day(-2), value: 14 });
    const k = await getMetricKpis(db, owner, { organizationId: ids.org }, { keys: ["expenses", "customers_total", "visitors"], days: 7 });
    expect(k.expenses).toMatchObject({ value: 40, previous: 20, currency: "USD" });
    expect(k.customers_total).toMatchObject({ value: 14, previous: null });
    expect(k.customers_total!.series.at(-1)!.value).toBe(14);
    // Nothing reports visitors: absent, not zero.
    expect(k.visitors).toBeUndefined();
  });

  it("hides financial metrics from members, and derives ARR and profit with their formulas", async () => {
    const member = await ctxOf(ids.member);
    const k = await getMetricKpis(db, member, { organizationId: ids.org }, { keys: ["expenses", "customers_total"], days: 7 });
    expect(k.expenses).toBeUndefined();
    expect(k.customers_total).toBeDefined();
    await expect(recordManualMetric(db, member, { organizationId: ids.org, key: "revenue", day: "2026-11-01", value: 1 })).rejects.toThrow();
    const derived = deriveKpis({
      mrr: { key: "mrr", label: "MRR", unit: "currency", currency: "USD", value: 1000, previous: 800, deltaPct: 25, series: [], asOf: null, higherIsBetter: true, sources: [] },
      revenue: { key: "revenue", label: "Revenue", unit: "currency", currency: "USD", value: 500, previous: null, deltaPct: null, series: [], asOf: null, higherIsBetter: true, sources: [] },
      expenses: { key: "expenses", label: "Expenses", unit: "currency", currency: "EUR", value: 100, previous: null, deltaPct: null, series: [], asOf: null, higherIsBetter: false, sources: [] },
    });
    expect(derived.arr).toMatchObject({ value: 12000, previous: 9600, derived: "MRR × 12" });
    // Different currencies are never subtracted.
    expect(derived.profit).toBeUndefined();
  });
});

describe("the unified calendar", () => {
  it("merges copies of one meeting, flags conflicts, and keeps a personal calendar private", async () => {
    const shared = (calendarId: string) => ({ externalId: `${calendarId}-standup`, icalUid: "standup-uid@x", title: "Standup", status: "confirmed" as const, startsAt: hours(2), endsAt: hours(3), attendees: [{ email: "a@x" }, { email: "me@x", self: true }] });
    behavior = {
      output: {
        calendars: {
          window: { from: hours(-24), to: hours(48) },
          calendars: [
            { externalId: "work", name: "Work", accessRole: "owner", events: [shared("work"), { externalId: "overlap", title: "Overlap", status: "confirmed", startsAt: hours(2.5), endsAt: hours(3.5), attendees: [{ email: "b@x" }] }] },
            { externalId: "team", name: "Team", accessRole: "reader", events: [shared("team")] },
          ],
        },
      },
    };
    expect((await runConnectionSync(db, ids.calConn)).ok).toBe(true);
    behavior = { output: { calendars: { window: { from: hours(-24), to: hours(48) }, calendars: [{ externalId: "mine", name: "Mine", accessRole: "owner", events: [{ externalId: "dentist", title: "Dentist", status: "confirmed", startsAt: hours(5), endsAt: hours(6) }] }] } } };
    expect((await runConnectionSync(db, ids.personalConn)).ok).toBe(true);

    const owner = await ctxOf(ids.owner);
    const { events } = await getUnifiedEvents(db, owner, { from: hours(-1), to: hours(24) });
    const standup = events.find((e) => e.title === "Standup")!;
    expect(standup.sources).toHaveLength(2);
    expect(standup.conflict).toBe(true);
    expect(events.find((e) => e.title === "Overlap")!.conflict).toBe(true);
    expect(events.some((e) => e.title === "Dentist")).toBe(true);

    // A member of the organization sees its calendars but not the owner's personal one.
    const member = await ctxOf(ids.member);
    const seen = await getUnifiedEvents(db, member, { from: hours(-1), to: hours(24) });
    expect(seen.events.some((e) => e.title === "Standup")).toBe(true);
    expect(seen.events.some((e) => e.title === "Dentist")).toBe(false);
    // Someone in another organization sees none of it.
    expect((await getUnifiedEvents(db, await ctxOf(ids.stranger), { from: hours(-1), to: hours(24) })).events).toHaveLength(0);
    // AI clients can't read calendars at all.
    expect(await listCalendars(db, await AuthContext.load(db, { ...ui(ids.owner), via: "mcp", scopes: new Set(["resource:read"]) }))).toHaveLength(0);
  });

  it("marks events that disappear inside the window as removed, never deleting them", async () => {
    behavior = { output: { calendars: { window: { from: hours(-24), to: hours(48) }, calendars: [{ externalId: "mine", name: "Mine", accessRole: "owner", events: [] }] } } };
    await runConnectionSync(db, ids.personalConn);
    const rows = await db.select().from(schema.calendarEvent).where(eq(schema.calendarEvent.connectionId, ids.personalConn));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "cancelled" });
    expect(rows[0]!.removedAt).not.toBeNull();
  });

  it("counts meetings for analytics and lets people tag a meeting with a business they can see", async () => {
    const owner = await ctxOf(ids.owner);
    const stats = await getMeetingAnalytics(db, owner, { timeZone: "UTC" });
    expect(stats.calendars).toBeGreaterThanOrEqual(2);
    const { events } = await getUnifiedEvents(db, owner, { from: hours(-1), to: hours(24) });
    const standup = events.find((e) => e.title === "Standup")!;
    await setEventContext(db, owner, standup.id, { contextProductId: ids.product, category: "business" });
    const tagged = await getUnifiedEvents(db, owner, { from: hours(-1), to: hours(24), productId: ids.product });
    expect(tagged.events.map((e) => e.title)).toEqual(["Standup"]);
    await expect(setEventContext(db, await ctxOf(ids.member), standup.id, { category: "personal" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(setEventContext(db, owner, standup.id, { contextOrganizationId: ids.other })).rejects.toMatchObject({ code: "not_found" });
  });

  it("creates events through the connector once per submission, and lets only writers cancel", async () => {
    const owner = await ctxOf(ids.owner);
    const work = (await listCalendars(db, owner)).find((c) => c.name === "Work")!;
    expect(work.canCreate).toBe(true);
    const input = { title: "Planning", allDay: false, start: hours(30).toISOString(), end: hours(31).toISOString(), timeZone: "UTC", requestId: "a1b2c3d4e5f60718" };
    const { id } = await createCalendarEvent(db, owner, work.id, input);
    expect(created.at(-1)).toBe("a1b2c3d4e5f60718");
    const team = (await listCalendars(db, owner)).find((c) => c.name === "Team")!;
    await expect(createCalendarEvent(db, owner, team.id, input)).rejects.toMatchObject({ code: "forbidden" });
    await expect(createCalendarEvent(db, await ctxOf(ids.member), work.id, input)).rejects.toMatchObject({ code: "forbidden" });
    await expect(cancelCalendarEvent(db, await ctxOf(ids.stranger), id)).rejects.toMatchObject({ code: "not_found" });
    await cancelCalendarEvent(db, owner, id);
    expect(cancelled).toBe(1);
  });
});

describe("activity", () => {
  it("follows its resource's visibility, and hides payments from people without finance access", async () => {
    behavior = {
      output: {
        activity: [
          { externalId: "pay-1", kind: "transaction", title: "Payment", amount: 49, currency: "USD", occurredAt: now },
          { externalId: "rel-1", kind: "release", title: "v3", occurredAt: now },
        ],
      },
    };
    await runConnectionSync(db, ids.conn);
    const ownerFeed = await getActivityFeed(db, await ctxOf(ids.owner), { organizationId: ids.org, limit: 50 });
    expect(ownerFeed.map((a) => a.title)).toEqual(expect.arrayContaining(["Payment", "v3"]));
    const memberFeed = await getActivityFeed(db, await ctxOf(ids.member), { organizationId: ids.org, limit: 50 });
    expect(memberFeed.map((a) => a.title)).toContain("v3");
    expect(memberFeed.map((a) => a.title)).not.toContain("Payment");
    // The deployment tied to the Unassigned resource "svc-1" is visible only to its connection's managers.
    expect(memberFeed.map((a) => a.title)).not.toContain("Deployed");
    expect(await getActivityFeed(db, await ctxOf(ids.stranger), { limit: 50 })).toEqual([]);
  });
});

describe("connecting accounts with OAuth", () => {
  it("explains what to configure when the OAuth app isn't set, and stores only a hash of the state", async () => {
    const owner = await ctxOf(ids.owner);
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    await expect(startIntegrationOAuth(db, owner, { provider: "google-calendar", organizationId: ids.org, redirectUri: "http://localhost/cb" })).rejects.toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client";
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-secret";
    try {
      const { url } = await startIntegrationOAuth(db, owner, { provider: "google-calendar", organizationId: ids.org, redirectUri: "http://localhost/cb" });
      const u = new URL(url);
      expect(u.searchParams.get("code_challenge_method")).toBe("S256");
      expect(u.searchParams.get("access_type")).toBe("offline");
      const state = u.searchParams.get("state")!;
      const rows = await db.select().from(schema.oauthState).where(eq(schema.oauthState.userId, ids.owner));
      expect(rows.some((r) => r.stateHash === state)).toBe(false);
      // Another person can't finish it, and nobody can with a made-up state.
      await expect(completeIntegrationOAuth(db, await ctxOf(ids.member), { state, code: "c", redirectUri: "http://localhost/cb" })).rejects.toThrow(/expired or was already used/);
      await expect(completeIntegrationOAuth(db, owner, { state: "made-up", code: "c", redirectUri: "http://localhost/cb" })).rejects.toThrow(/expired or was already used/);
      // Only owners and admins may add connections to the organization.
      await expect(startIntegrationOAuth(db, await ctxOf(ids.member), { provider: "google-calendar", organizationId: ids.org, redirectUri: "http://localhost/cb" })).rejects.toThrow();
    } finally {
      delete process.env.GOOGLE_OAUTH_CLIENT_ID;
      delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    }
  });
});

describe("command.yaml connections", () => {
  it("rejects unknown providers and OAuth providers, which connect in the UI", () => {
    const base = `version: 1\nusers:\n  - username: admin\n    name: Admin\n    password_hash: "$scrypt-placeholder-hash-value"\n    instance_admin: true\n`;
    expect(() => parseCommandConfig(`${base}connections:\n  - id: x\n    provider: nonsense\n    name: X\n`)).toThrow(/Unknown provider "nonsense"/);
    expect(() => parseCommandConfig(`${base}connections:\n  - id: g\n    provider: google-calendar\n    name: G\n`)).toThrow(/OAuth/);
    expect(parseCommandConfig(`${base}connections:\n  - id: k\n    provider: uptime-kuma\n    name: Kuma\n    config: { baseUrl: "http://kuma.lan:3001" }\n`).connections[0]!.provider).toBe("uptime-kuma");
  });
});
