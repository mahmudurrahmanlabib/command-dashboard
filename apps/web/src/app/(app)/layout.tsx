import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { ORG_COOKIE, SIDEBAR_COOKIE, TZ_COOKIE } from "@/lib/ui-prefs";

// Every page reads the session or the database per request. Never prerender (images build without a DB).
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ orgs, summary, features }, jar] = await Promise.all([getShellData(), cookies()]);
  // New people choose what they need first (Settings → Features changes it later).
  if (features.needsOnboarding) redirect("/welcome");
  return (
    <AppShell
      initialOrgId={orgs.find((o) => o.id === decodeURIComponent(jar.get(ORG_COOKIE)?.value ?? ""))?.id ?? null}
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
        calendar: features.features.calendar,
        content: features.features.content,
      }}
    >
      {children}
    </AppShell>
  );
}
