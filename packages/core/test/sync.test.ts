import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb, schema, type Database } from "@command/db";
import { syncConnection } from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const CONN = "con_syncsyncsyncsync";

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.organization).values({ id: "org_sync", name: "Sync Org", slug: "sync-org", createdAt: now }).onConflictDoNothing();
  await db.insert(schema.connection).values({ id: CONN, provider: "docker", name: "Test host" });
  await db.insert(schema.rule).values({
    id: "rul_syncsyncsyncsync",
    organizationId: "org_sync",
    name: "labelled",
    match: { connectionId: CONN, conditions: [{ fact: "docker.labels.com.command.product", op: "equals", value: "alpha" }] },
    createdVia: "ui",
  });
});
afterAll(async () => pool.end());

const container = (name: string, labels: Record<string, string> = {}) => ({
  externalId: `ctr-${name}`,
  type: "container" as const,
  displayName: name,
  metadata: { docker: { host: "h1", labels } },
});

describe("connector sync (PRD 10.3, 10.4)", () => {
  it("creates, keeps stable ids, marks missing without deleting, restores, and runs rules", async () => {
    const first = await syncConnection(db, CONN, [container("api", { "com.command.product": "alpha" }), container("worker"), container("worker")]);
    expect(first).toMatchObject({ created: 2, updated: 0, missing: 0, assignedByRules: 1 });
    const [api] = await db.select().from(schema.resource).where(eq(schema.resource.externalId, "ctr-api"));
    expect(api!.organizationId).toBe("org_sync");

    // A rename keeps the same resource, and its assignment survives.
    const second = await syncConnection(db, CONN, [{ ...container("api-renamed", { "com.command.product": "alpha" }), externalId: "ctr-api" }]);
    expect(second).toMatchObject({ created: 0, updated: 1, missing: 1 });
    const [renamed] = await db.select().from(schema.resource).where(eq(schema.resource.externalId, "ctr-api"));
    expect(renamed!.id).toBe(api!.id);
    expect(renamed!.displayName).toBe("api-renamed");
    expect(renamed!.organizationId).toBe("org_sync");
    const [worker] = await db.select().from(schema.resource).where(eq(schema.resource.externalId, "ctr-worker"));
    expect(worker!.status).toBe("missing");

    const third = await syncConnection(db, CONN, [container("api", { "com.command.product": "alpha" }), container("worker")]);
    expect(third.restored).toBe(1);
  });

  it("strips control characters and unsafe URLs from provider data", async () => {
    await syncConnection(db, CONN, [{ externalId: "ctr-odd", type: "container", displayName: "bad\u0000name\u0007", url: "javascript:alert(1)", metadata: { docker: { note: "x\u0000y" } } }]);
    const [odd] = await db.select().from(schema.resource).where(eq(schema.resource.externalId, "ctr-odd"));
    expect(odd!.displayName).toBe("badname");
    expect(odd!.url).toBeNull();
    expect((odd!.metadata as { docker: { note: string } }).docker.note).toBe("xy");
  });
});
