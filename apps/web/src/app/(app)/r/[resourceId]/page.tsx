import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRightIcon } from "lucide-react";
import { CommandError, getResource, listOrganizations, listProducts } from "@command/core";
import { ProvenanceBadge, ResourceIcon, TYPE_LABEL, safeHref } from "@/components/resource-bits";
import { Button } from "@/components/ui/button";
import { requireContext } from "@/lib/session";

export default async function ResourcePage({ params }: { params: Promise<{ resourceId: string }> }) {
  const { resourceId } = await params;
  const { ctx, db } = await requireContext();
  const r = await getResource(db, ctx, resourceId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const [orgs, products] = await Promise.all([listOrganizations(db, ctx), listProducts(db, ctx)]);
  const org = orgs.find((o) => o.id === r.organizationId);
  const product = products.find((p) => p.id === r.productId);
  const href = safeHref(r.url);

  return (
    <div className="grid max-w-3xl gap-6">
      <header className="flex items-start gap-4">
        <span className="grid size-12 place-items-center rounded-xl bg-muted"><ResourceIcon type={r.type} className="size-6" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">
            {org ? <Link href={`/o/${org.id}`} className="hover:underline">{org.name}</Link> : "Unassigned"}
            {product && <> / <Link href={`/p/${product.id}`} className="hover:underline">{product.name}</Link></>}
          </p>
          <h1 className="truncate text-2xl font-semibold tracking-tight">{r.displayName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span>{TYPE_LABEL[r.type]}</span>
            <ProvenanceBadge source={r.source} assignedVia={r.assignedVia} />
            {r.lastSyncedAt && <span>Last synced {r.lastSyncedAt.toLocaleString()}</span>}
          </div>
        </div>
        {href && (
          <Button asChild>
            <a href={href} target="_blank" rel="noopener noreferrer">Open <ArrowUpRightIcon /></a>
          </Button>
        )}
      </header>
      {r.description && <p className="text-muted-foreground">{r.description}</p>}
      <section className="grid gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Provider facts</h2>
        <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-4 text-xs leading-relaxed">{JSON.stringify(r.metadata, null, 2)}</pre>
        <p className="text-xs text-muted-foreground">Facts come from the provider and are shown as plain data. Command never runs or follows them.</p>
      </section>
    </div>
  );
}
