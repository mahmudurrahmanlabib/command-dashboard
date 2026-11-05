import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createDb } from "./index";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const { db, pool } = createDb(url);

try {
  await migrate(db, { migrationsFolder: path.resolve(here, "../migrations") });
  console.log("Migrations applied.");
} finally {
  await pool.end();
}
