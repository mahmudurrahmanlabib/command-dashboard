import Link from "next/link";
import { ArrowUpRightIcon } from "lucide-react";
import type { ResourceRow } from "@command/core";
import { ProvenanceBadge, ResourceIcon, TYPE_LABEL, hostOf, safeHref } from "@/components/resource-bits";

export function ResourceList({
  resources,
  orgNames,
  productNames,
  empty,
}: {
  resources: ResourceRow[];
  orgNames?: Record<string, string>;
  productNames?: Record<string, string>;
  empty?: React.ReactNode;
}) {
  if (!resources.length) return <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{empty ?? "Nothing here yet."}</div>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {resources.map((r) => {
        const href = safeHref(r.url);
        const where = [r.organizationId ? orgNames?.[r.organizationId] : "Unassigned", r.productId ? productNames?.[r.productId] : null].filter(Boolean).join(" / ");
        return (
          <li key={r.id} className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground">
              <ResourceIcon type={r.type} />
            </span>
            <div className="min-w-0 flex-1">
              <Link href={`/r/${r.id}`} className="block truncate text-sm font-medium hover:underline">
                {r.displayName}
              </Link>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span>{TYPE_LABEL[r.type] ?? r.type}</span>
                {where && <span className="truncate">{where}</span>}
                <ProvenanceBadge source={r.source} assignedVia={r.assignedVia} />
                {r.status === "missing" && <span className="text-warning">Missing from provider</span>}
              </div>
            </div>
            {href && (
              <a href={href} target="_blank" rel="noopener noreferrer" className="hidden items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground sm:inline-flex">
                {hostOf(href)} <ArrowUpRightIcon className="size-3" />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
