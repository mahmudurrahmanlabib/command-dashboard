"use client";
/**
 * Small charts drawn as plain SVG in the design's tokens, like the health
 * cards: a sparkline, multi-series lines, vertical bars, horizontal bars and a
 * 100% split bar. Every chart has a text alternative.
 */
import { useId, useState } from "react";

export const SERIES_COLORS = ["var(--orange)", "var(--blue)", "var(--green)", "var(--violet)", "var(--teal)", "var(--amber)", "var(--red)"];

const W = 480;

export function Sparkline({ values, color = "var(--orange)", height = 34, label }: { values: (number | null)[]; color?: string; height?: number; label?: string }) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return <div style={{ height }} aria-hidden="true" />;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const span = max - min || 1;
  const x = (i: number) => (values.length <= 1 ? W : (i / (values.length - 1)) * W);
  const y = (v: number) => 4 + (1 - (v - min) / span) * (height - 8);
  const line = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts[pts.length - 1]!.i).toFixed(1)},${height} L${x(pts[0]!.i).toFixed(1)},${height} Z`;
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={`sp-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: color, stopOpacity: 0.28 }} />
          <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#sp-${gid})`} />
      <path d={line} fill="none" style={{ stroke: color }} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export type LineSeries = { label: string; color?: string; values: (number | null)[] };

