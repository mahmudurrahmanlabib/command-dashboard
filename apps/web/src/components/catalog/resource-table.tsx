/**
 * The resources table from the product page design: grouped by type, with
 * Source, "Placed here by" and Status. Used by the product page and the
 * Resources list (which adds a "Where" column).
 */
import Link from "next/link";
import type { CatalogResource } from "@command/core";
import { ResourceIcon } from "@/components/resource-bits";
import { Breakable, StatusText, TYPE_ORDER, TYPE_PLURAL, resourceSubline } from "@/components/catalog/resource-facts";
import { PlacementChip, SourceChip } from "@/components/catalog/catalog-bits";

export function groupByType<T extends { type: string }>(items: T[]): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.type, [...(map.get(item.type) ?? []), item]);
  return [...map.entries()].sort((a, b) => TYPE_ORDER.indexOf(a[0]) - TYPE_ORDER.indexOf(b[0]));
}

export function ResourceTable({
  resources,
  where,
  caption,
}: {
  resources: CatalogResource[];
  /** Organization / product names, to show a "Where" column (the Resources list). */
  where?: { orgs: Record<string, string>; products: Record<string, string> };
  caption?: string;
}) {
  const cols = where ? 5 : 4;
  return (
    <div className="card" style={{ overflowX: "auto", position: "relative" }}>
      <table className="tbl" style={{ minWidth: where ? 900 : 760 }}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            <th scope="col">Name</th>
            {where && <th scope="col">Where</th>}
            <th scope="col">Source</th>
            <th scope="col">Placed here by</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {groupByType(resources).map(([type, items]) => [
            <tr key={`g-${type}`} className="grp">
              <th scope="colgroup" colSpan={cols} style={{ padding: "14px 18px 8px", fontSize: 12, fontWeight: 500, color: "var(--faint)", textAlign: "left", border: 0 }}>
                {TYPE_PLURAL[type] ?? type}
              </th>
            </tr>,
            ...items.map((r) => (
              <tr key={r.id}>
                <td style={{ padding: "13px 18px" }}>
                  <span className="flex items-center gap-3">
                    <span className="ri" style={{ width: 36, height: 36, borderRadius: 12 }}>
                      <ResourceIcon type={r.type} className="size-[18px]" />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/r/${r.id}`} className="font-medium hover:underline" style={{ overflowWrap: "anywhere" }}>
                        {r.displayName}
                      </Link>
                      <span className="mono" style={{ color: "var(--faint)" }}>
                        <Breakable text={resourceSubline(r)} />
                      </span>
                    </span>
                  </span>
                </td>
                {where && (
                  <td style={{ padding: "13px 18px" }}>
                    {r.organizationId ? (
                      <span className="flex flex-col" style={{ lineHeight: 1.3 }}>
                        <Link href={`/o/${r.organizationId}`} className="hover:underline">
                          {where.orgs[r.organizationId] ?? "Organization"}
                        </Link>
                        {r.productId && (
                          <Link href={`/p/${r.productId}`} style={{ fontSize: 12.5, color: "var(--muted)" }} className="hover:underline">
                            {where.products[r.productId] ?? "Product"}
                          </Link>
                        )}
                      </span>
                    ) : (
                      <Link href="/inbox" className="chip hot">
                        Unassigned
                      </Link>
                    )}
                  </td>
                )}
                <td style={{ padding: "13px 18px" }}>
                  <SourceChip resource={r} />
                </td>
                <td style={{ padding: "13px 18px" }}>
                  <PlacementChip placement={r.placement} />
                </td>
                <td style={{ padding: "13px 18px" }}>
                  <StatusText resource={r} />
                </td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  );
}
