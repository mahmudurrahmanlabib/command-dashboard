/**
 * Small pieces shared by the product page, the resource page and the
 * Products / Resources lists: source and "placed here by" chips, time
 * formatting, and the timeline row. Provider text is rendered as text only.
 */
import Link from "next/link";
import type { CatalogPlacement, CatalogResource } from "@command/core";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { ProviderMark, RuleIcon, conditionShort, providerName } from "@/components/catalog/resource-facts";
import { cn } from "@/lib/utils";

/** "10:42" today, "Nov 5, 13:26" before that. */
export function when(date: Date | string | null | undefined): string {
  if (!date) return "";
  const d = typeof date === "string" ? new Date(date) : date;
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}, ${time}`;
}

/** "Nov 5" (or "Today"). */
export function day(date: Date | string | null | undefined): string {
  if (!date) return "";
  const d = typeof date === "string" ? new Date(date) : date;
  if (d.toDateString() === new Date().toDateString()) return "Today";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "11 minutes", "3 hours", "2 days". */
export function span(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"}`;
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * A short label for a resource inside its product: "AtlasAgents Console" →
 * "Console", "atlasagents-api" → "API". Display only.
 */
export function shortName(name: string, productName: string): string {
  const prefix = productName.trim().toLowerCase();
  const n = name.trim();
  if (prefix && n.toLowerCase().startsWith(prefix)) {
    const rest = n.slice(prefix.length).replace(/^[\s\-_.:/]+/, "");
    if (rest) return rest.length <= 3 ? rest.toUpperCase() : rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return n;
}

/** The Source column: "Manual", or the provider's logo and name. */
export function SourceChip({ resource }: { resource: Pick<CatalogResource, "source" | "provider"> }) {
  if (resource.source === "connector" && resource.provider) {
    return (
      <span className="chip">
        <ProviderMark provider={resource.provider} />
        {providerName(resource.provider)}
      </span>
    );
  }
  return <span className="chip">{resource.source === "ai" ? "Added by AI" : "Manual"}</span>;
}

/** The "Placed here by" column. */
export function PlacementChip({ placement }: { placement: CatalogPlacement }) {
  switch (placement.kind) {
    case "unassigned":
      return <span style={{ color: "var(--muted)" }}>Not placed yet</span>;
    case "rule":
      return (
        <span className="chip rule" title={[placement.ruleName, placement.condition ? `${placement.condition.fact} = ${String(placement.condition.value)}` : null].filter(Boolean).join(": ") || undefined} style={{ maxWidth: 240 }}>
          <RuleIcon />
          <span className="truncate">Rule{placement.condition ? ` · ${conditionShort(placement.condition)}` : placement.ruleName ? ` · ${placement.ruleName}` : ""}</span>
        </span>
      );
    case "ai": {
      const approved = placement.approvedByYou ? "you approved" : placement.approvedBy ? `${placement.approvedBy} approved` : "approved";
      const body = (
        <>
          <ProviderMark provider={placement.assistant} />
          {placement.assistant} · {approved}
        </>
      );
      return placement.changeSetId ? (
        <Link href={`/inbox/${placement.changeSetId}`} className="chip hot">
          {body}
        </Link>
      ) : (
        <span className="chip hot">{body}</span>
      );
    }
    case "manual":
      return (
        <span style={{ color: "var(--muted)" }} className="whitespace-nowrap">
          {[placement.by ?? "By hand", placement.at ? daySimple(placement.at) : null].filter(Boolean).join(" · ")}
        </span>
      );
  }
}

function daySimple(d: Date) {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/* ---- Timeline (.tl) ------------------------------------------------------ */

export type TimelineIcon =
  | { kind: "provider"; name: string | null }
  | { kind: "tone"; tone: "green" | "violet" | "red" | "orange" | "muted"; icon: React.ReactNode }
  | { kind: "initials"; name: string | null };

function initials(name: string | null) {
  if (!name) return "·";
  const parts = name.trim().split(/\s+/);
  return (parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : name.slice(0, 2)).toUpperCase();
}

function TimelineMark({ icon }: { icon: TimelineIcon }) {
  if (icon.kind === "provider") return <ProviderLogo name={icon.name} size={30} />;
  if (icon.kind === "initials") {
    return (
      <span aria-hidden="true" className="grid place-items-center rounded-full" style={{ width: 30, height: 30, background: "var(--card2)", fontSize: 11, fontWeight: 600 }}>
        {initials(icon.name)}
      </span>
    );
  }
  const bg = icon.tone === "muted" ? "var(--card2)" : `var(--${icon.tone}-soft)`;
  const fg = icon.tone === "muted" ? "var(--muted)" : `var(--${icon.tone}-tx)`;
  return (
    <span aria-hidden="true" className="grid place-items-center rounded-full [&>svg]:size-[15px]" style={{ width: 30, height: 30, background: bg, color: fg }}>
      {icon.icon}
    </span>
  );
}

export type TimelineEntry = { key: string; icon: TimelineIcon; title: React.ReactNode; detail?: React.ReactNode; sub?: React.ReactNode };

export function Timeline({ items, strong }: { items: TimelineEntry[]; strong?: boolean }) {
  return (
    <ol className="m-0 flex list-none flex-col p-0">
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <li key={item.key} className="tl">
            <span className="dw">
              <TimelineMark icon={item.icon} />
              {!last && <i />}
            </span>
            <span className={cn("flex min-w-0 flex-col", strong ? "gap-0.5" : "")} style={{ padding: last ? "4px 0 0" : strong ? "4px 0 18px" : "4px 0 16px" }}>
              <span style={strong ? { fontWeight: 500 } : undefined}>{item.title}</span>
              {item.detail}
              {item.sub && <span style={{ fontSize: 12.5, color: "var(--faint)" }}>{item.sub}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The side cards on the product and resource pages ("On dashboards", "Activity"). */
export function SideCard({ title, children, gap = 14, id }: { title: string; children: React.ReactNode; gap?: number; id?: string }) {
  return (
    <section className="card flex flex-col" style={{ padding: 20, gap }} aria-labelledby={id}>
      <h2 id={id} className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>
        {title}
      </h2>
      {children}
    </section>
  );
}
