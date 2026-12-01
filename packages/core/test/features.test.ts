/**
 * Features a person switches on or off (ADR-0018), the instance defaults from
 * command.yaml, the first-sign-in step, and a product's app address.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  createProduct,
  effectiveFeatures,
  getMyFeatures,
  hiddenWidgetIds,
  isWidgetHidden,
  listProductCards,
  overviewLayout,
  parseCommandConfig,
  setInstanceFeatureDefaults,
  setMyFeatures,
  updateProduct,
  type Features,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = { newbie: "usr_ftnewbie", old: "usr_ftold", viewer: "usr_ftviewer", org: "org_fta" };
const ctxOf = (userId: string, via: "ui" | "mcp" = "ui") =>
  AuthContext.load(db, via === "ui" ? { userId, via: "ui", isInstanceAdmin: false } : { userId, via: "mcp", clientId: "ft-client", scopes: new Set(["resource:read"]), isInstanceAdmin: false });
const allOn = effectiveFeatures({}, {});
const off = (...keys: (keyof Features)[]): Features => ({ ...allOn, ...Object.fromEntries(keys.map((k) => [k, false])) });

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values([
    { id: ids.newbie, name: "Ft New", email: "ftnew@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.old, name: "Ft Old", email: "ftold@test.test", role: "user", createdAt: now, updatedAt: now },
    { id: ids.viewer, name: "Ft Viewer", email: "ftviewer@test.test", role: "user", createdAt: now, updatedAt: now },
  ]);
  // Someone who used Command before features existed (the migration marks them done).
  await db.insert(schema.userPreferences).values({ userId: ids.old, onboardedAt: now });
  await db.insert(schema.organization).values({ id: ids.org, name: "Ft A", slug: "ft-a", createdAt: now });
  await db.insert(schema.member).values([
    { id: "ftm1", organizationId: ids.org, userId: ids.newbie, role: "owner", createdAt: now },
    { id: "ftm2", organizationId: ids.org, userId: ids.viewer, role: "viewer", createdAt: now },
  ]);
});

afterAll(async () => {
  await setInstanceFeatureDefaults(db, {});
  await pool.end();
});

describe("which widgets a feature hides", () => {
  const w = (type: string, config: Record<string, unknown> = {}) => ({ id: type, type, config });

  it("hides the organization overview's sections by feature and keeps the rest", () => {
    const layout = overviewLayout();
    const widgets = layout.widgets.map((x, i) => ({ ...x, id: `w${i}`, title: x.title }));
    const titles = (f: Features) => widgets.filter((x) => !hiddenWidgetIds({ widgets }, f).includes(x.id)).map((x) => `${x.section}:${x.title ?? x.type}`);
    const lynk = titles(off("money", "growth", "calendar"));
    expect(lynk.some((t) => t.startsWith("Money:") || t.startsWith("Growth:"))).toBe(false);
    expect(lynk).toContain("Operations:uptime");
    expect(lynk).toContain("Operations:issues");
    expect(lynk).toContain("Schedule and activity:activity-feed");
    expect(lynk).toContain("Schedule and activity:Sources");
    expect(lynk).not.toContain("Schedule and activity:calendar-agenda");
    expect(titles(allOn)).toHaveLength(widgets.length);
  });

  it("hides a widget of numbers only when every number in it is switched off", () => {
    expect(isWidgetHidden(w("business-kpis", { kpis: ["revenue", "arr"] }), off("money"))).toBe(true);
    expect(isWidgetHidden(w("business-kpis", { kpis: ["revenue", "visitors"] }), off("money"))).toBe(false);
    expect(isWidgetHidden(w("business-kpis", { kpis: ["revenue", "visitors"] }), off("money", "growth"))).toBe(true);
    expect(isWidgetHidden(w("metric", { metric: "ai_cost" }), off("money", "growth", "operations"))).toBe(false);
    expect(isWidgetHidden(w("metric-chart", { metrics: ["custom:sum:signups"] }), off("growth"))).toBe(false);
    expect(isWidgetHidden(w("business-kpis"), off("money", "growth"))).toBe(false);
  });

  it("ties agenda, activity, sources and uptime to their features", () => {
    expect(isWidgetHidden(w("calendar-agenda"), off("calendar"))).toBe(true);
    expect(isWidgetHidden(w("calendar-agenda"), off("schedule"))).toBe(true);
    expect(isWidgetHidden(w("meeting-stats"), off("calendar"))).toBe(true);
    expect(isWidgetHidden(w("activity-feed"), off("calendar"))).toBe(false);
    expect(isWidgetHidden(w("activity-feed"), off("schedule"))).toBe(true);
    expect(isWidgetHidden(w("integration-health"), off("sources"))).toBe(true);
    expect(isWidgetHidden(w("uptime"), off("operations"))).toBe(true);
    expect(isWidgetHidden(w("markdown"), off("money", "growth", "operations", "schedule", "sources", "products", "resources", "calendar"))).toBe(false);
  });
});

describe("instance defaults and each person's choices", () => {
  it("reads features from command.yaml and refuses unknown ones", () => {
    const base = `version: 1\nusers:\n  - { username: ft-root, name: Ft Root, password_hash: "test-hash:root-password-1", instance_admin: true }\n`;
    expect(parseCommandConfig(base, {}).features).toEqual({});
    expect(parseCommandConfig(`${base}features: { calendar: false, money: false }\n`, {}).features).toEqual({ calendar: false, money: false });
    expect(() => parseCommandConfig(`${base}features: { weather: false }\n`, {})).toThrow();
    expect(() => parseCommandConfig(`${base}features: { calendar: "no" }\n`, {})).toThrow();
  });

  it("asks a new person once, and never someone who used Command before", async () => {
    await setInstanceFeatureDefaults(db, { calendar: false, money: false, growth: false });
    const fresh = await getMyFeatures(db, await ctxOf(ids.newbie));
    expect(fresh.needsOnboarding).toBe(true);
    expect(fresh.features).toEqual(off("calendar", "money", "growth"));
    expect((await getMyFeatures(db, await ctxOf(ids.old))).needsOnboarding).toBe(false);
    expect((await getMyFeatures(db, await ctxOf(ids.old))).features.calendar).toBe(false);

    await setMyFeatures(db, await ctxOf(ids.newbie), { features: { calendar: true, money: false, weather: true }, onboarded: true });
    const after = await getMyFeatures(db, await ctxOf(ids.newbie));
    expect(after.needsOnboarding).toBe(false);
    expect(after.choices).toEqual({ calendar: true, money: false });
    expect(after.features.calendar).toBe(true);
    expect(after.features.growth).toBe(false);

    // Defaults change later: the person's own choices stay, the rest follow.
    await setInstanceFeatureDefaults(db, { growth: true, calendar: false });
    const later = await getMyFeatures(db, await ctxOf(ids.newbie));
    expect(later.features.calendar).toBe(true);
    expect(later.features.growth).toBe(true);
    expect(later.defaults.calendar).toBe(false);
  });

  it("keeps the first-sign-in step done when settings change later, and refuses AI clients", async () => {
    await setMyFeatures(db, await ctxOf(ids.newbie), { features: { products: false } });
    const [row] = await db.select().from(schema.userPreferences).where(eq(schema.userPreferences.userId, ids.newbie));
    expect(row!.onboardedAt).not.toBeNull();
    await expect(setMyFeatures(db, await ctxOf(ids.newbie, "mcp"), { features: { money: true } })).rejects.toMatchObject({ code: "forbidden" });
    expect((await getMyFeatures(db, await ctxOf(ids.newbie, "mcp"))).needsOnboarding).toBe(false);
  });
});

describe("a product's app address", () => {
  it("stores http(s) addresses, refuses others, and shows them on the card", async () => {
    const owner = await ctxOf(ids.newbie);
    const id = await createProduct(db, owner, { organizationId: ids.org, name: "Ft CRM", url: "https://crm.example.test" });
    expect((await listProductCards(db, owner, ids.org)).products.find((p) => p.id === id)?.url).toBe("https://crm.example.test");

    await expect(updateProduct(db, owner, id, { name: "Ft CRM", url: "javascript:alert(1)" })).rejects.toMatchObject({ code: "invalid" });
    await expect(createProduct(db, owner, { organizationId: ids.org, name: "Ft Bad", url: "crm.example.test" })).rejects.toMatchObject({ code: "invalid" });

    await updateProduct(db, owner, id, { name: "Ft Twenty", description: "The CRM", url: "" });
    const [row] = await db.select().from(schema.product).where(eq(schema.product.id, id));
    expect(row).toMatchObject({ name: "Ft Twenty", description: "The CRM", url: null, slug: "ft-crm" });

    await expect(updateProduct(db, await ctxOf(ids.viewer), id, { name: "Nope" })).rejects.toMatchObject({ code: "forbidden" });
  });
});
