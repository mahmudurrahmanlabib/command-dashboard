/**
 * "Connect your Google (or Microsoft) account": the OAuth 2.0 authorization
 * code flow with PKCE that adds or reconnects an integration that signs in at
 * the provider (Google Calendar, Gmail, Outlook).
 *
 *  - The state is random, stored only as a hash, works once, for the person
 *    who started it, within ten minutes. The PKCE verifier is encrypted.
 *  - Permissions are checked when the flow starts and again when it returns.
 *  - Tokens are stored encrypted with the new connection; the access token is
 *    refreshed during syncs (oauth-tokens.ts).
 * This never signs anyone in to Command: accounts still come from
 * command.yaml or Settings (ADR-0007).
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { newId, schema, type Database } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { getConnector } from "./connector-registry";
import { assertCanOwnConnection } from "./connections-admin";
import { ConnectorError } from "./connectors";
import { decryptSecret, encryptSecret } from "./crypto";
import { CommandError, forbidden, notFound } from "./errors";
import { oauthProvider, tokenRequest, type OAuthSecret } from "./oauth-tokens";
import { createHttpClient } from "./safe-fetch";

const TEN_MINUTES = 10 * 60_000;

const b64url = (b: Buffer) => b.toString("base64url");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function oauthRedirectUri(publicUrl: string) {
  return `${publicUrl.replace(/\/+$/, "")}/api/integrations/oauth/callback`;
}

/** Begin connecting: returns the provider's sign-in URL to send the browser to. */
export async function startIntegrationOAuth(
  db: Database,
  ctx: AuthContext,
  input: { provider: string; organizationId: string | null; productId?: string | null; name?: string; connectionId?: string; redirectUri: string },
): Promise<{ url: string }> {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't connect accounts");
  const def = getConnector(input.provider);
  if (!def || def.auth.kind !== "oauth2") throw new CommandError("invalid", "That integration doesn't sign in with OAuth");
  const provider = oauthProvider(def.auth.oauthProvider);
  if (!provider.clientId || !provider.clientSecret) {
    throw new CommandError("invalid", `${provider.label} sign-in isn't set up on this instance. Set ${provider.env.slice(0, 2).join(" and ")} in .env, register ${input.redirectUri} as a redirect URI, and restart Command`);
  }
  let organizationId = input.organizationId;
  let productId = input.productId ?? null;
  if (input.connectionId) {
    if (!ctx.canManageConnection(input.connectionId)) throw notFound("Connection");
    const [conn] = await db.select().from(schema.connection).where(eq(schema.connection.id, input.connectionId));
    if (!conn || conn.provider !== def.provider) throw notFound("Connection");
    organizationId = conn.ownerOrganizationId;
    productId = conn.productId;
  } else {
    assertCanOwnConnection(ctx, organizationId);
    if (productId) {
      const [p] = await db.select({ organizationId: schema.product.organizationId }).from(schema.product).where(eq(schema.product.id, productId));
      if (!p || p.organizationId !== organizationId) throw notFound("Product");
    }
  }
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const id = newId("oauthState");
  await db.insert(schema.oauthState).values({
    id,
    stateHash: sha256(state),
    provider: def.provider,
    userId: ctx.principal.userId,
    organizationId,
    productId,
    connectionId: input.connectionId ?? null,
    name: input.name?.trim().slice(0, 120) || null,
    codeVerifierCiphertext: encryptSecret(verifier, id).ciphertext,
    expiresAt: new Date(Date.now() + TEN_MINUTES),
  });
  const params = new URLSearchParams({
    client_id: provider.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: def.auth.scopes.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...provider.extraAuthParams,
  });
  return { url: `${provider.authorizeUrl}?${params}` };
}

