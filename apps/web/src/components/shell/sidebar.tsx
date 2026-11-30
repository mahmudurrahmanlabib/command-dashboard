"use client";
/**
 * The primary sidebar from the design: outlined nav tiles grouped into
 * General / Organize / Admin, an organization switcher, ⌘K search, the
 * pending-proposal card and the "resources organized" gauge. It collapses to
 * an icon rail (cookie), and becomes a drawer on phones.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BotIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  FunnelIcon,
  HouseIcon,
  InboxIcon,
  LayersIcon,
  LayoutDashboardIcon,
  MenuIcon,
  PackageIcon,
  PlugIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  SquareCheckIcon,
  XIcon,
} from "lucide-react";
import type { OrgCounts, PendingProposal } from "@command/core";
import { Gauge } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { EntityLogo } from "@/components/logo";
import { PersonalMark } from "@/components/shell/personal-mark";
import { openSearch } from "@/components/shell/search-dialog";
import { useOrgScope } from "@/components/shell/org-scope";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SIDEBAR_COOKIE } from "@/lib/ui-prefs";
import { cn } from "@/lib/utils";

export type ShellOrg = { id: string; name: string; logo: string | null; role: string; personal: boolean; counts: OrgCounts };

export type SidebarProps = {
  orgs: ShellOrg[];
  all: OrgCounts;
  unassigned: number;
  pending: PendingProposal[];
  organized: number;
  totalResources: number;
  initialCollapsed: boolean;
};

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; match: (p: string) => boolean; count?: number; hot?: boolean };

const roleLabel = (r: string) => r.slice(0, 1).toUpperCase() + r.slice(1);

/** A personal space shows a person, unless someone gave it a logo. */
function OrgMark({ org, size }: { org: ShellOrg; size: number }) {
  if (org.personal && !org.logo) return <PersonalMark size={size} />;
  return <EntityLogo name={org.name} logo={org.logo} size={size} />;
}

function useNav(props: SidebarProps, counts: OrgCounts) {
  const groups: { label: string; items: NavItem[] }[] = [
    {
      label: "General",
      items: [
        { href: "/", label: "Home", icon: HouseIcon, match: (p) => p === "/" },
        { href: "/calendar", label: "Calendar", icon: CalendarDaysIcon, match: (p) => p.startsWith("/calendar") },
        { href: "/dashboards", label: "Dashboards", icon: LayoutDashboardIcon, match: (p) => /^\/(dashboards|d)(\/|$)/.test(p), count: counts.dashboards },
        { href: "/organizations", label: "Organizations", icon: Building2Icon, match: (p) => /^\/(organizations|o)(\/|$)/.test(p) },
        { href: "/products", label: "Products", icon: PackageIcon, match: (p) => /^\/(products|p)(\/|$)/.test(p), count: counts.products },
        { href: "/resources", label: "Resources", icon: LayersIcon, match: (p) => /^\/(resources|r)(\/|$)/.test(p), count: counts.resources },
        { href: "/ai", label: "AI", icon: BotIcon, match: (p) => p === "/ai" || p.startsWith("/ai/") },
      ],
    },
    {
      label: "Organize",
      items: [
        { href: "/inbox", label: "Unassigned", icon: InboxIcon, match: (p) => p === "/inbox", count: props.unassigned, hot: props.unassigned > 0 },
        { href: "/review", label: "Review", icon: SquareCheckIcon, match: (p) => p.startsWith("/review") || /^\/inbox\/.+/.test(p), count: props.pending.length, hot: props.pending.length > 0 },
        { href: "/rules", label: "Rules", icon: FunnelIcon, match: (p) => p.startsWith("/rules"), count: counts.rules },
      ],
    },
    {
      label: "Admin",
      items: [
        { href: "/connections", label: "Connections", icon: PlugIcon, match: (p) => p.startsWith("/connections"), count: counts.connections },
        { href: "/settings", label: "Settings", icon: SlidersHorizontalIcon, match: (p) => p.startsWith("/settings") },
      ],
    },
  ];
  return groups;
}

