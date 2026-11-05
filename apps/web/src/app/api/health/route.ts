import { sql } from "drizzle-orm";
import { getDb } from "@command/db";

export const dynamic = "force-dynamic";

/** Liveness and readiness (PRD 13.4, 13.5). It reports no internals beyond up or down. */
export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "error", database: "unreachable" }, { status: 503 });
  }
}
