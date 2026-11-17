/**
 * Small pieces shared by the Organize screens (Unassigned, Review): resource
 * icons, provider facts, "Org › Product" targets and time labels. Everything
 * that comes from a provider or an AI is rendered as text.
 */
import {
  ActivityIcon,
  AppWindowIcon,
  BoxIcon,
  CogIcon,
  GitBranchIcon,
  GlobeIcon,
  HardDriveIcon,
  LinkIcon,
  ServerIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { hhmm } from "@/components/cmd/primitives";
import { providerIconSrc } from "@/components/cmd/provider-logo";

const TYPE_ICONS: Record<string, typeof GlobeIcon> = {
  domain: GlobeIcon,
  container: ServerIcon,
  application: AppWindowIcon,
  server: HardDriveIcon,
  repository: GitBranchIcon,
  monitor: ActivityIcon,
  url: LinkIcon,
  service: CogIcon,
  custom: BoxIcon,
};

export const TYPE_PLURAL: Record<string, string> = {
  domain: "domains",
  container: "containers",
  application: "applications",
  server: "servers",
  repository: "repositories",
  monitor: "monitors",
  url: "links",
  service: "services",
  custom: "resources",
};

export const plural = (n: number, word: string, many?: string) => `${n} ${n === 1 ? word : (many ?? `${word}s`)}`;

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const numberWord = (n: number) => WORDS[n] ?? String(n);

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function providerData(metadata: Record<string, unknown> | null | undefined, provider: string): Record<string, unknown> {
  const d = metadata?.[provider];
  return d && typeof d === "object" ? (d as Record<string, unknown>) : {};
}

/** "ghcr.test/hackershostel/agentwebui:2.0" → "agentwebui:2.0"; "n8nio/n8n:1.80" stays. */
export function shortImage(image: string | null): string | null {
  if (!image) return null;
  const parts = image.split("/");
  const first = parts[0] ?? "";
  if (parts.length > 1 && (first.includes(".") || first.includes(":") || first === "localhost")) return parts[parts.length - 1] ?? image;
  return image;
}

/** A known app's logo for a container (n8n, uptime-kuma, …), from its name or image. Domains never get one. */
export function appIconFor(r: { type: string; displayName: string; metadata?: Record<string, unknown> | null }): string | null {
  if (!["container", "application", "service"].includes(r.type)) return null;
  const image = str(providerData(r.metadata, "docker").image);
  const repo = image ? (image.split("/").pop() ?? "").split(":")[0] : null;
  for (const name of [r.displayName, repo]) {
    const src = name ? providerIconSrc(name) : null;
    // Don't badge a container with the platform it runs on.
    if (src && !src.endsWith("/docker.svg")) return src;
  }
  return null;
}

/** The stable provider facts the design shows next to a resource: "Sovereign · cf-acct-sovereign", "atlasagents · atlasagents-api:1.4". */
export function factsOf(provider: string | null, metadata: Record<string, unknown> | null | undefined): { primary: string | null; secondary: string | null } {
  if (provider === "cloudflare") {
    const cf = providerData(metadata, "cloudflare");
    const name = str(cf.accountName);
    const id = str(cf.accountId);
    return { primary: name ?? id, secondary: name ? id : null };
  }
  if (provider === "docker") {
    const d = providerData(metadata, "docker");
    const labels = (d.labels && typeof d.labels === "object" ? d.labels : {}) as Record<string, unknown>;
    return { primary: str(d.composeProject) ?? str(labels["com.docker.compose.project"]) ?? str(d.host), secondary: shortImage(str(d.image)) };
  }
  const d = provider ? providerData(metadata, provider) : {};
  return { primary: str(d.host) ?? str(d.accountName) ?? str(d.accountId), secondary: null };
}

export function factsHeader(provider: string | null) {
  if (provider === "cloudflare") return "Account (fact)";
  if (provider === "docker") return "Compose project · image (facts)";
  return "Facts";
}

export function nameHeader(provider: string | null) {
  if (provider === "cloudflare") return "Domain";
  if (provider === "docker") return "Container";
  return "Resource";
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** "10:31" today, "5 Nov, 13:20" otherwise. Computed on the server so it matches what was rendered. */
export function whenLabel(date: Date | null | undefined, now = new Date()): string | null {
  if (!date) return null;
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay ? hhmm(date) : `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${hhmm(date)}`;
}

/** The square icon holder in tables (`.ri`), or a known app's logo, or the red shield for flagged provider text. */
export function ResourceIcon({ type, appIcon, flagged, size = 32 }: { type: string | null; appIcon?: string | null; flagged?: boolean; size?: number }) {
  if (flagged) {
    return (
      <span className="ri" style={{ width: size, height: size, background: "var(--red-soft)", color: "var(--red-tx)" }} aria-hidden="true">
        <ShieldAlertIcon className="i" />
      </span>
    );
  }
  if (appIcon) {
    return (
      <span className="lg" style={{ width: size, height: size, borderRadius: 10 }} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src={appIcon} alt="" style={{ width: Math.round(size * 0.62), height: Math.round(size * 0.62) }} />
      </span>
    );
  }
  const Icon = (type && TYPE_ICONS[type]) || BoxIcon;
  return (
    <span className="ri" style={{ width: size, height: size }} aria-hidden="true">
      <Icon className="i" />
    </span>
  );
}

/** "SovereignML › AtlasAgents" in the design's `.to` style. */
export function To({ org, product, className, style, wrap }: { org: string; product?: string | null; className?: string; style?: React.CSSProperties; wrap?: boolean }) {
  return (
    <span className={className ? `to ${className}` : "to"} style={wrap ? { flexWrap: "wrap", whiteSpace: "normal", rowGap: 0, ...style } : style}>
      {org}
      {product && (
        <>
          <span className="sep" aria-hidden="true">›</span>
          <span className="sr-only"> / </span>
          {product}
        </>
      )}
    </span>
  );
}

/** Facts cell: the first fact in the text color, the second muted. */
export function Facts({ primary, secondary }: { primary: string | null; secondary: string | null }) {
  if (!primary && !secondary) return <span style={{ color: "var(--faint)" }}>—</span>;
  // Each fact stays on one line; the pair may break between them.
  return (
    <>
      {primary && <span style={{ color: "var(--text)", whiteSpace: "nowrap" }}>{primary}</span>}
      {primary && secondary && " · "}
      {secondary && <span style={{ whiteSpace: "nowrap" }}>{secondary}</span>}
    </>
  );
}
