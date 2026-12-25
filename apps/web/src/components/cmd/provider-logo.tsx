/**
 * Logos for providers and AI assistants, bundled from the dashboard-icons
 * catalog (public/icons, see THIRD_PARTY_NOTICES.md). Shown on a white disc so
 * dark marks stay visible in dark mode, as in the design.
 */
import { cn } from "@/lib/utils";

const ICONS: Record<string, string> = {
  cloudflare: "cloudflare",
  docker: "docker",
  hetzner: "hetzner",
  digitalocean: "digital-ocean",
  "digital-ocean": "digital-ocean",
  aws: "aws",
  amazon: "aws",
  vercel: "vercel",
  claude: "claude",
  anthropic: "claude",
  chatgpt: "chatgpt",
  openai: "chatgpt",
  n8n: "n8n",
  "uptime-kuma": "uptime-kuma",
  uptimekuma: "uptime-kuma",
  github: "github",
  gcp: "google-cloud",
  "google-cloud": "google-cloud",
  google: "google-cloud",
  linode: "linode",
  akamai: "linode",
  ovh: "ovh",
  fly: "fly-io",
  "fly-io": "fly-io",
  netlify: "netlify",
  railway: "railway",
  stripe: "stripe",
  plausible: "plausible",
  "google-calendar": "google-calendar",
  outlook: "microsoft-outlook",
  "outlook-calendar": "microsoft-outlook",
  microsoft: "microsoft-outlook",
  calcom: "cal-com",
  "cal-com": "cal-com",
  ollama: "ollama",
  prometheus: "prometheus",
  grafana: "grafana",
  portainer: "portainer",
  proxmox: "proxmox",
  pihole: "pi-hole",
  "pi-hole": "pi-hole",
  gmail: "gmail",
  slack: "slack",
  "openai-compatible": "chatgpt",
  namecheap: "namecheap",
  godaddy: "godaddy",
  porkbun: "porkbun",
};

/** The bundled icon path for a provider or assistant name, or null when there's none. */
export function providerIconSrc(name: string | null | undefined): string | null {
  if (!name) return null;
  const key = name.trim().toLowerCase().replace(/\s+/g, "-").replace(/\.io$/, "");
  const slug = ICONS[key] ?? ICONS[key.replace(/-/g, "")] ?? ICONS[key.split("-")[0] ?? ""];
  return slug ? `/icons/${slug}.svg` : null;
}

/**
 * A provider's logo on a white disc (`.lg`). Falls back to a letter when the
 * catalog has no logo for it.
 */
export function ProviderLogo({
  name,
  size = 30,
  shape = "circle",
  className,
  label,
}: {
  name: string | null | undefined;
  size?: number;
  shape?: "circle" | "rounded";
  className?: string;
  /** Accessible name; omit when the logo sits next to visible text. */
  label?: string;
}) {
  const src = providerIconSrc(name);
  const radius = shape === "circle" ? "50%" : Math.round(size * 0.32);
  return (
    <span
      className={cn("lg", className)}
      style={{ width: size, height: size, borderRadius: radius }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="logo" src={src} alt="" style={{ width: Math.round(size * 0.6), height: Math.round(size * 0.6) }} />
      ) : (
        <span className="disp" style={{ color: "#111113", fontWeight: 600, fontSize: Math.round(size * 0.42) }}>
          {(name ?? "?").slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
