/**
 * Number formatting for metrics: money in its own currency (never converted),
 * compact counts, percentages, tokens and durations. One place, so a number
 * reads the same on every page.
 */

export function formatMoney(value: number, currency: string | null | undefined, opts: { compact?: boolean } = {}): string {
  const cur = currency || "USD";
  const abs = Math.abs(value);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: cur,
      notation: opts.compact && abs >= 10_000 ? "compact" : "standard",
      maximumFractionDigits: abs >= 1000 || opts.compact ? 0 : 2,
      minimumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${formatNumber(value)} ${cur}`;
  }
}

export function formatNumber(value: number, opts: { compact?: boolean; digits?: number } = {}): string {
  const abs = Math.abs(value);
  return new Intl.NumberFormat("en-US", {
    notation: opts.compact !== false && abs >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: opts.digits ?? (abs < 10 && !Number.isInteger(value) ? 1 : 0),
  }).format(value);
}

export function formatPct(value: number, digits = 1): string {
  return `${value.toFixed(Math.abs(value) >= 100 ? 0 : digits)}%`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  return `${Math.round(s / 60)} min`;
}

export function formatHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

/** A metric value in its unit. */
export function formatMetric(value: number, unit: string, currency?: string | null, opts: { compact?: boolean } = {}): string {
  switch (unit) {
    case "currency":
      return formatMoney(value, currency, opts);
    case "percent":
      return formatPct(value);
    case "duration_ms":
      return formatDuration(value);
    case "bytes":
      return value >= 1e9 ? `${(value / 1e9).toFixed(1)} GB` : value >= 1e6 ? `${(value / 1e6).toFixed(1)} MB` : `${Math.round(value / 1e3)} KB`;
    default:
      return formatNumber(value, opts);
  }
}

/** "+12.4%" / "−3.0%", or null. */
export function formatDelta(pct: number | null | undefined): string | null {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  const sign = pct > 0 ? "+" : pct < 0 ? "−" : "±";
  return `${sign}${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`;
}

/** "14:30" in a time zone. */
export function timeIn(iso: string | Date, timeZone: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
}

/** "Mon 30 Nov" in a time zone. */
export function dayIn(iso: string | Date, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone });
}

/** "YYYY-MM-DD" of an instant in a time zone. */
export function isoDayIn(iso: string | Date, timeZone: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return p;
}
