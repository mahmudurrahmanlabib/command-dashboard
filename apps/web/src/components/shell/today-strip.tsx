import Link from "next/link";
import { ArrowUpRightIcon, CalendarIcon } from "lucide-react";
import { getActivity, type ActivityEvent } from "@command/core";
import { hhmm } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { getShellData } from "@/lib/shell-data";

const PLURAL: Record<string, string> = { domain: "domains", container: "containers", application: "applications", server: "servers", repository: "repositories", database: "databases", service: "services", link: "links" };

function foundLabel(found: { type: string; count: number }[]) {
  if (!found.length) return "synced";
  return found
    .sort((a, b) => b.count - a.count)
    .slice(0, 2)
    .map((f) => `${f.count} ${f.count === 1 ? f.type : PLURAL[f.type] ?? `${f.type}s`}`)
    .join(", ");
}

function EventChip({ e }: { e: ActivityEvent }) {
  if (e.kind === "sync") {
    return (
      <Link
        href="/connections"
        className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full pl-1.5 pr-3 text-[12.5px] font-medium"
        style={{ background: "rgba(255,255,255,.38)" }}
        title={`${e.connectionName} synced at ${hhmm(e.at)}`}
      >
        <ProviderLogo name={e.provider} size={28} label={e.provider} />
        {hhmm(e.at)} · {foundLabel(e.found)}
      </Link>
    );
  }
  const who = e.clientName ?? "You";
  const text = e.kind === "proposal" ? `${who} proposed ${e.changes} change${e.changes === 1 ? "" : "s"}` : `You approved ${e.changes} change${e.changes === 1 ? "" : "s"}`;
  return (
    <Link
      href={`/inbox/${e.changeSetId}`}
      className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full pl-1.5 pr-3.5 text-[12.5px] font-semibold"
      style={{ background: "#FFFFFF" }}
    >
      <span className="grid size-7 place-items-center rounded-full" style={{ background: "#FFF1E3" }}>
        <ProviderLogo name={e.clientName ?? "command"} size={24} className="!bg-transparent" />
      </span>
      {hhmm(e.at)} · {text}
    </Link>
  );
}

/**
 * The Today strip from the design: the day's connector syncs and AI proposals
 * on an orange track, with a marker at the current time.
 */
export async function TodayStrip({ organizationId }: { organizationId?: string }) {
  const { ctx, db } = await getShellData();
  const events = await getActivity(db, ctx, { organizationId });
  const now = new Date();
  const date = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return (
    <div
      aria-label="Today’s activity"
      className="flex min-h-[68px] min-w-0 flex-[1_1_620px] items-center gap-3.5 rounded-full py-2 pl-[22px] pr-2"
      style={{ background: "var(--inv)", color: "var(--inv-tx)" }}
    >
      <span className="disp whitespace-nowrap text-[17px] font-medium">Today</span>
      <span className="hidden h-[30px] items-center gap-1.5 whitespace-nowrap rounded-full border border-current px-2.5 text-[12.5px] opacity-80 sm:inline-flex">
        <CalendarIcon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />
        {date}
      </span>
      <div className="flex h-[52px] min-w-0 flex-1 items-center gap-1.5 overflow-x-auto rounded-full p-1.5" style={{ background: "var(--orange)", color: "#1C1206" }}>
        {events.map((e) => (
          <EventChip key={`${e.kind}-${"changeSetId" in e ? e.changeSetId : e.connectionId}-${e.at.toISOString()}`} e={e} />
        ))}
        {events.length === 0 && <span className="whitespace-nowrap px-3 text-[12.5px] font-medium">No syncs or proposals yet today</span>}
        <span aria-label={`Now, ${hhmm(now)}`} className="flex flex-none flex-col items-center gap-0.5">
          <span className="rounded-md px-1.5 py-px text-[10px] font-bold" style={{ background: "#1C1206", color: "#FFFFFF" }}>{hhmm(now)}</span>
          <span className="h-5 w-0.5 rounded-sm" style={{ background: "#1C1206" }} />
        </span>
        <span className="h-10 min-w-12 flex-1 rounded-full" style={{ background: "rgba(255,255,255,.6)" }} />
      </div>
      <Link href="/review" className="cbtn" aria-label="Open activity" style={{ width: 52, height: 52, background: "#FFFFFF", borderColor: "rgba(0,0,0,.12)", color: "#111113" }}>
        <ArrowUpRightIcon aria-hidden="true" />
      </Link>
    </div>
  );
}
