"use client";
/**
 * The desktop sidebar. It collapses to an icon rail; the choice is kept in a
 * cookie so the server renders the right width on the next page load.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BotIcon, ChevronLeftIcon, ChevronRightIcon, HomeIcon, InboxIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { EntityLogo } from "@/components/logo";
import { NavLink } from "@/components/nav-link";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { UserMenu } from "@/components/user-menu";
import { SIDEBAR_COOKIE } from "@/lib/ui-prefs";
import { cn } from "@/lib/utils";


type Org = { id: string; name: string; logo: string | null };
type User = { name: string; email: string; isInstanceAdmin: boolean };

function Mark() {
  return <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-foreground text-sm font-semibold text-background">C</span>;
}

function RailLink({ href, label, exact, children, dot }: { href: string; label: string; exact?: boolean; children: React.ReactNode; dot?: boolean }) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href}
          aria-label={label}
          aria-current={active ? "page" : undefined}
          className={cn(
            "relative grid size-10 place-items-center rounded-xl text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
            active && "bg-sidebar-accent text-sidebar-foreground",
          )}
        >
          {children}
          {dot && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-brand" />}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function Sidebar({ orgs, pendingCount, user, initialCollapsed }: { orgs: Org[]; pendingCount: number; user: User; initialCollapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "rail" : "full"}; path=/; max-age=31536000; samesite=lax`;
  };

  if (collapsed) {
    return (
      <TooltipProvider delayDuration={150}>
        <aside className="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-4 md:flex" aria-label="Sidebar">
          <Link href="/" aria-label="Command home" className="mb-1"><Mark /></Link>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" onClick={toggle} aria-label="Expand sidebar" className="mb-2 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                <ChevronRightIcon className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">Expand sidebar</TooltipContent>
          </Tooltip>
          <RailLink href="/?focus=search" label="Search"><SearchIcon className="size-4.5" /></RailLink>
          <RailLink href="/" label="Home" exact><HomeIcon className="size-4.5" /></RailLink>
          <RailLink href="/inbox" label={pendingCount ? `Inbox, ${pendingCount} waiting` : "Inbox"} dot={pendingCount > 0}><InboxIcon className="size-4.5" /></RailLink>
          <RailLink href="/settings/ai" label="Connect your AI"><BotIcon className="size-4.5" /></RailLink>
          <span className="my-2 h-px w-8 bg-border" />
          <nav className="flex flex-1 flex-col items-center gap-1 overflow-y-auto" aria-label="Organizations">
            {orgs.map((o) => (
              <RailLink key={o.id} href={`/o/${o.id}`} label={o.name}>
                <EntityLogo name={o.name} logo={o.logo} size={26} />
              </RailLink>
            ))}
          </nav>
          <RailLink href="/settings/account" label="Settings"><SettingsIcon className="size-4.5" /></RailLink>
          <UserMenu user={user} compact />
        </aside>
      </TooltipProvider>
    );
  }

  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r bg-sidebar px-3 py-4 md:flex" aria-label="Sidebar">
      <div className="mb-6 flex items-center gap-2 px-2">
        <Link href="/" className="flex items-center gap-2">
          <Mark />
          <span className="font-semibold tracking-tight">Command</span>
        </Link>
        <button type="button" onClick={toggle} aria-label="Collapse sidebar" className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
          <ChevronLeftIcon className="size-4" />
        </button>
      </div>
      <form action="/" className="mb-4 px-1">
        <label className="relative block">
          <span className="sr-only">Search</span>
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            name="q"
            placeholder="Search everything"
            className="h-9 w-full rounded-lg border bg-background pl-8 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
      </form>
      <nav className="flex flex-col gap-0.5" aria-label="Main">
        <NavLink href="/" icon={<HomeIcon className="size-4" />} exact>Home</NavLink>
        <NavLink href="/inbox" icon={<InboxIcon className="size-4" />} badge={pendingCount || undefined}>Inbox</NavLink>
        <NavLink href="/settings/ai" icon={<BotIcon className="size-4" />}>Connect your AI</NavLink>
      </nav>
      <div className="mb-2 mt-6 px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Organizations</div>
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="Organizations">
        {orgs.map((o) => (
          <NavLink key={o.id} href={`/o/${o.id}`} icon={<EntityLogo name={o.name} logo={o.logo} size={20} />}>
            {o.name}
          </NavLink>
        ))}
        {orgs.length === 0 && <p className="px-2 text-sm text-muted-foreground">No organizations yet.</p>}
      </nav>
      <div className="mt-4 flex items-center gap-1 border-t pt-3">
        <UserMenu user={user} />
        <Link href="/settings/account" className="ml-auto rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Settings">
          <SettingsIcon className="size-4" />
        </Link>
      </div>
    </aside>
  );
}
