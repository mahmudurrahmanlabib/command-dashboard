/**
 * OAuth discovery lives at the web root (RFC 8414 / RFC 9728), outside Better
 * Auth's /api/auth base path. Forward these requests to Better Auth, whose MCP
 * and OAuth provider plugins answer them:
 *   /.well-known/oauth-protected-resource/api/mcp
 *   /.well-known/oauth-authorization-server/api/auth
 *   /.well-known/openid-configuration/api/auth
 */
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

async function handle(request: Request) {
  if (!env.mcpEnabled) return new Response("Not found", { status: 404 });
  return auth.handler(request);
}

export const GET = handle;
export const HEAD = handle;
