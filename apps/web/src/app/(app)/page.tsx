import Link from "next/link";
import { ArrowRightIcon, InboxIcon, LayoutDashboardIcon, SearchIcon, SparklesIcon } from "lucide-react";
import { getHealthSummary, getOrganizingContext, listChangeSets, listDashboards, listOrganizations, listProducts, searchResources } from "@command/core";
import { DomainExpiryWidget, HostingWidget, IssuesWidget, UptimeWidget } from "@/components/health/health-widgets";
import { EntityLogo } from "@/components/logo";
import { ResourceList } from "@/components/resource-row";
import { Badge } from "@/components/ui/badge";
import { requireContext } from "@/lib/session";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const { ctx, db, session } = await requireContext();
  const [orgs, products, dashboards, pending, organizing] = await Promise.all([
    listOrganizations(db, ctx),
    listProducts(db, ctx),
    listDashboards(db, ctx),
    listChangeSets(db, ctx, { status: "pending" }),
    getOrganizingContext(db, ctx),
  ]);
  const orgNames = Object.fromEntries(orgs.map((o) => [o.id, o.name]));
  const productNames = Object.fromEntries(products.map((p) => [p.id, p.name]));
  const results = q ? await searchResources(db, ctx, { query: q, limit: 50 }) : null;
  const health = await getHealthSummary(db, ctx);

  return (
    <div className="grid gap-8">
      <header className="grid gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Good to see you, {session.user.name.split(" ")[0]}</h1>
        <form action="/" className="relative max-w-2xl">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            name="q"
            defaultValue={q}
            placeholder="Find an app, domain, server, repository…"
            className="h-12 w-full rounded-xl border bg-card pl-10 pr-4 text-base shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </form>
      </header>

      {results && (
        <section className="grid gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            {results.total} result{results.total === 1 ? "" : "s"} for “{q}”
          </h2>
          <ResourceList resources={results.items} orgNames={orgNames} productNames={productNames} empty="No matches among the resources you can see." />
        </section>
      )}

      {(pending.length > 0 || organizing.unassigned.total > 0) && (
        <section className="grid gap-3 sm:grid-cols-2">
          {pending.length > 0 && (
            <Link href="/inbox" className="group flex items-center gap-3 rounded-xl border bg-brand-soft/60 p-4 hover:border-brand">
              <SparklesIcon className="size-5 text-brand" />
              <div className="flex-1">
                <div className="text-sm font-medium">{pending.length} change set{pending.length === 1 ? "" : "s"} waiting for your review</div>
                <div className="text-xs text-muted-foreground">Proposed by your AI. Nothing changes until you approve.</div>
              </div>
              <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          )}
          {organizing.unassigned.total > 0 && (
            <Link href="/inbox#unassigned" className="group flex items-center gap-3 rounded-xl border p-4 hover:border-foreground/30">
              <InboxIcon className="size-5 text-muted-foreground" />
              <div className="flex-1">
                <div className="text-sm font-medium">{organizing.unassigned.total} unassigned resource{organizing.unassigned.total === 1 ? "" : "s"}</div>
                <div className="text-xs text-muted-foreground">Discovered but not placed in an organization yet.</div>
              </div>
              <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          )}
        </section>
      )}

      {orgs.length > 0 && (
        <section className="grid gap-4" aria-labelledby="health-h">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="health-h" className="text-lg font-semibold tracking-tight">Health</h2>
            <span className="text-xs text-muted-foreground">Across every organization you can see</span>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="h-[380px] rounded-2xl border bg-card p-5 shadow-xs"><UptimeWidget data={health.uptime} /></div>
            <div className="h-[380px] rounded-2xl border bg-card p-5 shadow-xs"><IssuesWidget data={health.issues} /></div>
            <div className="h-[340px] rounded-2xl border bg-card p-5 shadow-xs"><DomainExpiryWidget data={health.expiry} /></div>
            <div className="h-[340px] rounded-2xl border bg-card p-5 shadow-xs"><HostingWidget data={health.hosting} /></div>
          </div>
        </section>
      )}

      <section className="grid gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">Organizations</h2>
        </div>
        {orgs.length === 0 ? (
          <div className="rounded-xl border border-dashed p-10 text-center">
            <p className="font-medium">No organizations yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Organizations and their members are declared in command.yaml. Ask whoever runs Command to add you to one.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {orgs.map((o) => {
              const orgProducts = products.filter((p) => p.organizationId === o.id);
              const orgDashboards = dashboards.filter((d) => d.organizationId === o.id);
              const counts = organizing.organizations.find((x) => x.id === o.id)?.resourceCounts ?? {};
              const total = Object.values(counts).reduce((s, n) => s + Number(n), 0);
              return (
                <div key={o.id} className="flex flex-col rounded-xl border bg-card p-5 shadow-xs">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/o/${o.id}`} className="flex items-center gap-2.5 font-semibold hover:underline"><EntityLogo name={o.name} logo={o.logo} size={32} />{o.name}</Link>
                    <Badge variant="secondary" className="capitalize">{o.role}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {total} resource{total === 1 ? "" : "s"} · {orgProducts.length} product{orgProducts.length === 1 ? "" : "s"}
                  </p>
                  {orgProducts.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {orgProducts.slice(0, 6).map((p) => (
                        <Link key={p.id} href={`/p/${p.id}`} className="rounded-md border px-2 py-1 text-xs hover:bg-accent">
                          {p.name} <span className="text-muted-foreground">{p.resourceCount}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                  <div className="mt-auto pt-4">
                    {orgDashboards.slice(0, 3).map((d) => (
                      <Link key={d.id} href={`/d/${d.id}`} className="flex items-center gap-2 rounded-md py-1 text-sm text-muted-foreground hover:text-foreground">
                        <LayoutDashboardIcon className="size-3.5" /> {d.title}
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
