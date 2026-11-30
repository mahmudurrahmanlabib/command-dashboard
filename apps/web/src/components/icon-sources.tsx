"use client";
/**
 * The icon catalogs Command can take logos from, and the person's choice of
 * them (kept in this browser; nothing is stored on the server).
 */
import { useEffect, useState } from "react";

export const ICON_SOURCE_OPTIONS = [
  { id: "dashboard-icons", label: "dashboard-icons", hint: "Self-hosted apps and services" },
  { id: "selfhst", label: "selfh.st", hint: "More self-hosted apps (e.g. Twenty CRM)" },
  { id: "lobehub", label: "LobeHub", hint: "AI models and providers" },
  { id: "simpleicons", label: "Simple Icons", hint: "Brands, companies and tools" },
] as const;
export type IconSourceId = (typeof ICON_SOURCE_OPTIONS)[number]["id"];
export const ALL_ICON_SOURCES: IconSourceId[] = ICON_SOURCE_OPTIONS.map((s) => s.id);
export const sourceLabel = (id: string) => ICON_SOURCE_OPTIONS.find((s) => s.id === id)?.label ?? id;

const KEY = "command.iconSources";

/** The chosen sources, in catalog order; all of them until someone chooses. */
export function useIconSources(): [IconSourceId[], (next: IconSourceId[]) => void] {
  const [sources, setSources] = useState<IconSourceId[]>(ALL_ICON_SOURCES);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;
      if (Array.isArray(saved)) {
        const valid = ALL_ICON_SOURCES.filter((s) => saved.includes(s));
        if (valid.length) setSources(valid);
      }
    } catch {
      // Private window or blocked storage: all sources.
    }
  }, []);
  const update = (next: IconSourceId[]) => {
    const ordered = ALL_ICON_SOURCES.filter((s) => next.includes(s));
    setSources(ordered);
    try {
      localStorage.setItem(KEY, JSON.stringify(ordered));
    } catch {
      // Not remembered; still used now.
    }
  };
  return [sources, update];
}

/** Toggle chips: "All", then one per catalog. At least one stays on. */
export function IconSourceChips({ value, onChange }: { value: IconSourceId[]; onChange: (next: IconSourceId[]) => void }) {
  const all = value.length === ALL_ICON_SOURCES.length;
  return (
    <div role="group" aria-label="Icon sources" className="flex flex-wrap gap-1.5">
      <button type="button" className={`pill sm ${all ? "solid" : ""}`} aria-pressed={all} onClick={() => onChange(ALL_ICON_SOURCES)}>All</button>
      {ICON_SOURCE_OPTIONS.map((s) => {
        const on = value.includes(s.id);
        return (
          <button
            key={s.id}
            type="button"
            className={`pill sm ${on && !all ? "solid" : ""}`}
            aria-pressed={on}
            title={s.hint}
            onClick={() => onChange(all ? [s.id] : on ? (value.length > 1 ? value.filter((x) => x !== s.id) : value) : [...value, s.id])}
          >
            {s.label}
          </button>
        );
      })}
    </div>
  );
}
