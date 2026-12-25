/**
 * Resource tables, one per kind of thing: Domains, Hosting & cloud (cloud
 * accounts and servers), Apps & services, Code and Other. Each table shows the
 * columns that matter for that kind (expiry and name servers for a domain,
 * address and account for a server) instead of one mixed list. Used by the
 * Resources page (with a "Where" column), organization homes and product pages.
 *
 * Provider metadata and hand-written details are rendered as text only.
 */
import Link from "next/link";
import { ExternalLinkIcon } from "lucide-react";
import type { AccountHoldings, AccountOption, CatalogResource } from "@command/core";
import { SectionHead } from "@/components/cmd/primitives";
import { ResourceLogo } from "@/components/catalog/resource-logo";
import { Breakable, StatusText, TYPE_ORDER, TYPE_PLURAL, detailsOf, money, resourceSubline } from "@/components/catalog/resource-facts";
import { TYPE_LABEL, hostOf, safeHref } from "@/components/resource-bits";
import { SortHeader, type SortDir } from "@/components/catalog/sort-header";
import { cn } from "@/lib/utils";

/* ---- Categories ---------------------------------------------------------- */

export const CATEGORIES = [
  { key: "domains", label: "Domains", types: ["domain"] },
  { key: "hosting", label: "Hosting & cloud", types: ["account", "server"] },
  { key: "apps", label: "Apps & services", types: ["application", "website", "service", "url", "agent", "container", "monitor"] },
  { key: "code", label: "Code", types: ["repository"] },
  { key: "other", label: "Other", types: ["custom"] },
] as const;

export type CategoryKey = (typeof CATEGORIES)[number]["key"];

export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key) as CategoryKey[];

export function categoryOf(type: string): CategoryKey {
  return CATEGORIES.find((c) => (c.types as readonly string[]).includes(type))?.key ?? "other";
}

export function groupByCategory<T extends { type: string }>(items: T[]): Record<CategoryKey, T[]> {
  const out = Object.fromEntries(CATEGORY_KEYS.map((k) => [k, [] as T[]])) as Record<CategoryKey, T[]>;
  for (const item of items) out[categoryOf(item.type)].push(item);
  return out;
}

export function groupByType<T extends { type: string }>(items: T[]): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.type, [...(map.get(item.type) ?? []), item]);
  return [...map.entries()].sort((a, b) => TYPE_ORDER.indexOf(a[0]) - TYPE_ORDER.indexOf(b[0]));
}

/* ---- Shared context ------------------------------------------------------ */

/** How a table is sorted, from ?sort=<key>&dir=<asc|desc>. Keys a table doesn't know fall back to its default. */
export type TableSort = { key?: string; dir: SortDir };

export function parseSort(raw: Record<string, string | string[] | undefined>): TableSort {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim();
  const key = one(raw.sort);
  return { key: key && /^[a-z]{1,20}$/.test(key) ? key : undefined, dir: one(raw.dir) === "desc" ? "desc" : "asc" };
}

type Cmp<T> = (a: T, b: T) => number;
const text = (v: string | null | undefined) => (v ?? "").toLocaleLowerCase();
/** Sort by the chosen key (or the table's default), name as the tie-breaker; empty values last either way. */
function sortRows<T extends { displayName: string }>(rows: T[], sort: TableSort | undefined, keys: Record<string, (r: T) => string | number | null | undefined>, fallback: string): { rows: T[]; key: string; dir: SortDir } {
  const key = sort?.key && keys[sort.key] ? sort.key : fallback;
  const dir = sort?.key && keys[sort.key] ? sort.dir : "asc";
  const get = keys[key]!;
  const byName: Cmp<T> = (a, b) => a.displayName.localeCompare(b.displayName, undefined, { numeric: true });
  const cmp: Cmp<T> = (a, b) => {
    const x = get(a), y = get(b);
    const ex = x === null || x === undefined || x === "", ey = y === null || y === undefined || y === "";
    if (ex || ey) return ex === ey ? byName(a, b) : ex ? 1 : -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return (dir === "desc" ? -c : c) || byName(a, b);
  };
  return { rows: [...rows].sort(cmp), key, dir };
}

export type Where = { orgs: Record<string, string>; products: Record<string, string> };

