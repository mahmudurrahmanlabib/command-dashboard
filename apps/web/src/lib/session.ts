import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { AuthContext, type Principal } from "@command/core";
import { getDb } from "@command/db";
import { auth } from "./auth";

export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

/** The signed-in user's context, without the two-factor requirement. Only the two-factor setup page uses this directly. */
export const requireSignedIn = cache(async () => {
  const session = await getSession();
  if (!session) redirect("/login");
  const principal: Principal = {
    userId: session.user.id,
    via: "ui",
    isInstanceAdmin: (session.user as { role?: string | null }).role === "admin",
  };
  const ctx = await AuthContext.load(getDb(), principal);
  return { ctx, session, db: getDb() };
});

/** The signed-in user's authorization context. Sends people whose command.yaml entry requires 2FA to set it up first. */
export const requireContext = cache(async () => {
  const result = await requireSignedIn();
  const user = result.session.user as { twoFactorRequired?: boolean | null; twoFactorEnabled?: boolean | null };
  if (user.twoFactorRequired && !user.twoFactorEnabled) redirect("/two-factor");
  return result;
});
