// Applies database migrations before the app starts. Runs inside the container.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: new URL("./migrations", import.meta.url).pathname });
  console.log("[command] database migrations applied");
} catch (e) {
  console.error("[command] migration failed:", e.message);
  process.exit(1);
} finally {
  await pool.end();
}
