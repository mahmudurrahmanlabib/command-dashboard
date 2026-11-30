/**
 * Search icon catalogs for logos: dashboard-icons (homarr-labs, Apache-2.0),
 * selfh.st icons (CC BY 4.0), LobeHub's AI brand icons (MIT) and Simple Icons
 * (CC0). Each index and the chosen icon are fetched by the server from
 * jsDelivr (Simple Icons in brand colour from cdn.simpleicons.org); the icon is
 * then stored like an upload, so nothing depends on a CDN afterwards.
 * COMMAND_ICON_SEARCH=false turns all of it off (no outbound requests at all).
 *
 * An icon is referred to as "<source>:<name>", e.g. "selfhst:twenty-crm". A bare
 * name means dashboard-icons, as before sources existed.
 */
import "server-only";

export const ICON_SOURCES = ["dashboard-icons", "selfhst", "lobehub", "simpleicons"] as const;
export type IconSource = (typeof ICON_SOURCES)[number];
export const isIconSource = (s: unknown): s is IconSource => typeof s === "string" && (ICON_SOURCES as readonly string[]).includes(s);

const DAY = 86_400_000;
const NAME = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const DASHBOARD_ICONS = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons";
const SELFHST = "https://cdn.jsdelivr.net/gh/selfhst/icons";
const LOBEHUB = "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg";
const SIMPLE_ICONS_DATA = "https://cdn.jsdelivr.net/npm/simple-icons@15/data/simple-icons.json";

type Entry = { name: string; title: string; aliases: string[]; url: string };

export const iconSearchEnabled = () => process.env.COMMAND_ICON_SEARCH !== "false";

async function fetchWithLimit(url: string, maxBytes: number, timeoutMs = 20_000): Promise<Buffer> {
  // no-store: these are fetched once and cached here; Next's data cache would only add a copy.
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error", cache: "no-store" });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new Error("Too large");
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > maxBytes) throw new Error("Too large");
  return body;
}

const json = async <T,>(url: string, maxBytes = 20_000_000) => JSON.parse((await fetchWithLimit(url, maxBytes)).toString("utf8")) as T;
const lower = (xs: unknown[]) => xs.filter((a): a is string => typeof a === "string" && !!a.trim()).map((a) => a.trim().toLowerCase());

const loaders: Record<IconSource, () => Promise<Entry[]>> = {
  "dashboard-icons": async () => {
    const raw = await json<Record<string, { base?: string; aliases?: string[] }>>(`${DASHBOARD_ICONS}/metadata.json`);
    return Object.entries(raw).flatMap(([name, meta]) => {
      if (!NAME.test(name)) return [];
      const base = meta.base === "png" || meta.base === "webp" ? meta.base : "svg";
      return [{ name, title: name, aliases: lower(meta.aliases ?? []), url: `${DASHBOARD_ICONS}/${base}/${name}.${base}` }];
    });
  },
  selfhst: async () => {
    const raw = await json<{ Name?: string; Reference?: string; SVG?: string; PNG?: string; Tags?: string }[]>(`${SELFHST}/index.json`);
    return raw.flatMap((e) => {
      const name = e.Reference ?? "";
      if (!NAME.test(name) || (e.SVG !== "Yes" && e.PNG !== "Yes")) return [];
      const ext = e.SVG === "Yes" ? "svg" : "png";
      return [{ name, title: e.Name ?? name, aliases: lower([e.Name ?? "", ...(e.Tags ?? "").split(",")]), url: `${SELFHST}/${ext}/${name}.${ext}` }];
    });
  },
  lobehub: async () => {
    // jsDelivr lists files only for an exact version.
    const { version } = await json<{ version: string }>(`${LOBEHUB}@latest/package.json`, 100_000);
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Unexpected LobeHub version");
    const { files } = await json<{ files: { name: string }[] }>(`https://data.jsdelivr.com/v1/packages/npm/@lobehub/icons-static-svg@${version}?structure=flat`);
    const names = new Set(files.map((f) => f.name).filter((n) => n.startsWith("/icons/") && n.endsWith(".svg")).map((n) => n.slice(7, -4)));
    // One entry per brand, in colour where LobeHub has it (the plain ones draw in currentColor).
    return [...names].flatMap((n) => {
      if (n.endsWith("-color") || n.endsWith("-text") || !NAME.test(n)) return [];
      const file = names.has(`${n}-color`) ? `${n}-color` : n;
      return [{ name: n, title: n, aliases: [], url: `${LOBEHUB}@${version}/icons/${file}.svg` }];
    });
  },
  simpleicons: async () => {
    const raw = await json<{ title: string; slug: string; aliases?: { aka?: string[] } }[]>(SIMPLE_ICONS_DATA);
    return raw.flatMap((e) => (NAME.test(e.slug) ? [{ name: e.slug, title: e.title, aliases: lower([e.title, ...(e.aliases?.aka ?? [])]), url: `https://cdn.simpleicons.org/${e.slug}` }] : []));
  },
};

