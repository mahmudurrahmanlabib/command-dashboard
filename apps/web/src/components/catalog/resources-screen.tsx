import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { SearchIcon, SearchXIcon } from "lucide-react";
import { accountHoldings, listAccountOptions, listCatalogResources, listProducts } from "@command/core";
import { Crumbs, PageBody, PageHeader, PageTitle, Stat } from "@/components/cmd/primitives";
import { CATEGORIES, CATEGORY_KEYS, ResourceViews, categoryOf, parseSort, type CategoryKey } from "@/components/catalog/resource-table";
import { TYPE_ORDER, TYPE_PLURAL } from "@/components/catalog/resource-facts";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getOrgFilter, getShellData } from "@/lib/shell-data";
import { ORG_COOKIE } from "@/lib/ui-prefs";
import { cn } from "@/lib/utils";

type Params = { org?: string; view?: CategoryKey; type?: string; status?: string; q?: string };

function href(p: Params) {
  const sp = new URLSearchParams();
  if (p.org) sp.set("org", p.org);
  if (p.type) sp.set("type", p.type);
  if (p.status) sp.set("status", p.status);
  if (p.q) sp.set("q", p.q);
  const s = sp.toString();
  const path = p.view ? `/resources/${p.view}` : "/resources";
  return s ? `${path}?${s}` : path;
}

function FilterPill({ to, on, children }: { to: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link href={to} className={cn("pill sm", on && "solid")} aria-current={on ? "true" : undefined} scroll={false}>
      {children}
    </Link>
  );
}

export type RawSearch = Record<string, string | string[] | undefined>;

/**
 * Every resource the viewer can see in the current organization (or
 * everywhere, Unassigned included), as one table per kind. `view` narrows it
 * to Domains, Hosting & cloud, Apps & services or Code (/resources/<view>).
 */