export type TableContext = {
  /** Organization / product names, to show a "Where" column (cross-organization lists). */
  where?: Where;
  /** Cloud accounts the viewer can see, to name the accounts domains and servers point at. */
  accounts?: AccountOption[];
  /** For each account id, how many resources point at it. */
  holdings?: Record<string, AccountHoldings>;
  /** "product": inside one organization, the Where column names only the product. */
  whereMode?: "org" | "product";
  /** Column sort from the page's URL. */
  sort?: TableSort;
};

const td = { padding: "13px 18px" } as const;

function Table({ minWidth, caption, head, children }: { minWidth: number; caption?: string; head: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="card" style={{ overflowX: "auto", position: "relative" }}>
      <table className="tbl" style={{ minWidth }}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function NameCell({ r, sub }: { r: CatalogResource; sub?: string | null }) {
  return (
    <td style={td}>
      <span className="flex items-center gap-3">
        <ResourceLogo resource={r} size={36} />
        <span className="flex min-w-0 flex-col">
          <Link href={`/r/${r.id}`} className="font-medium hover:underline" style={{ overflowWrap: "anywhere" }}>
            {r.displayName}
          </Link>
          {sub ? (
            <span className="mono" style={{ color: "var(--faint)" }}>
              <Breakable text={sub} />
            </span>
          ) : null}
        </span>
      </span>
    </td>
  );
}

function WhereHead({ mode }: { mode?: "org" | "product" }) {
  return <th scope="col">{mode === "product" ? "Product" : "Where"}</th>;
}

function WhereCell({ r, where, mode }: { r: CatalogResource; where: Where; mode?: "org" | "product" }) {
  if (mode === "product") {
    return (
      <td style={td}>
        {r.productId ? (
          <Link href={`/p/${r.productId}`} className="hover:underline">
            {where.products[r.productId] ?? "Product"}
          </Link>
        ) : (
          <span style={{ color: "var(--faint)" }}>Not in a product</span>
        )}
      </td>
    );
  }
  return (
    <td style={td}>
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
  );
}

function Muted({ children }: { children?: React.ReactNode }) {
  return children ? <>{children}</> : <span style={{ color: "var(--faint)" }}>—</span>;
}

function AccountLink({ id, accounts }: { id: string | undefined; accounts?: AccountOption[] }) {
  if (!id) return null;
  const a = accounts?.find((x) => x.id === id);
  if (!a) return null;
  return (
    <Link href={`/r/${a.id}`} className="hover:underline" style={{ fontSize: 12.5, color: "var(--muted)" }}>
      {a.displayName}
    </Link>
  );
}

function ExternalLink({ url }: { url: string | null | undefined }) {
  const href = safeHref(url);
  if (!href) return <Muted />;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="lnk inline-flex items-center gap-1.5 mono" style={{ fontSize: 12.5 }}>
      <Breakable text={hostOf(href) || href} />
      <ExternalLinkIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

const DAY = 86_400_000;

/** "Mar 4, 2027" and "in 90 days", with a warning tone close to the date. */
function ExpiryCell({ date }: { date: Date | null }) {
  if (!date) return <td style={td}><Muted /></td>;
  const days = Math.ceil((date.getTime() - Date.now()) / DAY);
  const tone = days < 14 ? "bad" : days < 60 ? "warn" : null;
  const left = days < 0 ? `expired ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`;
  return (
    <td style={td}>
      <span className="flex flex-col whitespace-nowrap" style={{ lineHeight: 1.35 }}>
        <span>{date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</span>
        {tone ? (
          <span className={cn("chip xs self-start", tone)}>{left}</span>
        ) : (
          <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{left}</span>
        )}
      </span>
    </td>
  );
}

/* ---- Domains ------------------------------------------------------------- */

export function DomainsTable({ resources, caption, where, accounts, whereMode, sort }: { resources: CatalogResource[]; caption?: string } & TableContext) {
  const accountName = (id: string | undefined) => (id ? accounts?.find((a) => a.id === id)?.displayName : undefined);
  const { rows, key, dir } = sortRows(resources, sort, {
    name: (r) => text(r.displayName),
    expiry: (r) => r.expiresAt?.getTime(),
    registrar: (r) => text([r.hostingProvider, accountName(detailsOf(r.metadata).registrarAccountId)].filter(Boolean).join(" ")),
    dns: (r) => text(accountName(detailsOf(r.metadata).dnsAccountId) ?? r.hostingRegion),
  }, "expiry");
  const H = (label: string, k: string) => <SortHeader label={label} sortKey={k} active={key === k} dir={dir} />;
  return (
    <Table
      minWidth={where ? 1080 : 940}
      caption={caption}
      head={
        <>
          {H("Domain", "name")}
          {H("Expires", "expiry")}
          {H("Registrar", "registrar")}
          {H("DNS", "dns")}
          <th scope="col">Name servers</th>
          {where && <WhereHead mode={whereMode} />}
          <th scope="col">Status</th>
        </>
      }
    >
      {rows.map((r) => {
        const d = detailsOf(r.metadata);
        const dnsAccount = d.dnsAccountId ? accounts?.find((a) => a.id === d.dnsAccountId) : undefined;
        return (
          <tr key={r.id}>
            <NameCell r={r} sub={d.autoRenew === true ? "auto-renew on" : d.autoRenew === false ? "auto-renew off" : null} />
            <ExpiryCell date={r.expiresAt} />
            <td style={td}>
              <span className="flex flex-col" style={{ lineHeight: 1.35 }}>
                <Muted>{r.hostingProvider}</Muted>
                <AccountLink id={d.registrarAccountId} accounts={accounts} />
              </span>
            </td>
            <td style={td}>
              {dnsAccount ? (
                <span className="flex flex-col" style={{ lineHeight: 1.35 }}>
                  <span>{dnsAccount.hostingProvider ?? "DNS"}</span>
                  <AccountLink id={dnsAccount.id} accounts={accounts} />
                </span>
              ) : (
                <Muted>{r.hostingRegion?.replace(/^DNS on /i, "")}</Muted>
              )}
            </td>
            <td style={td}>
              {d.nameservers?.length ? (
                <span className="mono flex flex-col" style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.4 }}>
                  {d.nameservers.map((ns) => (
                    <span key={ns}>{ns.replace(/\.$/, "")}</span>
                  ))}
                </span>
              ) : (
                <Muted />
              )}
            </td>
            {where && <WhereCell r={r} where={where} mode={whereMode} />}
            <td style={td}>
              <StatusText resource={r} />
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

/* ---- Hosting & cloud ----------------------------------------------------- */

function holdsText(h: AccountHoldings | undefined) {
  if (!h || !h.total) return null;
  const parts = [
    h.registrar ? `${h.registrar} registered` : null,
    h.dns ? `${h.dns} DNS` : null,
    h.hosting ? `${h.hosting} hosted` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

export function AccountsTable({ resources, caption, where, holdings, whereMode, sort }: { resources: CatalogResource[]; caption?: string } & TableContext) {
  const { rows, key, dir } = sortRows(resources, sort, { name: (r) => text(r.displayName), provider: (r) => text(r.hostingProvider), holds: (r) => holdings?.[r.id]?.total ?? 0 }, "provider");
  const H = (label: string, k: string) => <SortHeader label={label} sortKey={k} active={key === k} dir={dir} />;
  return (
    <Table
      minWidth={where ? 980 : 840}
      caption={caption}
      head={
        <>
          {H("Account", "name")}
          {H("Provider", "provider")}
          <th scope="col">Sign-in</th>
          <th scope="col">Plan</th>
          {H("Holds", "holds")}
          {where && <WhereHead mode={whereMode} />}
        </>
      }
    >
      {rows.map((r) => {
        const d = detailsOf(r.metadata);
        return (
          <tr key={r.id}>
            <NameCell r={r} sub={hostOf(r.url) || null} />
            <td style={td}>
              <Muted>{r.hostingProvider}</Muted>
            </td>
            <td style={td}>
              {d.login ? (
                <span className="mono" style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>
                  {d.login}
                </span>
              ) : (
                <Muted />
              )}
            </td>
            <td style={td}>{d.plan ? <span className="chip xs">{d.plan}</span> : <Muted />}</td>
            <td style={td}>
              <Muted>{holdsText(holdings?.[r.id])}</Muted>
            </td>
            {where && <WhereCell r={r} where={where} mode={whereMode} />}
          </tr>
        );
      })}
    </Table>
  );
}

export function ServersTable({ resources, caption, where, accounts, whereMode, sort }: { resources: CatalogResource[]; caption?: string } & TableContext) {
  const accountName = (id: string | undefined) => (id ? accounts?.find((a) => a.id === id)?.displayName : undefined);
  const { rows, key, dir } = sortRows(resources, sort, { name: (r) => text(r.displayName), provider: (r) => text([r.hostingProvider, r.hostingRegion].filter(Boolean).join(" ")), account: (r) => text(accountName(detailsOf(r.metadata).hostingAccountId)) }, "name");
  const H = (label: string, k: string) => <SortHeader label={label} sortKey={k} active={key === k} dir={dir} />;
  return (
    <Table
      minWidth={where ? 1100 : 960}
      caption={caption}
      head={
        <>
          {H("Server", "name")}
          {H("Provider", "provider")}
          <th scope="col">Address</th>
          {H("Account", "account")}
          <th scope="col">OS</th>
          <th scope="col">Cost a month</th>
          {where && <WhereHead mode={whereMode} />}
          <th scope="col">Status</th>
        </>
      }
    >
      {rows.map((r) => {
        const d = detailsOf(r.metadata);
        const monthly = d.cost === undefined ? undefined : d.billingPeriod === "yearly" ? d.cost / 12 : d.cost;
        return (
          <tr key={r.id}>
            <NameCell r={r} sub={d.tags?.join(", ") || null} />
            <td style={td}>
              <span className="flex flex-col" style={{ lineHeight: 1.35 }}>
                <Muted>{r.hostingProvider}</Muted>
                {r.hostingRegion && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{r.hostingRegion}</span>}
              </span>
            </td>
            <td style={td}>
              {d.address ? (
                <span className="mono flex flex-col" style={{ fontSize: 12.5, lineHeight: 1.4 }}>
                  <span>{d.address}</span>
                  {d.sshUser && <span style={{ color: "var(--muted)" }}>ssh {d.sshUser}{d.sshPort && d.sshPort !== 22 ? ` :${d.sshPort}` : ""}</span>}
                </span>
              ) : (
                <Muted />
              )}
            </td>
            <td style={td}>
              <Muted>{d.hostingAccountId ? <AccountLink id={d.hostingAccountId} accounts={accounts} /> : null}</Muted>
            </td>
            <td style={td}>
              <Muted>{d.os}</Muted>
            </td>
            <td style={td} className="whitespace-nowrap">
              <Muted>{monthly === undefined ? null : money(monthly, d.currency)}</Muted>
            </td>
            {where && <WhereCell r={r} where={where} mode={whereMode} />}
            <td style={td}>
              <StatusText resource={r} />
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

/* ---- Apps & services ----------------------------------------------------- */

function dockerFact(r: CatalogResource, key: string): string | undefined {
  const docker = r.metadata?.docker;
  if (!docker || typeof docker !== "object") return undefined;
  const v = (docker as Record<string, unknown>)[key];
  return typeof v === "string" ? v : undefined;
}

function runsOn(r: CatalogResource): string | null {
  const host = dockerFact(r, "host");
  if (host) return host;
  return [r.hostingProvider, r.hostingRegion].filter(Boolean).join(" · ") || null;
}

export function AppsTable({ resources, caption, where, whereMode, sort }: { resources: CatalogResource[]; caption?: string } & TableContext) {
  const cols = where ? 6 : 5;
  const { rows, key, dir } = sortRows(resources, sort, { name: (r) => text(r.displayName), address: (r) => text(hostOf(r.url)), runs: (r) => text(runsOn(r)) }, "name");
  const H = (label: string, k: string) => <SortHeader label={label} sortKey={k} active={key === k} dir={dir} />;
  return (
    <Table
      minWidth={where ? 1000 : 860}
      caption={caption}
      head={
        <>
          {H("Name", "name")}
          {H("Address", "address")}
          <th scope="col">Kind</th>
          {H("Runs on", "runs")}
          {where && <WhereHead mode={whereMode} />}
          <th scope="col">Status</th>
        </>
      }
    >
      {groupByType(rows).map(([type, items]) => [
        <tr key={`g-${type}`} className="grp">
          <th scope="colgroup" colSpan={cols} style={{ padding: "14px 18px 8px", fontSize: 12, fontWeight: 500, color: "var(--faint)", textAlign: "left", border: 0 }}>
            {TYPE_PLURAL[type] ?? type}
          </th>
        </tr>,
        ...items.map((r) => {
          const image = dockerFact(r, "image");
          return (
            <tr key={r.id}>
              <NameCell r={r} sub={image ? image.split("/").pop() : r.description?.slice(0, 80) || null} />
              <td style={td}>
                <ExternalLink url={r.url} />
              </td>
              <td style={td}>{TYPE_LABEL[r.type] ?? r.type}</td>
              <td style={td}>
                <Muted>{runsOn(r)}</Muted>
              </td>
              {where && <WhereCell r={r} where={where} mode={whereMode} />}
              <td style={td}>
                <StatusText resource={r} />
              </td>
            </tr>
          );
        }),
      ])}
    </Table>
  );
}

/* ---- Code and other ------------------------------------------------------ */

export function CodeTable({ resources, caption, where, whereMode, sort }: { resources: CatalogResource[]; caption?: string } & TableContext) {
  const { rows, key, dir } = sortRows(resources, sort, { name: (r) => text(r.displayName) }, "name");
  return (
    <Table
      minWidth={where ? 820 : 680}
      caption={caption}
      head={
        <>
          <SortHeader label="Repository" sortKey="name" active={key === "name"} dir={dir} />
          <th scope="col">Link</th>
          {where && <WhereHead mode={whereMode} />}
          <th scope="col">Status</th>
        </>
      }
    >
      {rows.map((r) => (
        <tr key={r.id}>
          <NameCell r={r} sub={r.description?.slice(0, 90) || null} />
          <td style={td}>
            <ExternalLink url={r.url} />
          </td>
          {where && <WhereCell r={r} where={where} mode={whereMode} />}
          <td style={td}>
            <StatusText resource={r} />
          </td>
        </tr>
      ))}
    </Table>
  );
}

export function OtherTable({ resources, caption, where, whereMode }: { resources: CatalogResource[]; caption?: string } & TableContext) {
  return (
    <Table
      minWidth={where ? 820 : 680}
      caption={caption}
      head={
        <>
          <th scope="col">Name</th>
          <th scope="col">Kind</th>
          {where && <WhereHead mode={whereMode} />}
          <th scope="col">Status</th>
        </>
      }
    >
      {resources.map((r) => (
        <tr key={r.id}>
          <NameCell r={r} sub={resourceSubline(r)} />
          <td style={td}>{TYPE_LABEL[r.type] ?? r.type}</td>
          {where && <WhereCell r={r} where={where} mode={whereMode} />}
          <td style={td}>
            <StatusText resource={r} />
          </td>
        </tr>
      ))}
    </Table>
  );
}

/* ---- Views --------------------------------------------------------------- */

/**
 * Each non-empty category with its own heading and table, in order. With
 * `view`, only that category. `headingLevel` follows the page's outline.
 */
export function ResourceViews({
  resources,
  view,
  label,
  headingLevel = "h2",
  emptyText,
  ...ctx
}: {
  resources: CatalogResource[];
  view?: CategoryKey;
  /** Used in table captions: "Domains of weDevs". */
  label?: string;
  headingLevel?: "h2" | "h3";
  /** Shown when the chosen view has nothing. */
  emptyText?: string;
} & TableContext) {
  const groups = groupByCategory(resources);
  const keys = view ? [view] : CATEGORY_KEYS.filter((k) => groups[k].length);
  const caption = (what: string) => (label ? `${what} of ${label}` : what);
  const sections = keys.flatMap((key) => {
    const items = groups[key];
    if (!items.length) return [];
    const cat = CATEGORIES.find((c) => c.key === key)!;
    let body: React.ReactNode;
    if (key === "domains") body = <DomainsTable resources={items} caption={caption("Domains")} {...ctx} />;
    else if (key === "hosting") {
      const accounts = items.filter((r) => r.type === "account");
      const servers = items.filter((r) => r.type !== "account");
      body = (
        <div className="flex flex-col gap-4">
          {accounts.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <SectionHead as="h3" count={accounts.length} className="sm self-start">
                Cloud accounts
              </SectionHead>
              <AccountsTable resources={accounts} caption={caption("Cloud accounts")} {...ctx} />
            </div>
          )}
          {servers.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <SectionHead as="h3" count={servers.length} className="sm self-start">
                Servers
              </SectionHead>
              <ServersTable resources={servers} caption={caption("Servers")} {...ctx} />
            </div>
          )}
        </div>
      );
    } else if (key === "apps") body = <AppsTable resources={items} caption={caption("Apps and services")} {...ctx} />;
    else if (key === "code") body = <CodeTable resources={items} caption={caption("Repositories")} {...ctx} />;
    else body = <OtherTable resources={items} caption={caption("Other resources")} {...ctx} />;
    return [
      <section key={key} className="flex flex-col gap-3" aria-label={cat.label}>
        <SectionHead as={headingLevel} count={items.length} className="self-start">
          {cat.label}
        </SectionHead>
        {body}
      </section>,
    ];
  });
  if (!sections.length && emptyText) {
    return (
      <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
        {emptyText}
      </p>
    );
  }
  return <div className="flex flex-col gap-7">{sections}</div>;
}
