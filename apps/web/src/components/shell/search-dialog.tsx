"use client";
/**
 * ⌘K search across everything the viewer can see: organizations, products,
 * dashboards and resources. Results come from /api/search, which filters with
 * the same core functions as every other page.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LayersIcon, LayoutDashboardIcon, PackageIcon, SearchIcon } from "lucide-react";
import { EntityLogo } from "@/components/logo";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

type Hit = { kind: "organization" | "product" | "dashboard" | "resource"; id: string; title: string; subtitle: string; href: string; logo?: string | null };

const EVENT = "command:open-search";
export function openSearch() {
  window.dispatchEvent(new Event(EVENT));
}

export function SearchDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const seq = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setState("loading");
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { hits: Hit[] };
        if (id === seq.current) {
          setHits(data.hits);
          setActive(0);
          setState("idle");
        }
      } catch {
        if (id === seq.current) setState("error");
      }
    }, 120);
    return () => clearTimeout(t);
  }, [q, open]);

  const go = (hit: Hit | undefined) => {
    if (!hit) return;
    setOpen(false);
    setQ("");
    router.push(hit.href);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} className="top-[18%] translate-y-0 gap-0 overflow-hidden rounded-[22px] p-0 sm:max-w-xl" style={{ background: "var(--panel)", borderColor: "var(--line2)" }}>
        <DialogTitle className="sr-only">Search</DialogTitle>
        <label className="flex items-center gap-3 border-b px-4" style={{ borderColor: "var(--line)" }}>
          <SearchIcon className="i" style={{ color: "var(--faint)" }} aria-hidden="true" />
          <span className="sr-only">Search organizations, products, dashboards and resources</span>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, hits.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(hits[active]);
              }
            }}
            placeholder="Find an app, domain, server, product…"
            className="h-14 flex-1 bg-transparent text-[15px] outline-none"
            style={{ color: "var(--text)" }}
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="search-results"
            aria-activedescendant={hits[active] ? `hit-${hits[active].kind}-${hits[active].id}` : undefined}
          />
          <span className="kbd">esc</span>
        </label>
        <ul id="search-results" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {hits.map((h, i) => (
            <li
              key={`${h.kind}-${h.id}`}
              id={`hit-${h.kind}-${h.id}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(h)}
              className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5"
              style={i === active ? { background: "var(--card2)" } : undefined}
            >
              {h.kind === "organization" ? (
                <EntityLogo name={h.title} logo={h.logo} size={30} />
              ) : (
                <span className="ri">
                  {h.kind === "product" ? <PackageIcon aria-hidden="true" /> : h.kind === "dashboard" ? <LayoutDashboardIcon aria-hidden="true" /> : <LayersIcon aria-hidden="true" />}
                </span>
              )}
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{h.title}</span>
                <span className="truncate text-xs" style={{ color: "var(--faint)" }}>{h.subtitle}</span>
              </span>
              <span className="chip ml-auto capitalize">{h.kind}</span>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="px-3 py-6 text-center text-sm" style={{ color: "var(--muted)" }}>
              {state === "error" ? "Search failed. Try again." : state === "loading" ? "Searching…" : q ? "Nothing matches." : "Type to search."}
            </li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
