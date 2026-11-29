import { isMediaPath } from "@command/core/media-path";
import { cn } from "@/lib/utils";

const PALETTE = ["#C2410C", "#0F766E", "#4338CA", "#B45309", "#7C3AED", "#047857", "#0E7490", "#BE185D", "#1D4ED8"];

/** A stable color for a name, so an organization's monogram looks the same everywhere. */
export function monogramColor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

export function monogram(name: string) {
  const words = name.trim().split(/\s+/);
  return (words.length > 1 ? words.map((w) => w[0]).join("") : name.slice(0, 1)).slice(0, 2).toUpperCase();
}

/**
 * An organization's or product's logo, or its monogram when there is none.
 * Only our own /api/media paths are rendered as images.
 */
export function EntityLogo({
  name,
  logo,
  size = 32,
  shape = "circle",
  className,
}: {
  name: string;
  logo?: string | null;
  size?: number;
  shape?: "circle" | "rounded";
  className?: string;
}) {
  const radius = shape === "circle" ? "rounded-full" : "rounded-[28%]";
  if (isMediaPath(logo)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logo} alt="" width={size} height={size} className={cn("shrink-0 object-contain", radius, className)} style={{ width: size, height: size, background: "var(--card2)" }} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 place-items-center font-semibold text-white", radius, className)}
      style={{ width: size, height: size, background: monogramColor(name), fontSize: Math.max(9, Math.round(size * 0.4)) }}
    >
      {monogram(name)}
    </span>
  );
}