/** Lines over a shared x axis (days), with a hover tooltip. */
export function LineChart({ series, labels, format, height = 170, empty = "No data in this range" }: { series: LineSeries[]; labels: string[]; format: (v: number) => string; height?: number; empty?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (!all.length) {
    return (
      <div className="grid place-items-center text-[13px]" style={{ height, borderRadius: 16, border: "1px dashed var(--line2)", color: "var(--muted)" }}>
        {empty}
      </div>
    );
  }
  const max = Math.max(...all, 0);
  const min = Math.min(...all, 0);
  const span = max - min || 1;
  const n = labels.length;
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => 8 + (1 - (v - min) / span) * (height - 16);
  const ticks = [max, min + span / 2, min];
  const xl = n ? [0, Math.floor((n - 1) / 2), n - 1] : [];
  const summary = series.map((s) => `${s.label}: latest ${format(s.values.filter((v): v is number => v !== null).at(-1) ?? 0)}`).join("; ");
  return (
    <div className="flex flex-col gap-2">
      <div className="grid" style={{ gridTemplateColumns: "56px minmax(0,1fr)", columnGap: 10 }}>
        <div className="yax" style={{ height }} aria-hidden="true">
          {ticks.map((t, i) => (
            <span key={i}>{format(t)}</span>
          ))}
        </div>
        <div
          className="no-drag relative"
          style={{ height, touchAction: "pan-y" }}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setHover(Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (n - 1)));
          }}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={summary}
        >
          <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {[0, 0.5, 1].map((f) => (
              <line key={f} x1={0} x2={W} y1={8 + f * (height - 16)} y2={8 + f * (height - 16)} style={{ stroke: "var(--line)" }} vectorEffect="non-scaling-stroke" />
            ))}
            {series.map((s, si) => {
              const pts = s.values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
              const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
              return <path key={s.label} d={d} fill="none" style={{ stroke: s.color ?? SERIES_COLORS[si % SERIES_COLORS.length] }} strokeWidth={2.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />;
            })}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} style={{ stroke: "var(--line2)" }} vectorEffect="non-scaling-stroke" />}
          </svg>
          {hover !== null && labels[hover] && (
            <div className="tip pointer-events-none absolute z-[1]" style={{ left: `${(x(hover) / W) * 100}%`, top: 0, transform: `translate(${hover > n / 2 ? "calc(-100% - 10px)" : "10px"}, 0)` }}>
              <span>{labels[hover]}</span>
              {series.map((s, si) => (
                <span key={s.label} className="flex items-center gap-1.5">
                  <i className="inline-block size-2 rounded-full" style={{ background: s.color ?? SERIES_COLORS[si % SERIES_COLORS.length] }} />
                  {s.label}: <b style={{ fontSize: 12.5 }}>{s.values[hover] === null || s.values[hover] === undefined ? "–" : format(s.values[hover]!)}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="xax" style={{ paddingLeft: 66 }} aria-hidden="true">
        {xl.map((i) => (
          <span key={i}>{labels[i]}</span>
        ))}
      </div>
      {series.length > 1 && (
        <div className="flex flex-wrap gap-3 text-[12px]" style={{ color: "var(--muted)" }}>
          {series.map((s, si) => (
            <span key={s.label} className="inline-flex items-center gap-1.5">
              <i className="inline-block size-2.5 rounded-full" style={{ background: s.color ?? SERIES_COLORS[si % SERIES_COLORS.length] }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Vertical bars with a label under each. */
export function Bars({ items, format, height = 140, color = "var(--orange)", highlight }: { items: { label: string; value: number; title?: string }[]; format: (v: number) => string; height?: number; color?: string; highlight?: number }) {
  const max = Math.max(...items.map((i) => i.value), 0) || 1;
  return (
    <div className="flex flex-col gap-2" role="img" aria-label={items.map((i) => `${i.title ?? i.label}: ${format(i.value)}`).join("; ")}>
      <div className="flex items-end gap-1.5" style={{ height }} aria-hidden="true">
        {items.map((it, idx) => (
          <div key={`${it.label}-${idx}`} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end">
            <div
              className="w-full rounded-t-[7px] rounded-b-[3px] transition-opacity group-hover:opacity-80"
              style={{ height: `${Math.max(it.value > 0 ? 3 : 0, (it.value / max) * 100)}%`, background: idx === highlight ? color : `color-mix(in srgb, ${color} 55%, transparent)` }}
              title={`${it.title ?? it.label}: ${format(it.value)}`}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 text-[11px]" style={{ color: "var(--faint)" }} aria-hidden="true">
        {items.map((it, idx) => (
          <span key={`${it.label}-${idx}`} className="min-w-0 flex-1 truncate text-center">
            {it.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Horizontal bars, one row per item, largest first as given. */
export function HBars({ items, format, color }: { items: { label: string; value: number; color?: string; sub?: string; logo?: React.ReactNode }[]; format: (v: number) => string; color?: string }) {
  const max = Math.max(...items.map((i) => i.value), 0) || 1;
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {items.map((it, idx) => (
        <li key={`${it.label}-${idx}`} className="flex flex-col gap-1.5">
          <span className="flex min-w-0 items-center gap-2 text-[13px]">
            {it.logo}
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            {it.sub && <span className="shrink-0" style={{ color: "var(--faint)", fontSize: 12 }}>{it.sub}</span>}
            <b className="shrink-0 tabular-nums" style={{ fontWeight: 600 }}>{format(it.value)}</b>
          </span>
          <span className="bar" aria-hidden="true">
            <i style={{ width: `${Math.max(2, (it.value / max) * 100)}%`, background: it.color ?? color ?? SERIES_COLORS[idx % SERIES_COLORS.length] }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One bar split into parts that add up to 100%, with a legend. */
export function SplitBar({ parts, format }: { parts: { label: string; value: number; color?: string }[]; format: (v: number) => string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  if (!total) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-3 overflow-hidden rounded-full" style={{ background: "var(--card2)" }} role="img" aria-label={parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}>
        {parts.map((p, i) => (
          <i key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color ?? SERIES_COLORS[i % SERIES_COLORS.length] }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px]" style={{ color: "var(--muted)" }}>
        {parts.map((p, i) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-full" style={{ background: p.color ?? SERIES_COLORS[i % SERIES_COLORS.length] }} />
            {p.label} <b style={{ color: "var(--text)", fontWeight: 600 }}>{Math.round((p.value / total) * 100)}%</b>
            <span style={{ color: "var(--faint)" }}>{format(p.value)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
