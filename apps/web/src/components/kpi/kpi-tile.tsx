/**
 * One metric as a tile: the number in its unit, its change against the
 * previous window (green when it moves the good way), a sparkline, and where
 * it came from. With no source it says "Not connected"; when the viewer may
 * not see financial numbers, "Restricted". Never a made-up zero.
 */
import Link from "next/link";
import { LockIcon, PlugIcon } from "lucide-react";
import type { Kpi } from "@command/core";
import { Chip, type Tone } from "@/components/cmd/primitives";
import { Sparkline } from "@/components/charts/charts";
import { formatDelta, formatMetric } from "@/lib/format";
import { cn } from "@/lib/utils";

export function deltaTone(kpi: Pick<Kpi, "deltaPct" | "higherIsBetter">): Tone {
  if (kpi.deltaPct === null || Math.abs(kpi.deltaPct) < 0.05) return "default";
  return kpi.deltaPct > 0 === kpi.higherIsBetter ? "ok" : "bad";
}

function sourceLine(kpi: Kpi) {
  if (kpi.derived) return kpi.derived;
  const names = [...new Set(kpi.sources.map((s) => s.name))];
  const asOf = kpi.asOf ? new Date(`${kpi.asOf}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null;
  return [names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : ""), asOf && `as of ${asOf}`].filter(Boolean).join(" · ");
}

export function KpiTile({
  label,
  kpi,
  reason = "not_connected",
  connectHref = "/connections",
  icon,
  className,
  tall,
}: {
  label: string;
  kpi: Kpi | null | undefined;
  reason?: "not_connected" | "restricted" | null;
  connectHref?: string;
  icon?: React.ReactNode;
  className?: string;
  tall?: boolean;
}) {
  if (!kpi) {
    return (
      <div className={cn("mini justify-between", className)} style={{ minHeight: tall ? 150 : 128 }}>
        <span className="flex items-center gap-2 text-[13px]" style={{ color: "var(--muted)" }}>
          {icon}
          {label}
        </span>
        {reason === "restricted" ? (
          <span className="flex items-center gap-2 text-[13px]" style={{ color: "var(--faint)" }}>
            <LockIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" /> Restricted to owners, admins and editors
          </span>
        ) : (
          <Link href={connectHref} className="flex items-center gap-2 text-[13px] hover:underline" style={{ color: "var(--faint)" }}>
            <PlugIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" /> Not connected
          </Link>
        )}
      </div>
    );
  }
  const delta = formatDelta(kpi.deltaPct);
  return (
    <div className={cn("mini", className)} style={{ minHeight: tall ? 150 : 128 }}>
      <span className="flex items-center gap-2 text-[13px]" style={{ color: "var(--muted)" }}>
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {delta && (
          <Chip tone={deltaTone(kpi)} size="xs" title="Change against the previous period">
            {delta}
          </Chip>
        )}
      </span>
      <span className="n tabular-nums truncate" title={formatMetric(kpi.value, kpi.unit, kpi.currency)}>
        {formatMetric(kpi.value, kpi.unit, kpi.currency, { compact: true })}
      </span>
      {kpi.series.length > 1 && <Sparkline values={kpi.series.map((p) => p.value)} color={deltaTone(kpi) === "bad" ? "var(--red)" : "var(--orange)"} height={28} />}
      <span className="s" title={kpi.otherCurrencies?.length ? `Also ${kpi.otherCurrencies.map((o) => formatMetric(o.value, kpi.unit, o.currency)).join(", ")}, not added in` : undefined}>
        {sourceLine(kpi)}
        {kpi.otherCurrencies?.length ? ` · +${kpi.otherCurrencies.length} other currenc${kpi.otherCurrencies.length === 1 ? "y" : "ies"}` : ""}
      </span>
    </div>
  );
}
