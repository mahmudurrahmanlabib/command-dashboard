/**
 * Where Google and Microsoft send the browser back after "Connect". Finishes the OAuth flow
 * in core (state check, code exchange, encrypted storage), starts a first sync in the
 * background, and returns to the page the integration belongs on.
 */
import { NextResponse, type NextRequest } from "next/server";
import { AuthContext, CommandError, completeIntegrationOAuth, getConnector, oauthRedirectUri, syncInBackground, type Principal } from "@command/core";
import { getDb } from "@command/db";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

function back(path: string, params: Record<string, string>) {
  const url = new URL(path, env.publicUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url, { status: 303 });
}

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return back("/login", {});
  const q = req.nextUrl.searchParams;
  const error = q.get("error");
  if (error) {
    // The provider's error code is shown as text, cut short.
    return back("/connections", { oauth: "error", message: error === "access_denied" ? "Access was not granted" : `The provider said: ${error.slice(0, 60)}` });
  }
  const state = q.get("state");
  const code = q.get("code");
  if (!state || !code) return back("/connections", { oauth: "error", message: "The sign-in came back incomplete. Try again" });
  const principal: Principal = { userId: session.user.id, via: "ui", isInstanceAdmin: (session.user as { role?: string | null }).role === "admin" };
  const db = getDb();
  try {
    const ctx = await AuthContext.load(db, principal);
    const { connectionId, created, provider } = await completeIntegrationOAuth(db, ctx, { state, code, redirectUri: oauthRedirectUri(env.publicUrl) });
    syncInBackground(db, connectionId);
    const category = getConnector(provider)?.category;
    return back(category === "calendar" ? "/calendar" : "/connections", { connected: created ? "new" : "again" });
  } catch (e) {
    const message = e instanceof CommandError ? e.message : "Connecting failed. Check the server logs";
    if (!(e instanceof CommandError)) console.error("[command] OAuth callback failed", e);
    return back("/connections", { oauth: "error", message: message.slice(0, 200) });
  }
}
