import Link from "next/link";
import { PackageIcon } from "lucide-react";
import { listProductCards, type ProductCard } from "@command/core";
import { Crumbs, NotchArrow, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { plural } from "@/components/catalog/catalog-bits";
import { NewProductButton } from "@/components/catalog/catalog-dialogs";
import { LogoButton } from "@/components/logo-editor";
import { OrgScope } from "@/components/shell/org-scope";
import { OrgTabs } from "@/components/shell/org-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { iconSearchEnabled } from "@/lib/icon-search";
import { getOrgFilter, getShellData } from "@/lib/shell-data";

export const metadata = { title: "Products" };

const MAX_CHIPS = 4;
const MAX_DOTS = 10;

/** Products in the current organization, or in every organization grouped by organization. */
export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ ctx, db, orgs }, orgId] = await Promise.all([getShellData(), searchParams.then(getOrgFilter)]);
  const { products, canCreateIn } = await listProductCards(db, ctx, orgId ?? undefined);
  const org = orgId ? orgs.find((o) => o.id === orgId) : undefined;
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const creatable = orgs.filter((o) => canCreateIn.includes(o.id)).map((o) => ({ id: o.id, name: o.name }));
  const resources = products.reduce((n, p) => n + p.resources.length, 0);
  const issues = products.reduce((n, p) => n + p.openIssues, 0);
  const missing = products.reduce((n, p) => n + p.missing, 0);
  const groups = org
    ? [{ org, items: products }]
    : orgs.map((o) => ({ org: o, items: products.filter((p) => p.organizationId === o.id) })).filter((g) => g.items.length || canCreateIn.includes(g.org.id));
  const iconSearch = iconSearchEnabled();

  return (
    <>
      <OrgScope orgId={orgId} />
      <TopBar>
        <Crumbs items={[org ? { label: org.name, href: `/o/${org.id}` } : { label: "All organizations" }, { label: "Products" }]} />
      </TopBar>

      <PageHeader
        stats={
          <>
            <Stat value={products.length} label={products.length === 1 ? "Product" : "Products"} badge={org ? null : `${groups.filter((g) => g.items.length).length} orgs`} />
            <Stat value={resources} label="Resources" badge={missing ? `${missing} missing` : "all active"} tone={missing ? "bad" : "ok"} />
            <Stat value={issues} label={issues === 1 ? "Open issue" : "Open issues"} badge={issues ? "check" : "none"} tone={issues ? "warn" : "ok"} />
          </>
        }
      >
        <PageTitle>Products</PageTitle>
        {creatable.length > 0 && <NewProductButton orgs={creatable} defaultOrgId={orgId} />}
      </PageHeader>

      <PageBody>
        {org && <OrgTabs org={org} active="products" showAllHref="/products" />}
        {products.length === 0 && (
          <div className="card flex flex-col items-start gap-3" style={{ padding: 22 }}>
            <span className="tile" style={{ background: "var(--card2)", color: "var(--muted)" }} aria-hidden="true">
              <PackageIcon />
            </span>
            <h2 className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>
              No products {org ? `in ${org.name}` : "yet"}
            </h2>
            <p className="m-0 max-w-xl" style={{ color: "var(--muted)" }}>
              A product groups what people think of as one thing, like an app with its domain, containers and repository.
              {creatable.length ? " Create one, then place resources in it from Unassigned or by hand." : " Ask an editor to create one."}
            </p>
          </div>
        )}

        {products.length > 0 &&
          groups.map(({ org: o, items }) => (
            <section key={o.id} aria-labelledby={`org-${o.id}`} className="flex flex-col gap-4">
              {!org && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <SectionHead id={`org-${o.id}`} count={items.length}>
                    {o.name}
                  </SectionHead>
                  {canCreateIn.includes(o.id) && <NewProductButton orgs={[{ id: o.id, name: o.name }]} defaultOrgId={o.id} size="sm" />}
                </div>
              )}
              {org && (
                <h2 id={`org-${o.id}`} className="sr-only">
                  Products in {o.name}
                </h2>
              )}
              {items.length ? (
                <div className="g12">
                  {items.map((p) => (
                    <ProductCardView key={p.id} product={p} orgName={orgName.get(p.organizationId) ?? ""} iconSearch={iconSearch} />
                  ))}
                </div>
              ) : (
                <p className="m-0" style={{ color: "var(--muted)" }}>
                  No products in {o.name} yet.
                </p>
              )}
            </section>
          ))}
      </PageBody>
    </>
  );
}

function ProductCardView({ product: p, orgName, iconSearch }: { product: ProductCard; orgName: string; iconSearch: boolean }) {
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
