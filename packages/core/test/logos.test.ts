/** Organization and product logos: validation, permissions, storage. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import { AuthContext, getMedia, isMediaPath, setLogo, sniffImageType, validateLogo, type Principal } from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const ids = { owner: "usr_logo_owner", editor: "usr_logo_editor", outsider: "usr_logo_out", org: "org_logo", other: "org_logo_other", product: "prd_logologologologo" };
const ui = (userId: string): Principal => ({ userId, via: "ui", isInstanceAdmin: false });
const ctxFor = (userId: string) => AuthContext.load(db, ui(userId));

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7c6a0a50000000049454e44ae426082", "hex");
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#f80"/></svg>');

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  for (const id of [ids.owner, ids.editor, ids.outsider]) {
    await db.insert(schema.user).values({ id, name: id, email: `${id}@test.test`, createdAt: now, updatedAt: now });
  }
  await db.insert(schema.organization).values([
    { id: ids.org, name: "Logo Org", slug: "logo-org", createdAt: now },
    { id: ids.other, name: "Other Org", slug: "logo-other", createdAt: now },
  ]);
  await db.insert(schema.member).values([
    { id: "mem_logo_1", organizationId: ids.org, userId: ids.owner, role: "owner", createdAt: now },
    { id: "mem_logo_2", organizationId: ids.org, userId: ids.editor, role: "editor", createdAt: now },
    { id: "mem_logo_3", organizationId: ids.other, userId: ids.outsider, role: "owner", createdAt: now },
  ]);
  await db.insert(schema.product).values({ id: ids.product, organizationId: ids.org, name: "Widget", slug: "widget" });
});

afterAll(async () => {
  await pool.end();
});

describe("logo validation", () => {
  it("judges the type from the bytes", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(SVG)).toBe("image/svg+xml");
    expect(sniffImageType(Buffer.from("GIF89a"))).toBeNull();
    expect(sniffImageType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
  });

  it("rejects scripted SVGs, other files and oversized images", () => {
    expect(() => validateLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toThrow(/scripts/);
    expect(() => validateLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect onload="x()"/></svg>'))).toThrow(/scripts/);
    expect(() => validateLogo(Buffer.from("just text"))).toThrow(/SVG, PNG/);
    expect(() => validateLogo(Buffer.concat([PNG, Buffer.alloc(1_000_001)]))).toThrow(/1 MB/);
  });
});

describe("setting logos", () => {
  it("lets owners change the organization logo, and editors only product logos", async () => {
    const editor = await ctxFor(ids.editor);
    await expect(setLogo(db, editor, { kind: "organization", id: ids.org }, { bytes: PNG })).rejects.toMatchObject({ code: "forbidden" });
    const { logo: productLogo } = await setLogo(db, editor, { kind: "product", id: ids.product }, { bytes: SVG });
    expect(isMediaPath(productLogo)).toBe(true);

    const owner = await ctxFor(ids.owner);
    const { logo } = await setLogo(db, owner, { kind: "organization", id: ids.org }, { bytes: PNG });
    const [org] = await db.select().from(schema.organization).where(eq(schema.organization.id, ids.org));
    expect(org!.logo).toBe(logo);
  });

  it("hides other organizations entirely", async () => {
    const outsider = await ctxFor(ids.outsider);
    await expect(setLogo(db, outsider, { kind: "organization", id: ids.org }, { bytes: PNG })).rejects.toMatchObject({ code: "not_found" });
    const [org] = await db.select().from(schema.organization).where(eq(schema.organization.id, ids.org));
    const mediaId = org!.logo!.split("/").pop()!;
    await expect(getMedia(db, outsider, mediaId)).rejects.toMatchObject({ code: "not_found" });
    const served = await getMedia(db, await ctxFor(ids.editor), mediaId);
    expect(served.contentType).toBe("image/png");
  });

  it("replacing or removing a logo deletes the old image", async () => {
    const owner = await ctxFor(ids.owner);
    const [before] = await db.select().from(schema.organization).where(eq(schema.organization.id, ids.org));
    const oldId = before!.logo!.split("/").pop()!;
    await setLogo(db, owner, { kind: "organization", id: ids.org }, { bytes: SVG, source: "dashboard-icons:test" });
    expect(await db.select().from(schema.media).where(eq(schema.media.id, oldId))).toHaveLength(0);
    await setLogo(db, owner, { kind: "organization", id: ids.org }, null);
    const [after] = await db.select().from(schema.organization).where(eq(schema.organization.id, ids.org));
    expect(after!.logo).toBeNull();
    expect(await db.select().from(schema.media).where(eq(schema.media.organizationId, ids.org))).toHaveLength(1); // only the product's
  });
});
