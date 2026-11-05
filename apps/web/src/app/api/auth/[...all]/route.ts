import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

const handlers = toNextJsHandler(auth);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * MCP compatibility shim for dynamic client registration (ADR-0004).
 *
 * Desktop and CLI MCP clients (e.g. Claude Code) register http://localhost
 * redirect URIs and often leave out `application_type`. Under OIDC DCR the
 * default is "web", and web clients may not use loopback redirects, so the
 * registration would be rejected. RFC 8252 says loopback redirects belong to
 * native apps, so when EVERY redirect URI is http loopback and no type was
 * given, register the client as native. Anything else passes through
 * unchanged.
 */
async function withNativeLoopbackDefault(request: Request): Promise<Request> {
  if (!new URL(request.url).pathname.endsWith("/oauth2/register")) return request;
  const text = await request.text();
  // Rebuild from parts: Next's request subclass can't be passed to new Request().
  const rebuild = (body: string) => new Request(request.url, { method: request.method, headers: request.headers, body });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return rebuild(text);
  }
  const uris = Array.isArray(body.redirect_uris) ? (body.redirect_uris as unknown[]) : [];
  const allLoopback =
    uris.length > 0 &&
    uris.every((u) => {
      try {
        const url = new URL(String(u));
        return url.protocol === "http:" && LOOPBACK.has(url.hostname);
      } catch {
        return false;
      }
    });
  if (allLoopback && body.application_type === undefined) body.application_type = "native";
  return rebuild(JSON.stringify(body));
}

export const GET = handlers.GET;
export async function POST(request: Request) {
  return handlers.POST(await withNativeLoopbackDefault(request));
}
