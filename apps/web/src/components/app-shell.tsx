import Link from "next/link";
import { BotIcon, InboxIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { Sidebar } from "@/components/sidebar";

type Org = { id: string; name: string; role: string; logo: string | null };

export function AppShell({
  orgs,
  pendingCount,
  user,
  sidebarCollapsed,
  children,
}: {
  orgs: Org[];
  pendingCount: number;
  user: { name: string; email: string; isInstanceAdmin: boolean };
  sidebarCollapsed: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh">
      <Sidebar orgs={orgs} pendingCount={pendingCount} user={user} initialCollapsed={sidebarCollapsed} />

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
