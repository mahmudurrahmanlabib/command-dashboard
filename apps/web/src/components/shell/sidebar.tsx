"use client";
/**
 * The primary sidebar from the design: outlined nav tiles grouped into
 * General / Resources / Organize / Admin (the organization is chosen in the top bar), ⌘K search, the
 * pending-proposal card and the "resources organized" gauge. It collapses to
 * an icon rail (cookie), and becomes a drawer on phones.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AppWindowIcon,
  BotIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FunnelIcon,
  GlobeIcon,
  MegaphoneIcon,
  HouseIcon,
  InboxIcon,
  MenuIcon,
  PlugIcon,
  SearchIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  SquareCheckIcon,
  XIcon,
} from "lucide-react";
import type { OrgCounts, PendingProposal } from "@command/core";
import { Gauge } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { openSearch } from "@/components/shell/search-dialog";
import { useOrgScope } from "@/components/shell/org-scope";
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
  /** Switched off in Settings → Features: hidden from the menu. */
  calendar: boolean;
  content: boolean;
};

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; match: (p: string) => boolean; count?: number; hot?: boolean };

function useNav(props: SidebarProps, orgId: string | null) {
  // Home is the organization you're in (chosen in the top bar), or everything.
  const home = orgId ? `/o/${orgId}` : "/";
  const groups: { label: string; items: NavItem[] }[] = [
    {
      label: "General",
      items: [
        { href: home, label: "Home", icon: HouseIcon, match: (p) => p === "/" || /^\/(o|p|r)\//.test(p) },
        ...(props.calendar ? [{ href: "/calendar", label: "Calendar", icon: CalendarDaysIcon, match: (p: string) => p.startsWith("/calendar") }] : []),
        ...(props.content ? [{ href: "/content", label: "Content", icon: MegaphoneIcon, match: (p: string) => p.startsWith("/content") }] : []),
        { href: "/ai", label: "AI", icon: BotIcon, match: (p) => p === "/ai" || p.startsWith("/ai/") },
      ],
    },
    {
      label: "Resources",
      items: [
        { href: "/resources/domains", label: "Domains", icon: GlobeIcon, match: (p) => p === "/resources/domains" },
        { href: "/resources/hosting", label: "Hosting & cloud", icon: ServerIcon, match: (p) => p === "/resources/hosting" },
        { href: "/resources/apps", label: "Apps & services", icon: AppWindowIcon, match: (p) => p === "/resources/apps" },
      ],
    },
    {
      label: "Organize",
      items: [
        { href: "/inbox", label: "Unassigned", icon: InboxIcon, match: (p) => p === "/inbox", count: props.unassigned, hot: props.unassigned > 0 },
        { href: "/review", label: "Review", icon: SquareCheckIcon, match: (p) => p.startsWith("/review") || /^\/inbox\/.+/.test(p), count: props.pending.length, hot: props.pending.length > 0 },
        { href: "/rules", label: "Rules", icon: FunnelIcon, match: (p) => p.startsWith("/rules"), count: props.all.rules },
      ],
    },
    {
      label: "Admin",
      items: [
        { href: "/connections", label: "Connections", icon: PlugIcon, match: (p) => p.startsWith("/connections"), count: props.all.connections },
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

function ProposalCard({ pending, onNavigate }: { pending: PendingProposal[]; onNavigate?: () => void }) {
  const p = pending[0];
  if (!p) {
    return (
      <Link href="/settings/ai" onClick={onNavigate} className="flex gap-3 rounded-2xl border p-3.5" style={{ borderColor: "var(--line2)", background: "var(--card)" }}>
        <ProviderLogo name="claude" size={36} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">Connect your AI</span>
          <span className="text-xs" style={{ color: "var(--muted)" }}>Let Claude or ChatGPT organize this. You approve what it proposes.</span>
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
  const groups = useNav(props, orgId);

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
