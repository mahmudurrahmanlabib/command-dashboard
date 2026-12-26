"use client";
/**
 * A sortable column heading: a link that sets ?sort=<key>&dir=<asc|desc> on
 * the current page, keeping its other filters. Clicking the active column
 * flips the direction. The table itself sorts on the server.
 */
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from "lucide-react";

export type SortDir = "asc" | "desc";

export function SortHeader({ label, sortKey, active, dir, defaultDir = "asc" }: { label: string; sortKey: string; active: boolean; dir: SortDir; defaultDir?: SortDir }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const next = new URLSearchParams(params.toString());
  const nextDir: SortDir = active ? (dir === "asc" ? "desc" : "asc") : defaultDir;
  next.set("sort", sortKey);
  next.set("dir", nextDir);
  const Icon = !active ? ChevronsUpDownIcon : dir === "asc" ? ArrowUpIcon : ArrowDownIcon;
  return (
    <th scope="col" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <Link href={`${pathname}?${next.toString()}`} scroll={false} replace className="inline-flex items-center gap-1 hover:underline" style={{ color: "inherit" }}>
        {label}
        <Icon aria-hidden="true" className="size-3.5 shrink-0" style={{ opacity: active ? 1 : 0.45 }} />
        <span className="sr-only">{active ? `, sorted ${dir === "asc" ? "ascending" : "descending"}. Sort ${nextDir === "asc" ? "ascending" : "descending"}` : `. Sort by ${label.toLowerCase()}`}</span>
      </Link>
    </th>
  );
}