export async function ResourcesScreen({ raw, view: viewParam }: { raw: RawSearch; view?: string }) {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  const type = TYPE_ORDER.includes(one(raw.type) ?? "") ? one(raw.type) : undefined;
  const view = CATEGORY_KEYS.includes(viewParam as CategoryKey) ? (viewParam as CategoryKey) : undefined;
  const status = one(raw.status) === "active" || one(raw.status) === "missing" ? (one(raw.status) as "active" | "missing") : undefined;
  const q = one(raw.q)?.slice(0, 200);

  const [{ ctx, db, orgs }, urlOrgId, jar] = await Promise.all([getShellData(), getOrgFilter(raw), cookies()]);
  // An organization's resources are on its home.
  if (urlOrgId && !view && !type && !status && !q) redirect(`/o/${urlOrgId}`);
  // Without ?org=, show the organization picked in the top bar (?org=all shows everything).
  const pickedOrgId = one(raw.org) === "all" ? null : orgs.find((o) => o.id === decodeURIComponent(jar.get(ORG_COOKIE)?.value ?? ""))?.id ?? null;
  const orgId = urlOrgId ?? pickedOrgId;
  const [data, products, accounts] = await Promise.all([
    listCatalogResources(db, ctx, { organizationId: orgId ?? undefined, type: type as never, status, query: q, limit: 500 }),
    listProducts(db, ctx, orgId ?? undefined),
    listAccountOptions(db, ctx),
  ]);
  const shown = view ? data.items.filter((r) => categoryOf(r.type) === view) : data.items;
  const holdings = await accountHoldings(db, ctx, shown.filter((r) => r.type === "account").map((r) => r.id));
  const viewCount = (key: CategoryKey) => Object.entries(data.byType).reduce((n, [t, c]) => n + (categoryOf(t) === key ? c : 0), 0);
  const org = orgId ? orgs.find((o) => o.id === orgId) : undefined;
  const where = { orgs: Object.fromEntries(orgs.map((o) => [o.id, o.name])), products: Object.fromEntries(products.map((p) => [p.id, p.name])) };
  const allTypes = Object.values(data.byType).reduce((n, v) => n + v, 0);
  const current: Params = { org: orgId ?? undefined, view, type, status, q };
  const filtered = !!(view || type || status || q);
  const viewLabel = view ? CATEGORIES.find((c) => c.key === view)!.label : null;

  return (
    <>
      <OrgScope orgId={orgId} />
      <TopBar>
        <Crumbs items={[org ? { label: org.name, href: `/o/${org.id}` } : { label: "All organizations" }, view ? { label: "Resources", href: href({ ...current, view: undefined }) } : { label: "Resources" }, ...(viewLabel ? [{ label: viewLabel }] : [])]} />
      </TopBar>

      <PageHeader
        stats={
          <>
            <Stat value={data.scope.total} label={data.scope.total === 1 ? "Resource" : "Resources"} badge={q ? "matching" : org ? "in this org" : "everywhere"} />
            {!org && <Stat value={data.scope.unassigned} label="Unassigned" badge={data.scope.unassigned ? "waiting" : "none"} tone={data.scope.unassigned ? "hot" : "ok"} />}
            <Stat value={data.scope.missing} label="Missing" badge={data.scope.missing ? "check" : "all active"} tone={data.scope.missing ? "bad" : "ok"} />
          </>
        }
      >
        <PageTitle>{viewLabel ?? "Resources"}</PageTitle>
      </PageHeader>

      <PageBody className="gap-5">
        <div className="flex flex-col gap-3">
          <form role="search" action={view ? `/resources/${view}` : "/resources"} className="flex flex-wrap items-center gap-2.5">
            <label
              className="flex min-w-0 items-center gap-2.5"
              style={{ flex: "1 1 200px", maxWidth: 520, minHeight: 44, padding: "0 14px", borderRadius: 999, border: "1px solid var(--line2)", background: "var(--page)", color: "var(--faint)" }}
            >
              <SearchIcon className="i" aria-hidden="true" />
              <span className="sr-only">Search resources</span>
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Search names, URLs and ids"
                className="min-w-0 flex-1 border-0 bg-transparent outline-none"
                style={{ font: "inherit", color: "var(--text)" }}
              />
            </label>
            {orgId && <input type="hidden" name="org" value={orgId} />}
            {type && <input type="hidden" name="type" value={type} />}
            {status && <input type="hidden" name="status" value={status} />}
            <button type="submit" className="pill">
              Search
            </button>
            {filtered && (
              <Link href="/resources" className="lnk" style={{ fontSize: 13 }}>
                Clear filters
              </Link>
            )}
          </form>

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Views">
            <FilterPill to={href({ ...current, view: undefined, type: undefined })} on={!view && !type}>
              All <span className="cn">{allTypes}</span>
            </FilterPill>
            {CATEGORIES.filter((c) => c.key !== "other" || viewCount("other") > 0).map((c) => (
              <FilterPill key={c.key} to={href({ ...current, view: c.key, type: undefined })} on={view === c.key && !type}>
                {c.label} <span className="cn">{viewCount(c.key)}</span>
              </FilterPill>
            ))}
            {type && (
              <FilterPill to={href({ ...current, type })} on>
                {TYPE_PLURAL[type]} <span className="cn">{data.byType[type] ?? 0}</span>
              </FilterPill>
            )}
            <span aria-hidden="true" className="mx-1 hidden h-6 w-px sm:inline-block" style={{ background: "var(--line2)" }} />
            <span role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
              <FilterPill to={href({ ...current, status: undefined })} on={!status}>
                Any status
              </FilterPill>
              <FilterPill to={href({ ...current, status: "active" })} on={status === "active"}>
                <span className="dot ok" aria-hidden="true" />
                Active <span className="cn">{data.byStatus.active}</span>
              </FilterPill>
              <FilterPill to={href({ ...current, status: "missing" })} on={status === "missing"}>
                <span className="dot bad" aria-hidden="true" />
                Missing <span className="cn">{data.byStatus.missing}</span>
              </FilterPill>
            </span>
          </div>
        </div>

        {shown.length ? (
          <>
            <ResourceViews resources={shown} view={view} sort={parseSort(raw)} label={org ? org.name : undefined} accounts={accounts} holdings={holdings} where={where} />
            {data.total > data.items.length && (
              <p className="m-0" style={{ color: "var(--muted)", fontSize: 13 }}>
                Showing {data.items.length} of {data.total}. Search or filter to narrow it down.
              </p>
            )}
          </>
        ) : (
          <div className="card flex flex-col items-start gap-3" style={{ padding: 22 }}>
            <span className="tile" style={{ background: "var(--card2)", color: "var(--muted)" }} aria-hidden="true">
              <SearchXIcon />
            </span>
            <h2 className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>
              {filtered ? "Nothing matches" : "No resources yet"}
            </h2>
            <p className="m-0 max-w-xl" style={{ color: "var(--muted)" }}>
              {filtered
                ? "Try another search, or clear the filters."
                : "Connections add resources on every sync, and you can add apps and links by hand from a product page."}
            </p>
            {filtered && (
              <Link href="/resources" className="pill">
                Clear filters
              </Link>
            )}
          </div>
        )}
      </PageBody>
    </>
  );
}
