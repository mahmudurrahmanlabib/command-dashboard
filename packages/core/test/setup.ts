import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "@command/db";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://command:command@localhost:5432/command_test";

/** Vitest global setup: reset the test database and apply migrations. */
export default async function setup() {
  const { db, pool } = createDb(TEST_DB_URL);
  await db.execute(sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`);
  const here = path.dirname(fileURLToPath(import.meta.url));
  await migrate(db, { migrationsFolder: path.resolve(here, "../../db/migrations") });
  await pool.end();
}
