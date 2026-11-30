import Link from "next/link";
import { SearchIcon, SearchXIcon } from "lucide-react";
import { listCatalogResources, listProducts } from "@command/core";
import { Crumbs, PageBody, PageHeader, PageTitle, Stat } from "@/components/cmd/primitives";
import { ResourceTable } from "@/components/catalog/resource-table";
import { TYPE_ORDER, TYPE_PLURAL } from "@/components/catalog/resource-facts";
import { OrgScope } from "@/components/shell/org-scope";
import { OrgTabs } from "@/components/shell/org-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { getOrgFilter, getShellData } from "@/lib/shell-data";
import { cn } from "@/lib/utils";

export const metadata = { title: "Resources" };

type Params = { org?: string; type?: string; status?: string; q?: string };

function href(p: Params) {
  const sp = new URLSearchParams();
  if (p.org) sp.set("org", p.org);
  if (p.type) sp.set("type", p.type);
  if (p.status) sp.set("status", p.status);
  if (p.q) sp.set("q", p.q);
  const s = sp.toString();
  return s ? `/resources?${s}` : "/resources";
}

function FilterPill({ to, on, children }: { to: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link href={to} className={cn("pill sm", on && "solid")} aria-current={on ? "true" : undefined} scroll={false}>
      {children}
    </Link>
  );
}

/** Every resource the viewer can see in the current organization (or everywhere, Unassigned included). */
export default async function ResourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  const type = TYPE_ORDER.includes(one(raw.type) ?? "") ? one(raw.type) : undefined;
  const status = one(raw.status) === "active" || one(raw.status) === "missing" ? (one(raw.status) as "active" | "missing") : undefined;
  const q = one(raw.q)?.slice(0, 200);

  const [{ ctx, db, orgs }, orgId] = await Promise.all([getShellData(), getOrgFilter(raw)]);
  const [data, products] = await Promise.all([
    listCatalogResources(db, ctx, { organizationId: orgId ?? undefined, type: type as never, status, query: q }),
    listProducts(db, ctx, orgId ?? undefined),
  ]);
  const org = orgId ? orgs.find((o) => o.id === orgId) : undefined;
  const where = { orgs: Object.fromEntries(orgs.map((o) => [o.id, o.name])), products: Object.fromEntries(products.map((p) => [p.id, p.name])) };
  const types = TYPE_ORDER.filter((t) => data.byType[t]);
  const allTypes = Object.values(data.byType).reduce((n, v) => n + v, 0);
  const current: Params = { org: orgId ?? undefined, type, status, q };
  const filtered = !!(type || status || q);

  return (
    <>
      <OrgScope orgId={orgId} />
      <TopBar>
        <Crumbs items={[org ? { label: org.name, href: `/o/${org.id}` } : { label: "All organizations" }, { label: "Resources" }]} />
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
        <PageTitle>Resources</PageTitle>
      </PageHeader>

      <PageBody className="gap-5">
        {org && <OrgTabs org={org} active="resources" showAllHref={href({ ...current, org: undefined })} />}
        <div className="flex flex-col gap-3">
          <form role="search" action="/resources" className="flex flex-wrap items-center gap-2.5">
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

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by type">
            <FilterPill to={href({ ...current, type: undefined })} on={!type}>
              All <span className="cn">{allTypes}</span>
            </FilterPill>
            {types.map((t) => (
              <FilterPill key={t} to={href({ ...current, type: t })} on={type === t}>
                {TYPE_PLURAL[t]} <span className="cn">{data.byType[t]}</span>
              </FilterPill>
            ))}
            {type && !types.includes(type) && (
              <FilterPill to={href({ ...current, type })} on>
                {TYPE_PLURAL[type]} <span className="cn">0</span>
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

        {data.items.length ? (
          <>
            <ResourceTable resources={data.items} where={where} caption={org ? `Resources in ${org.name}` : "All resources"} />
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
