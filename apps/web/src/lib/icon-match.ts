/**
 * Match products and resources to dashboard-icons logos by what they are:
 * their name, the name without a "(note)", the first part of their address
 * ("vaultwarden.example.com" → vaultwarden), their first word, a server's
 * operating system, and a repository's host (GitHub, GitLab). Only exact
 * catalog names or aliases count. Logos are stored through core's setLogo,
 * so the usual permission checks apply and nothing depends on the CDN later.
 */
import "server-only";
import { listProducts, searchResources, setLogo, type AuthContext } from "@command/core";
import type { Database } from "@command/db";
import { ICON_SOURCES, downloadIcon, findExactIcon, iconSearchEnabled, type IconSource } from "./icon-search";

/** Words that say what kind of thing it is, not which product: never matched on their own. */
const GENERIC = new Set(["app", "apps", "api", "www", "web", "ui", "admin", "my", "the", "server", "dashboard", "portal", "console", "panel", "local", "crm", "erp", "cms", "mail", "email", "chat", "docs", "doc", "wiki", "blog", "shop", "store", "status", "monitor", "monitoring", "proxy", "gate", "gateway", "ops", "dev", "staging", "prod", "test", "demo", "cloud", "data", "files", "video", "studio", "home", "lab", "vps", "core", "backup", "auth", "login", "support", "help", "git"]);

type Candidate = { text: string; aliases: boolean };

/**
 * What to look up, most specific first. The full name may match an icon's
 * alias; a single word taken from the name or the address must be an icon's
 * exact name, and generic words ("crm", "video") never count on their own.
 */
export function iconCandidates(input: { name: string; url?: string | null; type?: string; os?: string | null; hostingProvider?: string | null }): Candidate[] {
  const out: Candidate[] = [];
  const add = (text: string, aliases: boolean) => {
    if (text && !out.some((c) => c.text.toLowerCase() === text.toLowerCase())) out.push({ text, aliases });
  };
  const name = input.name.trim();
  const bare = name.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (input.type === "server" && input.os) {
    const distro = input.os.split(/\s+/)[0] ?? "";
    add(input.os, true);
    add(distro, true);
    add(`${distro}-linux`, false);
  }
  add(name, true);
  add(bare, true);
  add(bare.replace(/\s+/g, "-"), true);
  let host = "";
  try {
    host = input.url ? new URL(input.url).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const label = host.split(".")[0] ?? "";
  if (label && !GENERIC.has(label) && !/^\d+$/.test(label)) add(label, false);
  // "Twenty CRM", "Grafana server": the first word, when the rest only says what kind of thing it is.
  const [first, ...rest] = bare.split(/\s+/);
  if (first && first.length >= 3 && !GENERIC.has(first.toLowerCase()) && rest.length && rest.every((w) => GENERIC.has(w.toLowerCase()))) add(first, false);
  // A server with no recognisable OS shows where it runs (DigitalOcean, Hetzner).
  if (input.type === "server" && input.hostingProvider) {
    add(input.hostingProvider, true);
    add(input.hostingProvider.replace(/\s+/g, "-"), true);
  }
  if (input.type === "repository") {
    if (host === "github.com" || host.endsWith(".github.com")) add("github", false);
    if (host === "gitlab.com" || host.endsWith(".gitlab.com")) add("gitlab", false);
  }
  return out;
}

/** The icon ref ("selfhst:twenty-crm") that names this exactly, trying the sources in order. */
export async function iconFor(input: Parameters<typeof iconCandidates>[0], sources: readonly IconSource[] = ICON_SOURCES): Promise<string | null> {
  if (!iconSearchEnabled()) return null;
  try {
    return await findExactIcon(iconCandidates(input), sources);
  } catch {
    return null;
  }
}

export type IconMatchResult = { matched: { kind: "product" | "resource"; name: string; icon: string }[]; unmatched: string[] };

/**
 * Give every product and resource without a logo one from dashboard-icons, in
 * the organizations this person can organize (or just one). Never replaces a
 * logo someone already set.
 */
export async function matchMissingIcons(db: Database, ctx: AuthContext, opts: { organizationId?: string; sources?: readonly IconSource[] } = {}): Promise<IconMatchResult> {
  const result: IconMatchResult = { matched: [], unmatched: [] };
  if (!iconSearchEnabled()) return result;
  const { organizationId } = opts;
  const sources = opts.sources?.length ? opts.sources : ICON_SOURCES;
  const orgIds = organizationId ? [organizationId] : ctx.orgIdsWith("resource:organize");
  const cache = new Map<string, Buffer>();
  const apply = async (kind: "product" | "resource", id: string, name: string, icon: string | null) => {
    if (!icon) return void result.unmatched.push(name);
    try {
      const bytes = cache.get(icon) ?? (await downloadIcon(icon));
      cache.set(icon, bytes);
      await setLogo(db, ctx, { kind, id }, { bytes, source: icon });
      result.matched.push({ kind, name, icon });
    } catch {
      result.unmatched.push(name);
    }
  };
  for (const orgId of orgIds) {
    if (!ctx.can("resource:organize", orgId)) continue;
    for (const p of await listProducts(db, ctx, orgId)) {
      if (p.logo) continue;
      await apply("product", p.id, p.name, await iconFor({ name: p.name }, sources));
    }
    const { items } = await searchResources(db, ctx, { organizationId: orgId, limit: 200 });
    for (const r of items) {
      if (r.icon) continue;
      const os = (r.metadata as { manual?: { os?: string } } | null)?.manual?.os ?? null;
      await apply("resource", r.id, r.displayName, await iconFor({ name: r.displayName, url: r.url, type: r.type, os, hostingProvider: r.hostingProvider }, sources));
    }
  }
  return result;
}
