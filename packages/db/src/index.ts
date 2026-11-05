import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index";

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema>;
/** A database handle or an open transaction. Services accept either. */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0] | Database;

const globalForDb = globalThis as unknown as { __commandPool?: pg.Pool; __commandDb?: Database };

export function getPool(): pg.Pool {
  if (!globalForDb.__commandPool) {
    // The pool connects lazily, so importing this at build time without DATABASE_URL is fine.
    const connectionString = process.env.DATABASE_URL;
    globalForDb.__commandPool = new pg.Pool({ connectionString, max: 10 });
  }
  return globalForDb.__commandPool;
}

export function getDb(): Database {
  if (!globalForDb.__commandDb) {
    globalForDb.__commandDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__commandDb;
}

export function createDb(connectionString: string): { db: Database; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString, max: 5 });
  return { db: drizzle(pool, { schema }), pool };
}

export { schema };
export { newId, type IdKind } from "./ids";