/** The provider sent the browser back: exchange the code, then add or reconnect the connection. */
export async function completeIntegrationOAuth(
  db: Database,
  ctx: AuthContext,
  input: { state: string; code: string; redirectUri: string },
): Promise<{ connectionId: string; created: boolean; provider: string }> {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't connect accounts");
  // Single use: claim the row by marking it used, atomically.
  const [row] = await db
    .update(schema.oauthState)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.oauthState.stateHash, sha256(input.state)), isNull(schema.oauthState.usedAt), gt(schema.oauthState.expiresAt, new Date()), eq(schema.oauthState.userId, ctx.principal.userId)))
    .returning();
  if (!row) throw new CommandError("invalid", "This sign-in link expired or was already used. Start again from Connections");
  const def = getConnector(row.provider);
  if (!def || def.auth.kind !== "oauth2") throw new CommandError("invalid", "That integration doesn't sign in with OAuth");
  const provider = oauthProvider(def.auth.oauthProvider);
  const verifier = decryptSecret(row.codeVerifierCiphertext, 1, row.id);
  const http = createHttpClient({ allowPrivate: false });

  let tokens: Awaited<ReturnType<typeof tokenRequest>>;
  try {
    tokens = await tokenRequest(http, provider, { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri, code_verifier: verifier });
  } catch (e) {
    throw new CommandError("invalid", e instanceof ConnectorError ? e.message : `${provider.label} didn't accept the sign-in. Try again`);
  }
  if (!tokens.refresh_token) {
    throw new CommandError("invalid", `${provider.label} didn't grant offline access, so Command couldn't keep syncing. Remove Command's access in your ${provider.label} account settings, then connect again`);
  }
  let account: string | undefined;
  try {
    const me = await http.json<{ email?: string; mail?: string | null; userPrincipalName?: string }>({ url: provider.userinfoUrl, headers: { authorization: `Bearer ${tokens.access_token}` } });
    account = me.email ?? me.mail ?? me.userPrincipalName ?? undefined;
  } catch {
    account = undefined;
  }
  const secret: OAuthSecret = {
    refreshToken: tokens.refresh_token,
    accessToken: tokens.access_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    ...(tokens.scope ? { scope: tokens.scope } : {}),
    ...(account ? { account } : {}),
  };

  if (row.connectionId) {
    if (!ctx.canManageConnection(row.connectionId)) throw notFound("Connection");
    const { ciphertext, keyVersion } = encryptSecret(JSON.stringify(secret), row.connectionId);
    await db
      .update(schema.connection)
      .set({ credentialCiphertext: ciphertext, credentialKeyVersion: keyVersion, lastError: null, enabled: true, managedInUi: true })
      .where(eq(schema.connection.id, row.connectionId));
    await recordAudit(db, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: row.organizationId,
      action: "connection.reconnected",
      targetType: "connection",
      targetId: row.connectionId,
      result: "success",
      details: { provider: def.provider },
    });
    return { connectionId: row.connectionId, created: false, provider: def.provider };
  }

  // Permissions may have changed while the person was at the provider.
  assertCanOwnConnection(ctx, row.organizationId);
  const id = newId("connection");
  const { ciphertext, keyVersion } = encryptSecret(JSON.stringify(secret), id);
  const config = def.configSchema.safeParse({});
  await db.transaction(async (tx) => {
    await tx.insert(schema.connection).values({
      id,
      provider: def.provider,
      name: row.name || `${def.displayName}${account ? ` · ${account}` : ""}`,
      ownerOrganizationId: row.organizationId,
      productId: row.productId,
      config: config.success ? (config.data as Record<string, unknown>) : {},
      credentialCiphertext: ciphertext,
      credentialKeyVersion: keyVersion,
      enabled: true,
      managedInUi: true,
      createdByUserId: ctx.principal.userId,
    });
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: row.organizationId,
      action: "connection.created",
      targetType: "connection",
      targetId: id,
      result: "success",
      details: { provider: def.provider, signIn: provider.id },
    });
  });
  return { connectionId: id, created: true, provider: def.provider };
}
