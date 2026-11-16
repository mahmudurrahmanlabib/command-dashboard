import Link from "next/link";
import { notFound } from "next/navigation";
import { CommandError, getProduct, listOrganizations } from "@command/core";
import { ResourceIcon, TYPE_LABEL } from "@/components/resource-bits";
import { LogoButton } from "@/components/logo-editor";
import { ResourceList } from "@/components/resource-row";
import { iconSearchEnabled } from "@/lib/icon-search";
import { requireContext } from "@/lib/session";

/** Auto-generated product page: everything that belongs to one product, grouped by type. */
export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  const { ctx, db } = await requireContext();
  const data = await getProduct(db, ctx, productId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const org = (await listOrganizations(db, ctx)).find((o) => o.id === data.product.organizationId);
  const byType = new Map<string, typeof data.resources>();
  for (const r of data.resources) byType.set(r.type, [...(byType.get(r.type) ?? []), r]);

  return (
    <div className="grid gap-8">
      <header>
        <div className="flex items-center gap-4">
          <LogoButton
            target={{ kind: "product", id: data.product.id }}
            name={data.product.name}
            logo={data.product.icon}
            canEdit={ctx.can("resource:organize", data.product.organizationId)}
            iconSearch={iconSearchEnabled()}
            size={56}
          />
          <div>
            <Link href={`/o/${data.product.organizationId}`} className="text-sm text-muted-foreground hover:underline">{org?.name}</Link>
            <h1 className="text-2xl font-semibold tracking-tight">{data.product.name}</h1>
          </div>
        </div>
        {data.product.description && <p className="mt-1 max-w-2xl text-muted-foreground">{data.product.description}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {[...byType.entries()].map(([type, items]) => (
            <a key={type} href={`#${type}`} className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm hover:bg-accent">
              <ResourceIcon type={type} className="size-3.5" /> {items.length} {TYPE_LABEL[type]?.toLowerCase() ?? type}
              {items.length === 1 ? "" : "s"}
            </a>
          ))}
        </div>
      </header>
      {data.resources.length === 0 && (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Nothing belongs to this product yet.</p>
      )}
      {[...byType.entries()].map(([type, items]) => (
        <section key={type} id={type} className="grid gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">{TYPE_LABEL[type] ?? type}s</h2>
          <ResourceList resources={items} />
        </section>
      ))}
    </div>
  );
}
