"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { BellIcon, CircleAlertIcon, LogOutIcon, MonitorIcon, MoonIcon, SettingsIcon, SunIcon, TriangleAlertIcon } from "lucide-react";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";

export type Notice =
  | { kind: "proposal"; id: string; title: string; detail: string; href: string; client: string | null }
  | { kind: "issue"; id: string; title: string; detail: string; href: string; severity: "critical" | "warning" | "info" };

export function NotificationsButton({ notices }: { notices: Notice[] }) {
  const issues = notices.filter((n) => n.kind === "issue").length;
  const proposals = notices.length - issues;
  const label = notices.length
    ? `Notifications: ${[proposals && `${proposals} waiting for review`, issues && `${issues} open issue${issues === 1 ? "" : "s"}`].filter(Boolean).join(", ")}`
    : "Notifications";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="cbtn" type="button" aria-label={label}>
          <BellIcon aria-hidden="true" />
          {notices.length > 0 && (
            <span className="absolute right-[11px] top-[10px] size-2 rounded-full" style={{ background: issues ? "var(--red)" : "var(--orange)" }} />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 rounded-2xl p-2">
        <DropdownMenuLabel>Needs attention</DropdownMenuLabel>
        {notices.length === 0 && <p className="px-2 pb-2 text-sm" style={{ color: "var(--muted)" }}>Nothing right now. Proposals and open issues show up here.</p>}
        {notices.map((n) => (
          <DropdownMenuItem key={`${n.kind}-${n.id}`} asChild className="items-start gap-3 rounded-xl py-2">
            <Link href={n.href}>
              {n.kind === "proposal" ? (
                <ProviderLogo name={n.client ?? "command"} size={30} />
              ) : (
                <span
                  className="grid size-[30px] shrink-0 place-items-center rounded-[10px]"
                  style={{ background: n.severity === "critical" ? "var(--red-soft)" : "var(--amber-soft)", color: n.severity === "critical" ? "var(--red-tx)" : "var(--amber-tx)" }}
                  aria-hidden="true"
                >
                  {n.severity === "critical" ? <CircleAlertIcon className="size-4" /> : <TriangleAlertIcon className="size-4" />}
                </span>
              )}
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{n.title}</span>
                <span className="truncate text-xs" style={{ color: "var(--faint)" }}>{n.detail}</span>
              </span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AccountMenu({ user }: { user: { name: string; username: string | null; email: string; isInstanceAdmin: boolean } }) {
  const router = useRouter();
  const { setTheme, theme } = useTheme();
  const initials = user.name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account: ${user.name}`}
          className="grid size-11 shrink-0 place-items-center rounded-full text-[13px] font-semibold"
          style={{ background: "var(--card2)", color: "var(--text)" }}
        >
          {initials || "?"}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 rounded-2xl p-2">
        <DropdownMenuLabel className="flex flex-col">
          <span className="truncate">{user.name}</span>
          <span className="truncate text-xs font-normal" style={{ color: "var(--faint)" }}>
            {user.username ?? user.email}
            {user.isInstanceAdmin ? " · instance admin" : ""}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings/account"><SettingsIcon /> Account and security</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal" style={{ color: "var(--faint)" }}>Theme</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => setTheme("dark")} aria-checked={theme === "dark"}><MoonIcon /> Dark{theme === "dark" ? " ✓" : ""}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme("light")} aria-checked={theme === "light"}><SunIcon /> Light{theme === "light" ? " ✓" : ""}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme("system")} aria-checked={theme === "system"}><MonitorIcon /> System{theme === "system" ? " ✓" : ""}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await authClient.signOut();
            router.push("/login");
            router.refresh();
          }}
        >
          <LogOutIcon /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
