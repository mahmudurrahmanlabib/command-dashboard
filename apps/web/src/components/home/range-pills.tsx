import Link from "next/link";
import { cn } from "@/lib/utils";

export const RANGES = [7, 30, 90] as const;
export type RangeDays = (typeof RANGES)[number];

/** `?range=7|30|90` → days, defaulting to 30. */
export function parseRange(value: string | string[] | undefined, fallback: RangeDays = 30): RangeDays {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return (RANGES as readonly number[]).includes(n) ? (n as RangeDays) : fallback;
}

/** The 7 / 30 / 90 days pills. They are links, so the range lives in the URL and survives reloads. */
export function RangePills({ days, path = "/", className, params }: { days: number; path?: string; className?: string; params?: Record<string, string | undefined> }) {
  // A path may carry its own query (e.g. ?product=); keep it alongside the range.
  const [pathname, pathQuery = ""] = path.split("?");
  const href = (r: number) =>
    `${pathname}?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(pathQuery)), ...Object.fromEntries(Object.entries(params ?? {}).filter((e): e is [string, string] => !!e[1])), range: String(r) })}`;
  return (
    <nav aria-label="Time range" className={cn("flex flex-wrap gap-2", className)}>
      {RANGES.map((r) => (
        <Link
          key={r}
          href={href(r)}
          scroll={false}
          replace
          className={cn("pill no-drag", r === days && "solid")}
          aria-current={r === days ? "true" : undefined}
        >
          {r} days
        </Link>
      ))}
    </nav>
  );
}
