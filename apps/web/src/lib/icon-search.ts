/**
 * Search the dashboard-icons catalog (homarr-labs/dashboard-icons, Apache-2.0)
 * for logos. The index and the chosen icon are fetched from jsDelivr by the
 * server; the icon is then stored like an upload, so nothing depends on the
 * CDN afterwards. Set COMMAND_ICON_SEARCH=false to turn this off (no outbound
 * requests at all).
 */
import "server-only";

const CDN = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons";
const DAY = 86_400_000;
const NAME = /^[a-z0-9][a-z0-9-]{0,80}$/;

type Entry = { name: string; base: "svg" | "png" | "webp"; aliases: string[] };
let index: { at: number; entries: Entry[] } | null = null;
let loading: Promise<Entry[]> | null = null;

export const iconSearchEnabled = () => process.env.COMMAND_ICON_SEARCH !== "false";

async function fetchWithLimit(url: string, maxBytes: number, timeoutMs = 20_000): Promise<Buffer> {
  // no-store: these are fetched once and cached here; Next's data cache would only add a copy.
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error", cache: "no-store" });
  if (!res.ok) throw new Error(`dashboard-icons returned ${res.status}`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new Error("Too large");
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > maxBytes) throw new Error("Too large");
  return body;
}

async function loadIndex(): Promise<Entry[]> {
  if (index && Date.now() - index.at < DAY) return index.entries;
  loading ??= (async () => {
    try {
      const raw = JSON.parse((await fetchWithLimit(`${CDN}/metadata.json`, 20_000_000)).toString("utf8")) as Record<string, { base?: string; aliases?: string[] }>;
      const entries: Entry[] = [];
      for (const [name, meta] of Object.entries(raw)) {
        const base = meta.base === "png" || meta.base === "webp" ? meta.base : "svg";
        if (NAME.test(name)) entries.push({ name, base, aliases: (meta.aliases ?? []).filter((a) => typeof a === "string").map((a) => a.toLowerCase()) });
      }
      index = { at: Date.now(), entries };
      return entries;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export type IconHit = { name: string; previewUrl: string };

export async function searchIcons(query: string, limit = 12): Promise<IconHit[]> {
  const q = squash(query);
  if (!q) return [];
  const entries = await loadIndex();
  const scored: { e: Entry; score: number }[] = [];
  for (const e of entries) {
    const n = squash(e.name);
    const aliases = e.aliases.map(squash);
    const score =
      n === q || aliases.includes(q) ? 0 : n.startsWith(q) ? 1 : aliases.some((a) => a.startsWith(q)) ? 2 : n.includes(q) ? 3 : aliases.some((a) => a.includes(q)) ? 4 : -1;
    if (score >= 0) scored.push({ e, score });
  }
  scored.sort((a, b) => a.score - b.score || a.e.name.length - b.e.name.length || a.e.name.localeCompare(b.e.name));
  return scored.slice(0, limit).map(({ e }) => ({ name: e.name, previewUrl: `${CDN}/${e.base}/${e.name}.${e.base}` }));
}

/**
 * The first candidate that is exactly an icon's name (or, where `aliases` is
 * set, one of its aliases), in order. Exact only: a near miss would put the
 * wrong logo on something without being asked.
 */
export async function findExactIcon(candidates: { text: string; aliases: boolean }[]): Promise<string | null> {
  const entries = await loadIndex();
  for (const c of candidates) {
    const q = squash(c.text);
    if (q.length < 2) continue;
    const hit = entries.find((e) => squash(e.name) === q) ?? (c.aliases ? entries.find((e) => e.aliases.some((a) => squash(a) === q)) : undefined);
    if (hit) return hit.name;
  }
  return null;
}

/** Download one icon by its catalog name, for storing as a logo. */
export async function downloadIcon(name: string): Promise<Buffer> {
  if (!NAME.test(name)) throw new Error("Unknown icon");
  const entry = (await loadIndex()).find((e) => e.name === name);
  if (!entry) throw new Error("Unknown icon");
  return fetchWithLimit(`${CDN}/${entry.base}/${entry.name}.${entry.base}`, 1_000_000);
}
