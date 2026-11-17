import Link from "next/link";
import type { DashboardSummary } from "@command/core";
import { Chip, NotchArrow, ago } from "@/components/cmd/primitives";
import { EntityLogo } from "@/components/logo";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A dashboard as a notched card: what it holds and who edited it last. */
export function DashboardCard({ d, org, you }: { d: DashboardSummary; org: { name: string; logo: string | null }; you: string }) {
  const editor = d.editedBy ? (d.editedBy.userId === you ? "you" : d.editedBy.via === "mcp" ? `${d.editedBy.name ?? "someone"} via AI` : d.editedBy.name ?? "someone") : null;
  const health = ["uptime", "issues", "domain-expiry", "hosting"].filter((t) => d.widgetTypes[t]).length;
  return (
    <Link href={`/d/${d.id}`} className="nc flex flex-col gap-4 p-5" style={{ minHeight: 196 }}>
      <NotchArrow />
      <EntityLogo name={org.name} logo={org.logo} size={44} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="disp truncate" style={{ fontSize: 22, fontWeight: 500 }}>{d.title}</span>
        <span className="text-[13px]" style={{ color: "var(--muted)" }}>
          {plural(d.sections.length, "section")} · {plural(d.widgets, "widget")}
          {health ? ` · ${health} health chart${health === 1 ? "" : "s"}` : ""}
        </span>
      </span>
      {d.sections.length > 0 && (
        <span className="flex flex-wrap gap-1.5">
          {d.sections.slice(0, 4).map((s, i) => <Chip key={`${s}-${i}`}>{s}</Chip>)}
          {d.sections.length > 4 && <Chip>+{d.sections.length - 4}</Chip>}
        </span>
      )}
      <span className="mt-auto text-[12.5px]" style={{ color: "var(--faint)" }} suppressHydrationWarning>
        {editor ? `Edited by ${editor} · ` : ""}
        {ago(d.updatedAt)}
      </span>
    </Link>
  );
}

