/**
 * Personal spaces: command.yaml gives each person an organization of their
 * own, named "Personal", that nobody else can open.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  createProduct,
  getOrganizingContext,
  listOrganizations,
  listProducts,
  parseCommandConfig,
  syncCommandConfig,
  type PasswordHasher,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const hasher: PasswordHasher = { hash: async (p) => `test-hash:${p}`, verify: async ({ hash, password }) => hash === `test-hash:${password}` };

const yaml = ({ personal = true, extraUser = true } = {}) => `
version: 1
personal_spaces: ${personal}
users:
  - username: ps-ana
    name: Ps Ana
    email: ps-ana@test.test
    password_hash: "ps-hash-ana-000000000000"
    instance_admin: true
${extraUser ? `  - username: ps-bo
    name: Ps Bo
    password_hash: "ps-hash-bo-0000000000000"
` : ""}organizations:
  - slug: ps-team
    name: Ps Team
    members: { ps-ana: owner${extraUser ? ", ps-bo: viewer" : ""} }
`;

const apply = (text: string) => syncCommandConfig(db, parseCommandConfig(text, {}), hasher);
const userId = async (username: string) => (await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.username, username)))[0]!.id;
const ctxFor = async (id: string) => AuthContext.load(db, { userId: id, via: "ui", isInstanceAdmin: false });
const personalOf = async (id: string) =>
  (await db.select().from(schema.organizationSettings).where(eq(schema.organizationSettings.personalForUserId, id)))[0]?.organizationId;

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
});

afterAll(async () => {
  await pool.end();
});

describe("personal spaces", () => {
  it("gives each person one, listed first, with them as its only member", async () => {
    await apply(yaml());
    const [ana, bo] = [await userId("ps-ana"), await userId("ps-bo")];
    const anaSpace = await personalOf(ana);
    const boSpace = await personalOf(bo);
    expect(anaSpace).toBeTruthy();
    expect(boSpace).toBeTruthy();
    expect(anaSpace).not.toBe(boSpace);

    const members = await db.select().from(schema.member).where(eq(schema.member.organizationId, anaSpace!));
    expect(members.map((m) => [m.userId, m.role])).toEqual([[ana, "owner"]]);

    const orgs = await listOrganizations(db, await ctxFor(ana));
    expect(orgs[0]).toMatchObject({ id: anaSpace, name: "Personal", personal: true, role: "owner" });
    expect(orgs.find((o) => o.name === "Ps Team")?.personal).toBe(false);
  });

  it("is invisible to everyone else, including teammates", async () => {
    const [ana, bo] = [await userId("ps-ana"), await userId("ps-bo")];
    const anaSpace = (await personalOf(ana))!;
    const anaCtx = await ctxFor(ana);
    await createProduct(db, anaCtx, { organizationId: anaSpace, name: "Ps side project" });

    const boCtx = await ctxFor(bo);
    expect((await listOrganizations(db, boCtx)).some((o) => o.id === anaSpace)).toBe(false);
    expect(await listProducts(db, boCtx, anaSpace)).toEqual([]);
    expect((await listProducts(db, anaCtx, anaSpace)).map((p) => p.name)).toContain("Ps side project");
    // The AI sees it as personal too, so it can tell it apart from a team.
    const context = await getOrganizingContext(db, anaCtx);
    expect(context.organizations.find((o) => o.id === anaSpace)?.personal).toBe(true);
  });

  it("is idempotent: applying the file again changes nothing", async () => {
    const ana = await userId("ps-ana");
    const before = await personalOf(ana);
    const again = await apply(yaml());
    expect(again.organizations.created).toBe(0);
    expect(again.memberships.added).toBe(0);
    expect(await personalOf(ana)).toBe(before);
  });

  it("stays private when its owner leaves the file, and its data is kept", async () => {
    const bo = await userId("ps-bo");
    const boSpace = (await personalOf(bo))!;
    await apply(yaml({ extraUser: false }));
    expect(await db.select().from(schema.member).where(eq(schema.member.organizationId, boSpace))).toEqual([]);
    expect((await db.select().from(schema.organization).where(eq(schema.organization.id, boSpace))).length).toBe(1);
    // Back in the file: the same space returns, not a new one.
    await apply(yaml());
    expect(await personalOf(bo)).toBe(boSpace);
    expect((await db.select().from(schema.member).where(eq(schema.member.organizationId, boSpace))).map((m) => m.userId)).toEqual([bo]);
  });

  it("can be switched off, which closes them but keeps their data", async () => {
    const ids = [await userId("ps-ana"), await userId("ps-bo")];
    const spaces = (await Promise.all(ids.map(personalOf))) as string[];
    const off = await apply(yaml({ personal: false }));
    expect(off.warnings.some((w) => w.startsWith("Personal spaces are off"))).toBe(true);
    expect(await db.select().from(schema.member).where(inArray(schema.member.organizationId, spaces))).toEqual([]);
    expect((await listOrganizations(db, await ctxFor(ids[0]!))).some((o) => o.personal)).toBe(false);
    await apply(yaml());
    expect((await listOrganizations(db, await ctxFor(ids[0]!)))[0]?.id).toBe(spaces[0]);
  });
});
