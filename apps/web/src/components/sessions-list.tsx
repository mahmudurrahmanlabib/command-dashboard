"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { BotIcon, MonitorIcon, SmartphoneIcon, TerminalIcon } from "lucide-react";
import { toast } from "sonner";
import { ago } from "@/components/cmd/primitives";
import { authClient } from "@/lib/auth-client";
import { describeDevice } from "@/components/admin/labels";

export type SessionRow = { id: string; token: string; userAgent?: string | null; ipAddress?: string | null; createdAt: Date | string; updatedAt: Date | string };

function where(ip: string | null | undefined) {
  if (!ip) return "unknown address";
  if (/^[0:]+1?$/.test(ip) || ip === "127.0.0.1" || ip === "::1") return "this machine";
  return ip;
}

const ICON = { desktop: MonitorIcon, phone: SmartphoneIcon, app: BotIcon, script: TerminalIcon };
const SHOWN = 6;

/** Devices signed in to your account, newest activity first, each with Sign out. */
export function SessionsList({ currentSessionId, initial }: { currentSessionId: string; initial: SessionRow[] }) {
  const router = useRouter();
  const [sessions, setSessions] = useState(initial);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Update the list locally: authClient.listSessions refuses sessions older than a day.
  const drop = (keep: (s: SessionRow) => boolean) => {
    setSessions((all) => all.filter(keep));
    router.refresh();
  };

  const sorted = [...sessions].sort((a, b) => {
    if (a.id === currentSessionId) return -1;
    if (b.id === currentSessionId) return 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
  const visible = showAll ? sorted : sorted.slice(0, SHOWN);
  const others = sessions.filter((s) => s.id !== currentSessionId).length;

  return (
    <div className="flex flex-col gap-3">
      <ul className="card m-0 flex list-none flex-col overflow-hidden p-0">
        {visible.map((s, i) => {
          const device = describeDevice(s.userAgent);
          const Icon = ICON[device.kind];
          const current = s.id === currentSessionId;
          return (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5" style={{ borderBottom: i === visible.length - 1 ? undefined : "1px solid var(--line)" }}>
              <span className="ri" aria-hidden="true"><Icon /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {device.label}
                  {current && <span className="chip ok xs">This device</span>}
                </span>
                <span className="truncate" style={{ fontSize: 12.5, color: "var(--faint)" }} title={s.userAgent ?? undefined}>
                  {where(s.ipAddress)} · active {ago(s.updatedAt)} · signed in {ago(s.createdAt)}
                </span>
              </span>
              {!current && (
                <button
                  type="button"
                  className="pill sm"
                  disabled={busy === s.id}
                  aria-label={`Sign out ${device.label}, active ${ago(s.updatedAt)}`}
                  onClick={async () => {
                    setBusy(s.id);
                    const res = await authClient.revokeSession({ token: s.token });
                    setBusy(null);
                    if (res.error) return void toast.error(res.error.message ?? "Couldn’t sign it out");
                    toast.success(`Signed out ${device.label}`);
                    drop((x) => x.id !== s.id);
                  }}
                >
                  {busy === s.id ? "Signing out…" : "Sign out"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {sorted.length > SHOWN && (
          <button type="button" className="pill sm" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show fewer" : `Show all ${sorted.length}`}
          </button>
        )}
        {others > 0 && (
          <button
            type="button"
            className="pill sm bad"
            disabled={pending}
            onClick={() =>
              start(async () => {
                if (!window.confirm(`Sign out ${others} other session${others === 1 ? "" : "s"}? This device stays signed in.`)) return;
                const res = await authClient.revokeOtherSessions();
                if (res.error) return void toast.error(res.error.message ?? "Couldn’t sign them out");
                toast.success("Signed out everywhere else");
                drop((x) => x.id === currentSessionId);
              })
            }
          >
            Sign out of {others} other session{others === 1 ? "" : "s"}
          </button>
        )}
      </div>
    </div>
  );
}
