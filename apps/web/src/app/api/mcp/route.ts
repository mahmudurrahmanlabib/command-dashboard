/**
 * Remote MCP endpoint. Requests must carry an OAuth access token issued by
 * Command's own authorization server (Better Auth MCP plugin) and bound to
 * this resource. The token's user and scopes become the request's principal,
 * and @command/core authorizes every tool call against them.
 */
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, hostHeaderValidationResponse } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import type { Principal } from "@command/core";
import { getDb, schema } from "@command/db";
import { createCommandMcpServer } from "@command/mcp";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

const allowedHosts = [new URL(env.publicUrl).hostname, "localhost", "127.0.0.1", "[::1]"];

const mcp = createMcpHandler(
  async ({ authInfo }) => {
    const userId = String(authInfo?.extra?.userId ?? "");
    const [user] = await getDb().select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.id, userId));
    const principal: Principal = {
      userId,
      via: "mcp",
      clientId: authInfo?.clientId,
      scopes: new Set(authInfo?.scopes ?? []),
      isInstanceAdmin: user?.role === "admin",
    };
    return createCommandMcpServer({ db: getDb(), principal, publicUrl: env.publicUrl });
  },
  {
    // Serve both the 2026-07-28 protocol and older 2025-era clients.
    legacy: "stateless",
    onerror: (e) => console.error("[mcp]", e.message),
  },
);

const protectedHandler = requireMcpAuth(
  auth,
  async (request, claims) => {
    const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
    const clientId = String(claims.azp ?? claims.client_id ?? "unknown");
    if (!claims.sub) return new Response("Token has no subject", { status: 401 });
    return mcp.fetch(request, {
      authInfo: { token: "", clientId, scopes, expiresAt: claims.exp, extra: { userId: claims.sub } },
    });
  },
  { resource: env.mcpResource, challengeScopes: ["resource:read", "dashboard:read", "resource:organize", "dashboard:write", "content:read", "content:write"] },
);

async function handle(request: Request) {
  if (!env.mcpEnabled) return new Response("Not found", { status: 404 });
  const rejected = hostHeaderValidationResponse(request, allowedHosts);
  if (rejected) return rejected;
  return protectedHandler(request);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
