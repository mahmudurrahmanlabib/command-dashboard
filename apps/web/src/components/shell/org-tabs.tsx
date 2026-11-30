import Link from "next/link";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type OrgTab = "overview" | "dashboards" | "products" | "resources" | "settings";

/**
 * The tabs of an organization: its Overview, its own Dashboards, Products and
 * Resources (the app's lists, filtered with ?org=), and its Settings. Every
 * page about one organization shows them, so it's always clear which
 * organization you're looking at and how to see everything again.
 */
export function OrgTabs({ org, active, showAllHref }: { org: { id: string; name: string; personal?: boolean }; active: OrgTab; showAllHref?: string }) {
  const q = `?org=${encodeURIComponent(org.id)}`;
  const tabs: { id: OrgTab; label: string; href: string }[] = [
    { id: "overview", label: "Overview", href: `/o/${org.id}` },
    { id: "dashboards", label: "Dashboards", href: `/dashboards${q}` },
    { id: "products", label: "Products", href: `/products${q}` },
    { id: "resources", label: "Resources", href: `/resources${q}` },
    { id: "settings", label: org.personal ? "Settings" : "Members and settings", href: `/o/${org.id}/settings` },
  ];
  return (
    <nav aria-label={`${org.personal ? "Your personal space" : org.name}`} className="flex flex-wrap items-center gap-2">
      {tabs.map((t) => (
        <Link key={t.id} href={t.href} className={cn("pill", t.id === active && "solid")} aria-current={t.id === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
      {showAllHref && (
        <Link href={showAllHref} className="pill sm ml-auto" title="Remove the organization filter">
          Only {org.personal ? "Personal" : org.name} <XIcon aria-hidden="true" />
          <span className="sr-only">: show every organization</span>
        </Link>
      )}
    </nav>
  );
}

/** "Only weDevs ✕": the filter a list is under, and the way back to everything. */
export function OrgFilterChip({ org, clearHref }: { org: { name: string; personal?: boolean }; clearHref: string }) {
  return (
    <Link href={clearHref} className="pill sm self-start" title="Remove the organization filter">
      Only {org.personal ? "Personal" : org.name} <XIcon aria-hidden="true" />
      <span className="sr-only">: show every organization</span>
    </Link>
  );
}
