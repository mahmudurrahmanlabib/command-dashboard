import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { AuthContext, type Principal } from "@command/core";
import { getDb } from "@command/db";
import { auth, userCount } from "./auth";

export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

/** The signed-in user's authorization context, or a redirect to setup or login. */
export const requireContext = cache(async () => {
  const session = await getSession();
  if (!session) {
    redirect((await userCount()) === 0 ? "/setup" : "/login");
  }
  const principal: Principal = {
    userId: session.user.id,
    via: "ui",
    isInstanceAdmin: (session.user as { role?: string | null }).role === "admin",
  };
  const ctx = await AuthContext.load(getDb(), principal);
  return { ctx, session, db: getDb() };
});
