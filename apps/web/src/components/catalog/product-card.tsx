import Link from "next/link";
import { ExternalLinkIcon } from "lucide-react";
import type { ProductCard } from "@command/core";
import { NotchArrow } from "@/components/cmd/primitives";
import { plural } from "@/components/catalog/catalog-bits";
import { LogoButton } from "@/components/logo-editor";

const MAX_CHIPS = 4;
const MAX_DOTS = 10;

/** A product as a card: logo, name, its resources as chips and their status. Opens the product. */
export function ProductCardView({ product: p, orgName, iconSearch }: { product: ProductCard; orgName: string; iconSearch: boolean }) {
  const chips = p.resources.slice(0, MAX_CHIPS);
  const dots = p.resources.slice(0, MAX_DOTS);
  const withIssue = p.resources.filter((r) => r.issue).length;
  const active = p.resources.length - p.missing;
  const label = [`${active} active`, p.missing ? `${p.missing} missing` : null, withIssue ? `${withIssue} with an open issue` : null].filter(Boolean).join(", ");
  return (
    <article className="nc flex flex-col" style={{ gridColumn: "span 6", padding: 20, gap: 18 }}>
      <NotchArrow href={`/p/${p.id}`} label={`Open ${p.name}`} />
      <LogoButton target={{ kind: "product", id: p.id }} name={p.name} logo={p.logo} canEdit={p.canOrganize} iconSearch={iconSearch} size={52} />
      <div className="flex min-w-0 flex-col gap-0.5" style={{ paddingRight: 44 }}>
        <h3 className="disp m-0 truncate" style={{ fontSize: 25, fontWeight: 500 }}>
          <Link href={`/p/${p.id}`} className="hover:underline">
            {p.name}
          </Link>
        </h3>
        <span className="truncate" style={{ color: "var(--muted)" }}>
          {p.description || `Product at ${orgName}`}
        </span>
        {p.url && <ProductAppLink url={p.url} name={p.name} />}
      </div>
      <div className="mt-auto flex flex-wrap items-end justify-between gap-3.5">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="lbl">{p.resources.length ? plural(p.resources.length, "resource") : "Resources"}</span>
          <span className="flex flex-wrap gap-1.5">
            {chips.map((r) => (
              <Link key={r.id} href={`/r/${r.id}`} className="chip" style={r.status === "missing" ? { color: "var(--red-tx)" } : undefined}>
                {r.name}
              </Link>
            ))}
            {p.resources.length > chips.length && <span className="chip">+{p.resources.length - chips.length} more</span>}
            {!p.resources.length && <span className="chip">None yet</span>}
          </span>
        </div>
        {p.resources.length > 0 && (
          <div className="flex flex-col items-end gap-2">
            <span className="lbl">Status</span>
            <span className="flex gap-[5px]" role="img" aria-label={label}>
              {dots.map((r) => (
                <span
                  key={r.id}
                  className={`dot ${r.status === "missing" || r.issue === "critical" ? "bad" : r.issue === "warning" ? "warn" : "ok"}`}
                  title={`${r.name}: ${r.status === "missing" ? "missing" : r.issue ? `${r.issue} issue` : "active"}`}
                />
              ))}
            </span>
          </div>
        )}
      </div>
    </article>
  );
}

/** The product's own app, opened in a new tab. Only http(s) addresses get here (core checks them). */
export function ProductAppLink({ url, name, className }: { url: string; name: string; className?: string }) {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    return null;
  }
  return (
    <a className={className ?? "lnk mt-1 inline-flex w-fit items-center gap-1.5 text-[13.5px] font-medium"} href={url} target="_blank" rel="noreferrer noopener" aria-label={`Open ${name} (${host}) in a new tab`}>
      <ExternalLinkIcon style={{ width: 14, height: 14 }} aria-hidden="true" />
      Open {host}
    </a>
  );
}
