import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { getCurrentOrgId, getShellData } from "@/lib/shell-data";
import { SIDEBAR_COOKIE, TZ_COOKIE } from "@/lib/ui-prefs";

// Every page reads the session or the database per request. Never prerender (images build without a DB).
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ orgs, summary }, currentOrgId, jar] = await Promise.all([getShellData(), getCurrentOrgId(), cookies()]);
  return (
    <AppShell
      initialOrgId={currentOrgId}
      timeZone={jar.get(TZ_COOKIE)?.value ? decodeURIComponent(jar.get(TZ_COOKIE)!.value) : null}
      sidebar={{
        orgs: orgs.map((o) => ({
          id: o.id,
          name: o.name,
          logo: o.logo,
          role: o.role,
          personal: o.personal,
          counts: summary.orgs[o.id] ?? { dashboards: 0, products: 0, resources: 0, rules: 0, connections: 0 },
        })),
        all: summary.all,
        unassigned: summary.unassigned,
        pending: summary.pending,
        organized: summary.organized,
        totalResources: summary.totalResources,
        initialCollapsed: jar.get(SIDEBAR_COOKIE)?.value === "rail",
      }}
    >
      {children}
    </AppShell>
  );
}
