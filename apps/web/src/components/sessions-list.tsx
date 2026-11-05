"use client";
import { useEffect, useState } from "react";
import { MonitorSmartphoneIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

type SessionRow = { id: string; token: string; userAgent?: string | null; ipAddress?: string | null; createdAt: Date | string; updatedAt: Date | string };

export function SessionsList({ currentSessionId }: { currentSessionId: string }) {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const load = async () => {
    const res = await authClient.listSessions();
    setSessions((res.data as SessionRow[] | null) ?? []);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!sessions) return <p className="text-sm text-muted-foreground">Loading sessions…</p>;
  return (
    <div className="grid gap-3">
      <ul className="divide-y rounded-xl border bg-card">
        {sessions.map((s) => (
          <li key={s.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            <MonitorSmartphoneIcon className="size-4 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate">{s.userAgent ?? "Unknown device"}</div>
              <div className="text-xs text-muted-foreground">
                {s.ipAddress ?? "unknown IP"} · active {new Date(s.updatedAt).toLocaleString()}
                {s.id === currentSessionId && <span className="ml-2 font-medium text-success">This session</span>}
              </div>
            </div>
            {s.id !== currentSessionId && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await authClient.revokeSession({ token: s.token });
                  if (res.error) return void toast.error(res.error.message ?? "Couldn't revoke");
                  toast.success("Session revoked");
                  void load();
                }}
              >
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
      {sessions.length > 1 && (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={async () => {
            await authClient.revokeOtherSessions();
            toast.success("Signed out everywhere else");
            void load();
          }}
        >
          Sign out of all other sessions
        </Button>
      )}
    </div>
  );
}
