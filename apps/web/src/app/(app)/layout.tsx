import { cookies } from "next/headers";
import { listChangeSets, listOrganizations } from "@command/core";
import { AppShell } from "@/components/app-shell";
import { SIDEBAR_COOKIE } from "@/lib/ui-prefs";
import { requireContext } from "@/lib/session";

// Every page reads the session or the database per request. Never prerender (images build without a DB).
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { ctx, db, session } = await requireContext();
  const [orgs, pending] = await Promise.all([listOrganizations(db, ctx), listChangeSets(db, ctx, { status: "pending" })]);
  const sidebarCollapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === "rail";
  return (
    <AppShell
      orgs={orgs}
      pendingCount={pending.filter((c) => c.createdByUserId === ctx.principal.userId).length}
      user={{ name: session.user.name, email: session.user.email, isInstanceAdmin: ctx.principal.isInstanceAdmin }}
      sidebarCollapsed={sidebarCollapsed}
    >
      {children}
    </AppShell>
  );
}
