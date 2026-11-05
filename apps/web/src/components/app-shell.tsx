import Link from "next/link";
import { BotIcon, HomeIcon, InboxIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { NavLink } from "@/components/nav-link";
import { UserMenu } from "@/components/user-menu";

type Org = { id: string; name: string; role: string };

function orgMonogram(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function AppShell({
  orgs,
  pendingCount,
  user,
  children,
}: {
  orgs: Org[];
  pendingCount: number;
  user: { name: string; email: string; isInstanceAdmin: boolean };
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r bg-sidebar px-3 py-4 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2 px-2">
          <span className="grid size-7 place-items-center rounded-lg bg-foreground text-background text-sm font-semibold">C</span>
          <span className="font-semibold tracking-tight">Command</span>
        </Link>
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
          <NavLink href="/" icon={<HomeIcon className="size-4" />} exact>
            Home
          </NavLink>
          <NavLink href="/inbox" icon={<InboxIcon className="size-4" />} badge={pendingCount || undefined}>
            Inbox
          </NavLink>
          <NavLink href="/settings/ai" icon={<BotIcon className="size-4" />}>
            Connect your AI
          </NavLink>
        </nav>
        <div className="mt-6 mb-2 px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Organizations</div>
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="Organizations">
          {orgs.map((o) => (
            <NavLink
              key={o.id}
              href={`/o/${o.id}`}
              icon={<span className="grid size-5 place-items-center rounded-md bg-brand-soft text-[10px] font-semibold text-brand">{orgMonogram(o.name)}</span>}
            >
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

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile header */}
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b bg-background/90 px-4 py-2 backdrop-blur md:hidden">
          <Link href="/" className="font-semibold">Command</Link>
          <nav className="ml-auto flex items-center gap-1 overflow-x-auto text-sm">
            <Link href="/?focus=search" className="rounded-md p-2" aria-label="Search"><SearchIcon className="size-4" /></Link>
            <Link href="/inbox" className="relative rounded-md p-2" aria-label="Inbox">
              <InboxIcon className="size-4" />
              {pendingCount > 0 && <span className="absolute right-1 top-1 size-2 rounded-full bg-brand" />}
            </Link>
            <Link href="/settings/ai" className="rounded-md p-2" aria-label="Connect your AI"><BotIcon className="size-4" /></Link>
            <Link href="/settings/account" className="rounded-md p-2" aria-label="Settings"><SettingsIcon className="size-4" /></Link>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-10">{children}</main>
      </div>
    </div>
  );
}
