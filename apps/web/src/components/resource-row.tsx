import Link from "next/link";
import { ArrowUpRightIcon } from "lucide-react";
import type { ResourceRow } from "@command/core";
import { ResourceIcon, TYPE_LABEL, hostOf, safeHref } from "@/components/resource-bits";
import { StatusText, resourceSubline } from "@/components/catalog/resource-facts";

/**
 * A compact list of resources in a card, one row each: type icon, name,
 * where it lives, status and an open link. For the full table with
 * provenance, use components/catalog/resource-table.
 */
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
  if (!resources.length) {
    return (
      <div className="card" style={{ padding: 22, color: "var(--muted)", textAlign: "center", borderStyle: "dashed", borderColor: "var(--line2)" }}>
        {empty ?? "Nothing here yet."}
      </div>
    );
  }
  return (
    <ul className="card m-0 list-none p-0">
      {resources.map((r, i) => {
        const href = safeHref(r.url);
        const where = [r.organizationId ? orgNames?.[r.organizationId] : "Unassigned", r.productId ? productNames?.[r.productId] : null].filter(Boolean).join(" › ");
        return (
          <li key={r.id} className="flex items-center gap-3" style={{ padding: "12px 18px", borderTop: i ? "1px solid var(--line)" : undefined }}>
            <span className="ri">
              <ResourceIcon type={r.type} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <Link href={`/r/${r.id}`} className="truncate font-medium hover:underline">
                {r.displayName}
              </Link>
              <span className="flex min-w-0 flex-wrap items-center gap-x-2.5" style={{ fontSize: 12.5, color: "var(--faint)" }}>
                <span>{TYPE_LABEL[r.type] ?? r.type}</span>
                {where && <span className="truncate">{where}</span>}
                <span className="mono truncate" style={{ fontSize: 12 }}>
                  {resourceSubline(r)}
                </span>
              </span>
            </div>
            <span className="hidden sm:inline-flex" style={{ fontSize: 13 }}>
              <StatusText resource={r} />
            </span>
            {href && (
              <a href={href} target="_blank" rel="noopener noreferrer" className="cbtn" style={{ width: 36, height: 36 }} aria-label={`Open ${hostOf(href)} in a new tab`}>
                <ArrowUpRightIcon aria-hidden="true" style={{ width: 16, height: 16 }} />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
