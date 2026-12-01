import type { ProductCard } from "@command/core";
import { ProductCardView } from "@/components/catalog/product-card";
import { SectionHead } from "@/components/cmd/primitives";

/**
 * Products as the first thing on a page (Home and an organization's home):
 * each card opens the product, and its app link goes straight to the product itself.
 */
export function ProductsSection({
  products,
  orgNameOf,
  title = "Products",
  hint = "Open one for its dashboard and every resource in it",
  action,
  empty,
  iconSearch,
}: {
  products: ProductCard[];
  orgNameOf: (organizationId: string) => string;
  title?: string;
  hint?: string;
  action?: React.ReactNode;
  /** Shown when there are none. Leave out to render nothing then. */
  empty?: React.ReactNode;
  iconSearch: boolean;
}) {
  if (!products.length && !empty) return null;
  return (
    <section aria-labelledby="sec-products" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <SectionHead id="sec-products" count={products.length || undefined}>{title}</SectionHead>
        <span className="text-[13px]" style={{ color: "var(--muted)" }}>{hint}</span>
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {products.length ? (
        <div className="g12">
          {products.map((p) => <ProductCardView key={p.id} product={p} orgName={orgNameOf(p.organizationId)} iconSearch={iconSearch} />)}
        </div>
      ) : (
        <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>{empty}</p>
      )}
    </section>
  );
}
