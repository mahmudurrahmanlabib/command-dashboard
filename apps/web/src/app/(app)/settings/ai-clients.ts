import "server-only";
import { eq } from "drizzle-orm";
import { assistantName } from "@command/core";
import { schema, type Tx } from "@command/db";

/** The AI clients the signed-in person has allowed (their own OAuth consents). Client names are untrusted text. */
export async function connectedClients(db: Tx, userId: string) {
  const rows = await db
    .select({ clientId: schema.oauthConsent.clientId, scopes: schema.oauthConsent.scopes, createdAt: schema.oauthConsent.createdAt, updatedAt: schema.oauthConsent.updatedAt, name: schema.oauthClient.name, uri: schema.oauthClient.uri })
    .from(schema.oauthConsent)
    .leftJoin(schema.oauthClient, eq(schema.oauthClient.clientId, schema.oauthConsent.clientId))
    .where(eq(schema.oauthConsent.userId, userId));
  return rows
    .map((r) => ({ ...r, assistant: assistantName(r.name), scopes: (r.scopes ?? []).filter((s) => s.includes(":")) }))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}