const indexes = new Map<IconSource, { at: number; entries: Entry[] }>();
const loading = new Map<IconSource, Promise<Entry[]>>();

async function loadIndex(source: IconSource): Promise<Entry[]> {
  const cached = indexes.get(source);
  if (cached && Date.now() - cached.at < DAY) return cached.entries;
  let p = loading.get(source);
  if (!p) {
    p = loaders[source]()
      .then((entries) => {
        indexes.set(source, { at: Date.now(), entries });
        return entries;
      })
      .finally(() => loading.delete(source));
    loading.set(source, p);
  }
  return p;
}

/** The chosen sources' indexes; a catalog that can't be reached is skipped, the others still answer. */
async function loadIndexes(sources: readonly IconSource[]): Promise<{ source: IconSource; entries: Entry[] }[]> {
  const results = await Promise.allSettled(sources.map(async (source) => ({ source, entries: await loadIndex(source) })));
  const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!ok.length && sources.length) throw new Error("No icon catalog could be reached");
  return ok;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function parseIconRef(ref: string): { source: IconSource; name: string } | null {
  const i = ref.indexOf(":");
  const [source, name] = i < 0 ? ["dashboard-icons", ref] : [ref.slice(0, i), ref.slice(i + 1)];
  return isIconSource(source) && NAME.test(name) ? { source, name } : null;
}

export type IconHit = { ref: string; source: IconSource; name: string; title: string; previewUrl: string };

/** Icons whose name, title or aliases match, best first, from the chosen sources (all by default). */
export async function searchIcons(query: string, opts: { sources?: readonly IconSource[]; limit?: number } = {}): Promise<IconHit[]> {
  const q = squash(query);
  if (!q) return [];
  const sources = opts.sources?.length ? opts.sources : ICON_SOURCES;
  const scored: { hit: IconHit; score: number }[] = [];
  for (const { source, entries } of await loadIndexes(sources)) {
    const rank = sources.indexOf(source);
    for (const e of entries) {
      const n = squash(e.name);
      const words = [e.title, ...e.aliases].map(squash);
      const score =
        n === q || words.includes(q) ? 0 : n.startsWith(q) ? 1 : words.some((a) => a.startsWith(q)) ? 2 : n.includes(q) ? 3 : words.some((a) => a.includes(q)) ? 4 : -1;
      if (score >= 0) scored.push({ hit: { ref: `${source}:${e.name}`, source, name: e.name, title: e.title, previewUrl: e.url }, score: score * 10 + rank });
    }
  }
  scored.sort((a, b) => a.score - b.score || a.hit.name.length - b.hit.name.length || a.hit.name.localeCompare(b.hit.name));
  return scored.slice(0, opts.limit ?? 12).map((s) => s.hit);
}

/**
 * The first candidate that is exactly an icon's name (or, where `aliases` is
 * set, its title or one of its aliases), trying the sources in the order
 * given for each candidate. Exact only: a near miss would put the wrong logo
 * on something without being asked. Returns an icon ref.
 */
export async function findExactIcon(candidates: { text: string; aliases: boolean }[], sources: readonly IconSource[] = ICON_SOURCES): Promise<string | null> {
  const loaded = await loadIndexes(sources);
  for (const c of candidates) {
    const q = squash(c.text);
    if (q.length < 2) continue;
    for (const { source, entries } of loaded) {
      const hit = entries.find((e) => squash(e.name) === q) ?? (c.aliases ? entries.find((e) => squash(e.title) === q || e.aliases.some((a) => squash(a) === q)) : undefined);
      if (hit) return `${source}:${hit.name}`;
    }
  }
  return null;
}

/** Download one icon by its ref, for storing as a logo. */
export async function downloadIcon(ref: string): Promise<Buffer> {
  const parsed = parseIconRef(ref);
  if (!parsed) throw new Error("Unknown icon");
  const entry = (await loadIndex(parsed.source)).find((e) => e.name === parsed.name);
  if (!entry) throw new Error("Unknown icon");
  return fetchWithLimit(entry.url, 1_000_000);
}