function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true" style={{ flex: "none" }}>
      <rect width="30" height="30" rx="9" style={{ fill: "var(--inv)" }} />
      <rect x="8" y="8" width="6" height="6" rx="1.6" style={{ fill: "var(--panel)" }} />
      <rect x="16" y="8" width="6" height="6" rx="1.6" style={{ fill: "var(--panel)" }} />
      <rect x="8" y="16" width="6" height="6" rx="1.6" style={{ fill: "var(--panel)" }} />
      <rect x="16" y="16" width="6" height="6" rx="3" style={{ fill: "var(--orange)" }} />
    </svg>
  );
}

function OrgSwitcher({ orgs, current, compact }: { orgs: ShellOrg[]; current: ShellOrg | null; compact?: boolean }) {
  const router = useRouter();
  const { setOrgId } = useOrgScope();
  const go = (org: ShellOrg | null) => {
    setOrgId(org?.id ?? null);
    router.push(org ? `/o/${org.id}` : "/");
  };
  const mine = orgs.find((o) => o.personal) ?? null;
  const teams = orgs.filter((o) => !o.personal);
  const label = `Switch organization. Current: ${current ? (current.personal ? "your personal space" : current.name) : "everything"}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {compact ? (
          <button type="button" className="avbtn" aria-label={label} style={{ width: 44, height: 44 }}>
            {current ? <OrgMark org={current} size={44} /> : <AllOrgsMark size={44} />}
          </button>
        ) : (
          <button
            type="button"
            aria-label={label}
            className="flex min-h-14 w-full items-center gap-2.5 rounded-[14px] border px-3 text-left"
            style={{ borderColor: "var(--line2)", background: "var(--card)" }}
          >
            {current ? <OrgMark org={current} size={34} /> : <AllOrgsMark size={34} />}
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate font-semibold">{current ? current.name : "Everything"}</span>
              <span className="truncate text-xs" style={{ color: "var(--faint)" }}>
                {current
                  ? current.personal
                    ? "Only you can see this"
                    : `${roleLabel(current.role)} · ${teams.findIndex((o) => o.id === current.id) + 1} of ${teams.length} orgs`
                  : `${teams.length} org${teams.length === 1 ? "" : "s"}${mine ? " + Personal" : ""}`}
              </span>
            </span>
            <ChevronsUpDownIcon className="i ml-auto" style={{ color: "var(--faint)" }} aria-hidden="true" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={compact ? "right" : "bottom"} className="w-64">
        <DropdownMenuItem onSelect={() => go(null)}>
          <AllOrgsMark size={22} /> Everything
        </DropdownMenuItem>
        {mine && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Just you</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => go(mine)}>
              <OrgMark org={mine} size={22} />
              <span className="min-w-0 flex-1 truncate">{mine.name}</span>
              <span className="text-xs" style={{ color: "var(--faint)" }}>Private</span>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Organizations</DropdownMenuLabel>
        {teams.map((o) => (
          <DropdownMenuItem key={o.id} onSelect={() => go(o)}>
            <OrgMark org={o} size={22} />
            <span className="min-w-0 flex-1 truncate">{o.name}</span>
            <span className="text-xs" style={{ color: "var(--faint)" }}>{roleLabel(o.role)}</span>
          </DropdownMenuItem>
        ))}
        {teams.length === 0 && <p className="px-2 py-1.5 text-sm" style={{ color: "var(--muted)" }}>You're not in any organization yet. Ask whoever runs Command to add you in command.yaml.</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AllOrgsMark({ size }: { size: number }) {
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: "var(--card2)", color: "var(--muted)" }}>
      <LayersIcon className="i" style={{ width: size * 0.45, height: size * 0.45 }} />
    </span>
  );
}

function ProposalCard({ pending, onNavigate }: { pending: PendingProposal[]; onNavigate?: () => void }) {
  const p = pending[0];
  if (!p) {
    return (
      <Link href="/settings/ai" onClick={onNavigate} className="flex gap-3 rounded-2xl border p-3.5" style={{ borderColor: "var(--line2)", background: "var(--card)" }}>
        <ProviderLogo name="claude" size={36} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">Connect your AI</span>
          <span className="text-xs" style={{ color: "var(--muted)" }}>Let Claude or ChatGPT organize this. You approve every change.</span>
        </span>
      </Link>
    );
  }
  const who = p.clientName ?? "You";
  const bits = [
    p.assignments ? `${p.assignments} to place` : null,
    p.rules ? `${p.rules} rule${p.rules === 1 ? "" : "s"}` : null,
    p.products ? `${p.products} product${p.products === 1 ? "" : "s"}` : null,
    p.dashboards ? `${p.dashboards} dashboard${p.dashboards === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return (
    <Link href={p.reviewPath} onClick={onNavigate} className="flex gap-3 rounded-2xl border p-3.5" style={{ borderColor: "var(--orange-line)", background: "var(--card)" }}>
      <ProviderLogo name={p.clientName ?? "command"} size={36} />
      <span className="flex min-w-0 flex-col gap-[3px]">
        <span className="font-semibold">
          {who}: <span style={{ color: "var(--orange-tx)" }}>{p.changes} change{p.changes === 1 ? "" : "s"} waiting</span>
        </span>
        <span className="line-clamp-2 text-xs" style={{ color: "var(--muted)" }}>
          {bits.join(" · ") || p.title}
          {pending.length > 1 ? ` · ${pending.length - 1} more` : ""}
        </span>
      </span>
    </Link>
  );
}

export function Sidebar(props: SidebarProps) {
  const pathname = usePathname();
  const { orgId } = useOrgScope();
  const [collapsed, setCollapsed] = useState(props.initialCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const current = props.orgs.find((o) => o.id === orgId) ?? null;
  // The sidebar's lists show everything, so their counts do too. An organization's own lists are its page's tabs.
  const counts = props.all;
  const groups = useNav(props, counts);

  useEffect(() => setMobileOpen(false), [pathname]);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "rail" : "full"}; path=/; max-age=31536000; samesite=lax`;
  };

  const full = (mobile: boolean) => (
    <nav
      aria-label="Primary"
      className={cn(
        "flex flex-col gap-[18px] overflow-y-auto rounded-3xl border px-3.5 py-[18px]",
        mobile ? "h-full w-[min(320px,88vw)]" : "sticky top-3.5 m-3.5 hidden h-[calc(100dvh-28px)] w-[264px] shrink-0 md:flex",
      )}
      style={{ background: "var(--panel)", borderColor: "var(--line)" }}
    >
      <div className="flex items-center gap-2.5 px-1 py-0.5">
        <Link href="/" className="flex items-center gap-2.5" aria-label="Command home">
          <Mark />
          <span className="disp text-xl font-semibold">Command</span>
        </Link>
        {mobile ? (
          <button className="cbtn ml-auto" type="button" aria-label="Close menu" onClick={() => setMobileOpen(false)} style={{ width: 36, height: 36, borderColor: "transparent" }}>
            <XIcon className="i" aria-hidden="true" />
          </button>
        ) : (
          <button className="cbtn ml-auto" type="button" aria-label="Collapse sidebar" onClick={toggle} style={{ width: 32, height: 32, borderColor: "transparent" }}>
            <ChevronLeftIcon className="i" aria-hidden="true" />
          </button>
        )}
      </div>

      <OrgSwitcher orgs={props.orgs} current={current} />

      <button
        type="button"
        onClick={openSearch}
        className="flex min-h-11 items-center gap-2.5 rounded-xl border px-3 text-left"
        style={{ borderColor: "var(--line)", background: "var(--page)", color: "var(--faint)" }}
      >
        <SearchIcon className="i" aria-hidden="true" />
        <span className="flex-1">Search</span>
        <span className="kbd">⌘K</span>
      </button>

      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-2">
          <span className="lbl px-1">{g.label}</span>
          {g.items.map((item) => {
            const on = item.match(pathname);
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} className={cn("nav", on && "on")} aria-current={on ? "page" : undefined}>
                <Icon aria-hidden={true} />
                {item.label}
                {item.count !== undefined && <span className={cn("cnt", item.hot && "hot")}>{item.count}</span>}
              </Link>
            );
          })}
        </div>
      ))}

      <div className="mt-auto flex flex-col gap-3">
        <ProposalCard pending={props.pending} onNavigate={() => setMobileOpen(false)} />
        {/* On short screens the gauge gives way so the nav and the proposal card stay visible. */}
        <div className="rounded-2xl border px-2.5 pb-3 pt-3.5 [@media(max-height:960px)]:hidden" style={{ background: "var(--card)", borderColor: "var(--line)" }}>
          <Gauge value={props.organized} total={props.totalResources} label="resources organized" />
        </div>
      </div>
    </nav>
  );

  const rail = (
    <nav
      aria-label="Primary"
      className="sticky top-3.5 m-3.5 hidden h-[calc(100dvh-28px)] w-[84px] shrink-0 flex-col items-center gap-2.5 overflow-y-auto rounded-3xl border py-4 md:flex"
      style={{ background: "var(--panel)", borderColor: "var(--line)" }}
    >
      <button className="rail" type="button" aria-label="Expand sidebar" onClick={toggle} style={{ borderColor: "transparent", background: "transparent" }}>
        <ChevronRightIcon aria-hidden="true" />
      </button>
      <OrgSwitcher orgs={props.orgs} current={current} compact />
      <RailButton label="Search ⌘K" onClick={openSearch}><SearchIcon aria-hidden="true" /></RailButton>
      {groups.map((g) => (
        <div key={g.label} className="contents">
          <span className="rsep" />
          {g.items.map((item) => {
            const on = item.match(pathname);
            const Icon = item.icon;
            const label = item.hot && item.count ? `${item.label}, ${item.count} waiting` : item.label;
            return (
              <Tooltip key={item.href}>
                <TooltipTrigger asChild>
                  <Link href={item.href} className={cn("rail", on && "on")} aria-label={label} aria-current={on ? "page" : undefined}>
                    <Icon aria-hidden={true} />
                    {item.hot && item.count ? <span className="rdot" /> : null}
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right">{label}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      ))}
      {props.pending[0] && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={props.pending[0].reviewPath}
              className="rail mt-auto"
              aria-label={`${props.pending[0].clientName ?? "You"}: ${props.pending[0].changes} changes waiting`}
              style={{ borderColor: "var(--orange-line)" }}
            >
              <ProviderLogo name={props.pending[0].clientName ?? "command"} size={30} />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="right">{`${props.pending[0].clientName ?? "You"}: ${props.pending[0].changes} changes waiting`}</TooltipContent>
        </Tooltip>
      )}
    </nav>
  );

  return (
    <>
      {collapsed ? rail : full(false)}

      {/* Phones: a menu button in the top-left opens the full sidebar as a drawer. */}
      <button
        type="button"
        className="cbtn fixed left-3 top-3 z-30 md:hidden"
        aria-label="Open menu"
        aria-expanded={mobileOpen}
        onClick={() => setMobileOpen(true)}
        style={{ background: "var(--panel)" }}
      >
        <MenuIcon className="i" aria-hidden="true" />
      </button>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 p-2.5">{full(true)}</div>
        </div>
      )}
    </>
  );
}

function RailButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="rail" aria-label={label} onClick={onClick}>{children}</button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
