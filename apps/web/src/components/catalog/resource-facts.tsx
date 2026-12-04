/**
 * Reading resources for display: type plurals and order, Running / Active /
 * Missing, the mono sub-line, rule facts and conditions. Provider metadata is
 * read as plain strings and rendered as text, never interpreted.
 */
import { FilterIcon } from "lucide-react";
import type { ResourceDetails } from "@command/core";
import { providerIconSrc } from "@/components/cmd/provider-logo";
import { TYPE_LABEL, hostOf } from "@/components/resource-bits";
import { cn } from "@/lib/utils";

/** Group headings and filter pills: "Containers", "Domains". */
export const TYPE_PLURAL: Record<string, string> = {
  application: "Applications",
  website: "Websites",
  domain: "Domains",
  server: "Servers",
  container: "Containers",
  repository: "Repositories",
  monitor: "Monitors",
  url: "Links",
  service: "Services",
  custom: "Other",
  agent: "Agents",
  account: "Cloud accounts",
};

/** The order types are listed in: what people open first, infrastructure after. */
export const TYPE_ORDER = ["application", "website", "url", "service", "agent", "domain", "account", "container", "server", "repository", "monitor", "custom"];

type FactSource = { type: string; url?: string | null; metadata?: Record<string, unknown> | null; status?: string; hostingProvider?: string | null; hostingRegion?: string | null };

/** What a person wrote about a resource (address, sign-in, cost, tags). Core validated it when it was saved. */
export function detailsOf(metadata: Record<string, unknown> | null | undefined): ResourceDetails {
  const manual = metadata?.manual;
  return manual && typeof manual === "object" ? (manual as ResourceDetails) : {};
}

/** "ssh, labib, Azure, israelcentral, chatwoot": how a host is reached, where it runs, and its tags. */
export function hostSubline(r: Pick<FactSource, "metadata" | "hostingProvider" | "hostingRegion">): string {
  const d = detailsOf(r.metadata);
  return [d.sshUser || d.address ? "ssh" : null, d.sshUser, r.hostingProvider, r.hostingRegion, ...(d.tags ?? [])].filter(Boolean).join(", ");
}

/** "$42.50" for an amount and a three-letter currency; plain text if the currency is unknown. */
export function money(amount: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

function fact(metadata: Record<string, unknown> | null | undefined, provider: string, key: string): string | undefined {
  const p = metadata?.[provider];
  if (!p || typeof p !== "object") return undefined;
  const v = (p as Record<string, unknown>)[key];
  return typeof v === "string" ? v : undefined;
}

/** "Docker", "Cloudflare". */
export function providerName(provider: string | null | undefined) {
  if (!provider) return "";
  const known: Record<string, string> = { docker: "Docker", cloudflare: "Cloudflare", "uptime-kuma": "Uptime Kuma", digitalocean: "DigitalOcean", aws: "AWS", n8n: "n8n" };
  return known[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);
}

/** Running / Active / Missing, and the dot tone that goes with it. */
export function statusOf(r: FactSource): { label: string; tone: "ok" | "bad" | "warn" } {
  if (r.status === "missing") return { label: "Missing", tone: "bad" };
  if (r.type === "container") {
    const state = fact(r.metadata, "docker", "state");
    if (state === "running" || !state) return { label: "Running", tone: "ok" };
    return { label: state.charAt(0).toUpperCase() + state.slice(1), tone: "warn" };
  }
  return { label: "Active", tone: "ok" };
}

export function StatusText({ resource }: { resource: FactSource }) {
  const s = statusOf(resource);
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className={cn("dot", s.tone)} aria-hidden="true" />
      {s.label}
    </span>
  );
}

/** The mono line under a resource's name: "atlasagents-api:1.4 · demo-host-1", "account Sovereign", or its host. */
export function resourceSubline(r: FactSource): string {
  // Servers, and anything someone wrote reach details or tags for, read like a host card.
  const d = detailsOf(r.metadata);
  if (r.type === "server" || d.address || d.sshUser || d.tags?.length) {
    const mine = hostSubline(r);
    if (mine) return mine;
  }
  const image = fact(r.metadata, "docker", "image");
  const host = fact(r.metadata, "docker", "host");
  if (image || host) return [image?.split("/").pop(), host].filter(Boolean).join(" · ");
  const account = fact(r.metadata, "cloudflare", "accountName");
  if (account) return r.url && r.type !== "domain" ? hostOf(r.url) : `account ${account}`;
  return hostOf(r.url) || TYPE_LABEL[r.type] || r.type;
}

/** A short name for a rule fact: "compose", "host", "label com.command.product". */
export function factLabel(key: string, opts: { full?: boolean } = {}) {
  const short: Record<string, string> = {
    "docker.composeProject": "compose",
    "docker.host": "host",
    "docker.image": "image",
    "cloudflare.accountId": "account id",
    "cloudflare.accountName": "account",
  };
  if (short[key]) return short[key];
  // Labels are long ("com.docker.compose.project"): the chip shows the last part, the title the rest.
  if (key.startsWith("docker.labels.")) return `label ${opts.full ? key.slice("docker.labels.".length) : key.split(".").pop()}`;
  return key;
}

/** A dotted key or image name that may wrap after its dots and slashes instead of mid-word. Plain text. */
export function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?<=[./:])/);
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          {i < parts.length - 1 && <wbr />}
        </span>
      ))}
    </>
  );
}

export type ConditionLike = { fact: string; op: "equals" | "in"; value: string | string[] };

/** "docker.composeProject is atlasagents", as on the rule card. */
export function conditionText(c: ConditionLike | null | undefined) {
  if (!c) return "";
  return Array.isArray(c.value) ? `${c.fact} is one of ${c.value.join(", ")}` : `${c.fact} is ${c.value}`;
}

/** "compose = atlasagents", for the compact rule chip. */
export function conditionShort(c: ConditionLike | null | undefined) {
  if (!c) return "";
  return `${factLabel(c.fact)} = ${Array.isArray(c.value) ? c.value.join(", ") : c.value}`;
}

/** A provider's logo as a bare image (for chips). Decorative: the chip's text names it. */
export function ProviderMark({ provider, size = 14 }: { provider: string | null | undefined; size?: number }) {
  const src = providerIconSrc(provider);
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="logo" src={src} alt="" style={{ width: size, height: size }} />;
}

/** "Rule" chip with its funnel icon. */
export function RuleIcon(props: { className?: string; style?: React.CSSProperties }) {
  return <FilterIcon aria-hidden="true" {...props} />;
}
