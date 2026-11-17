/**
 * Small building blocks from the design canvas. They are thin wrappers over
 * the classes in globals.css (.chip, .shead, .stat, .nc, …), so pages can also
 * use the classes directly when that reads better.
 */
import Link from "next/link";
import { ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type Tone = "default" | "hot" | "ok" | "bad" | "warn" | "rule" | "conn";

export function Chip({
  tone = "default",
  size,
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone; size?: "xs" | "lg" }) {
  return (
    <span className={cn("chip", tone !== "default" && tone, size, className)} {...rest}>
      {children}
    </span>
  );
}

/** Outlined section title with an optional orange count: "Products 2". */
export function SectionHead({
  id,
  count,
  as: Tag = "h2",
  className,
  children,
}: {
  id?: string;
  count?: number | string;
  as?: "h2" | "h3";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tag id={id} className={cn("shead", className)}>
      {children}
      {count !== undefined && <b>{count}</b>}
    </Tag>
  );
}

/** Header stat: a big number, a small badge above the label. */
export function Stat({ value, badge, tone = "default", label }: { value: React.ReactNode; badge?: React.ReactNode; tone?: Tone; label: string }) {
  return (
    <div className="stat">
      <span className="n">{value}</span>
      <span className="t">
        {badge !== undefined && badge !== null && (
          <Chip tone={tone} size="xs">
            {badge}
          </Chip>
        )}
        <span>{label}</span>
      </span>
    </div>
  );
}

/** The round ↗ button that sits in a notched card's cut-out corner. */
export function NotchArrow({ href, label, external }: { href?: string; label?: string; external?: boolean }) {
  const icon = <ArrowUpRightIcon className="i" aria-hidden="true" />;
  if (!href) {
    return (
      <span className="notch">
        <span className="cbtn" aria-hidden="true">{icon}</span>
      </span>
    );
  }
  return (
    <span className="notch">
      {external ? (
        <a className="cbtn" href={href} target="_blank" rel="noreferrer noopener" aria-label={label}>{icon}</a>
      ) : (
        <Link className="cbtn" href={href} aria-label={label}>{icon}</Link>
      )}
    </span>
  );
}

/** A soft-colored square icon holder (health cards, mini cards). */
export function Tile({ tone, size = 42, children }: { tone: "green" | "orange" | "red" | "amber" | "violet" | "blue" | "teal"; size?: number; children: React.ReactNode }) {
  return (
    <span className="tile" style={{ width: size, height: size, background: `var(--${tone}-soft)`, color: `var(--${tone}-tx, var(--${tone}))` }} aria-hidden="true">
      {children}
    </span>
  );
}

/** Half-circle gauge: "8 / 24 resources organized". */
export function Gauge({ value, total, label, width = 168 }: { value: number; total: number; label: string; width?: number }) {
  const arc = Math.PI * 86; // half circumference for r=86
  const pct = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <div className="flex flex-col items-center gap-0.5">
      <svg width={width} height={Math.round(width * 0.524)} viewBox="0 0 200 104" role="img" aria-label={`${value} of ${total} ${label}`}>
        <path d="M14 96 A86 86 0 0 1 186 96" style={{ fill: "none", stroke: "var(--card2)", strokeWidth: 12, strokeLinecap: "round" }} />
        {pct > 0 && (
          <path
            d="M14 96 A86 86 0 0 1 186 96"
            style={{
              fill: "none",
              stroke: "var(--green)",
              strokeWidth: 12,
              strokeLinecap: "round",
              strokeDasharray: `${(arc * pct).toFixed(1)} ${(arc * 2).toFixed(1)}`,
              filter: "drop-shadow(0 0 6px var(--green-glow))",
            }}
          />
        )}
      </svg>
      <span className="disp" style={{ fontSize: 22, fontWeight: 600, marginTop: -34 }}>
        {value} <span style={{ color: "var(--faint)", fontWeight: 400 }}>/ {total}</span>
      </span>
      <span style={{ fontSize: 12, color: "var(--muted)" }}>{label}</span>
    </div>
  );
}

/** Breadcrumb trail for the top bar: "SovereignML › Products › AtlasAgents". */
export function Crumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-2" style={{ color: "var(--muted)" }}>
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <span key={`${item.label}-${i}`} className="inline-flex min-w-0 items-center gap-2">
            {item.href && !last ? (
              <Link href={item.href} className="truncate hover:text-[var(--text)]">{item.label}</Link>
            ) : (
              <span className="truncate" style={last ? { color: "var(--text)" } : undefined} aria-current={last ? "page" : undefined}>
                {item.label}
              </span>
            )}
            {!last && <ChevronRightIcon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />}
          </span>
        );
      })}
    </nav>
  );
}

/** Big uppercase page title, as on Home and the product page. */
export function PageTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <h1 className={cn("disp m-0 uppercase", className)} style={{ fontSize: "clamp(32px, 4vw, 46px)", fontWeight: 700, lineHeight: 1 }}>
      {children}
    </h1>
  );
}

/** The header row under the top bar: title block on the left, stats on the right. */
export function PageHeader({ children, stats }: { children: React.ReactNode; stats?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-[22px] gap-y-4 px-[14px] pb-[10px] pt-[26px]">
      {children}
      {stats && <div className="ml-auto flex flex-wrap gap-[30px]">{stats}</div>}
    </div>
  );
}

/** The column under the header that holds a page's sections. */
export function PageBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-[30px] px-[14px] pt-[18px]", className)}>{children}</div>;
}

/** Relative time like "3 min ago", "5 h ago", "Nov 5". */
export function ago(date: Date | string | null | undefined, now = Date.now()): string {
  if (!date) return "never";
  const d = typeof date === "string" ? new Date(date) : date;
  const s = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Clock time "10:42". */
export function hhmm(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
