import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, ArrowUpRightIcon, CheckIcon, FilterIcon, LayoutDashboardIcon, PackageIcon } from "lucide-react";
import {
  CommandError,
  getDomainExpiry,
  getHosting,
  getIssues,
  getMonthlyCost,
  getProduct,
  getProductOverview,
  getUptime,
  type ActivityItem,
  type CatalogResource,
} from "@command/core";
import { Crumbs, NotchArrow, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { SideCard, Timeline, day, plural, shortName, when, type TimelineEntry } from "@/components/catalog/catalog-bits";
import { AddResourceButton } from "@/components/catalog/catalog-dialogs";
import { ProductHealth } from "@/components/catalog/product-health";
import { ResourceTable } from "@/components/catalog/resource-table";
import { EntityLogo } from "@/components/logo";
import { LogoButton } from "@/components/logo-editor";
import { TYPE_LABEL, hostOf, safeHref } from "@/components/resource-bits";
import { Breakable, TYPE_ORDER, TYPE_PLURAL, conditionText, factLabel, money, providerName } from "@/components/catalog/resource-facts";
import { OrgScope } from "@/components/shell/org-scope";
import { ProductTabs } from "@/components/shell/product-tabs";
import { TopBar } from "@/components/shell/top-bar";
import { iconSearchEnabled } from "@/lib/icon-search";
import { getShellData } from "@/lib/shell-data";

export async function generateMetadata({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  const { ctx, db } = await getShellData();
  try {
    const { product } = await getProduct(db, ctx, productId);
    return { title: product.name };
  } catch {
    return { title: "Product" };
  }
}

/** Openable resources first: apps and links, then services, containers and domains. */
function openable(resources: CatalogResource[]) {
  return resources
    .filter((r) => r.status === "active" && safeHref(r.url) && r.type !== "repository" && r.type !== "monitor")
    .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type));
}

function openLabel(r: CatalogResource, productName: string) {
  if (r.type === "domain") return "Website";
  return shortName(r.displayName, productName);
}

/** A product's Resources and health tab: everything that belongs to it. */
export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  const { ctx, db } = await getShellData();
  const data = await getProductOverview(db, ctx, productId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const scope = { productId };
  const [uptime, issues, expiry, hosting, cost] = await Promise.all([
    getUptime(db, ctx, scope, { days: 30 }),
    getIssues(db, ctx, scope, { days: 7 }),
    getDomainExpiry(db, ctx, scope),
    getHosting(db, ctx, scope),
    getMonthlyCost(db, ctx, scope),
  ]);

  const { product, organization: org, resources, rules, applied } = data;
  const open = openable(resources);
  const primary = open.find((r) => r.type === "application" || r.type === "website" || r.type === "url");
  const missing = resources.filter((r) => r.status === "missing").length;

  return (
    <>
      <OrgScope orgId={org.id} />
      <TopBar>
        <Crumbs items={[{ label: org.name, href: `/o/${org.id}` }, { label: "Products", href: `/products?org=${org.id}` }, { label: product.name, href: `/p/${product.id}` }, { label: "Resources and health" }]} />
      </TopBar>

      <PageHeader
        stats={
          <>
            <Stat value={resources.length} badge={data.joinedToday ? `+${data.joinedToday} today` : "±0"} tone={data.joinedToday ? "ok" : "default"} label={resources.length === 1 ? "Resource" : "Resources"} />
            <Stat value={rules.length} badge={rules.length ? "every sync" : "none yet"} tone={rules.length ? "rule" : "default"} label={rules.length === 1 ? "Rule" : "Rules"} />
            <Stat value={missing} badge={missing ? "check" : "all active"} tone={missing ? "bad" : "ok"} label="Missing" />
            {cost.totals[0] && (
              <Stat
                value={money(cost.totals[0].amount, cost.totals[0].currency)}
                badge={cost.totals.length > 1 ? `+${cost.totals.length - 1} other currenc${cost.totals.length === 2 ? "y" : "ies"}` : `${cost.resources} with a cost`}
                label="Per month"
              />
            )}
          </>
        }
      >
        <Link className="cbtn" href={`/products?org=${org.id}`} aria-label={`Back to ${org.name}'s products`}>
          <ArrowLeftIcon className="i" aria-hidden="true" />
        </Link>
        <LogoButton target={{ kind: "product", id: product.id }} name={product.name} logo={product.logo} canEdit={data.canOrganize} iconSearch={iconSearchEnabled()} size={56} />
        <PageTitle className="min-w-0">{product.name}</PageTitle>
        {primary && (
          <a className="pill solid" href={safeHref(primary.url)} target="_blank" rel="noopener noreferrer">
            Open {openLabel(primary, product.name).toLowerCase() === product.name.toLowerCase() ? "app" : openLabel(primary, product.name).toLowerCase()}
            <ArrowUpRightIcon className="i" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </PageHeader>

      <PageBody className="gap-[28px]">
        <ProductTabs productId={product.id} active="resources" />
        {product.description && (
          <p className="m-0 max-w-3xl" style={{ color: "var(--muted)", marginTop: -8 }}>
            {product.description}
          </p>
        )}

        {applied && <AppliedBanner applied={applied} productName={product.name} />}

        {open.length > 0 && (
          <section aria-labelledby="open-h" className="flex flex-col gap-4">
            <SectionHead id="open-h" count={open.length} className="self-start">
              Open
            </SectionHead>
            <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              {open.map((r) => (
                <a key={r.id} className="nc flex flex-col" href={safeHref(r.url)} target="_blank" rel="noopener noreferrer" style={{ padding: 18, gap: 22, minHeight: 148 }}>
                  <NotchArrow />
                  {r.provider ? (
                    <ProviderLogo name={r.provider} size={44} shape="rounded" />
                  ) : (
                    <EntityLogo name={product.name} logo={product.logo} size={44} shape="rounded" />
                  )}
                  <span className="mt-auto flex min-w-0 flex-col gap-0.5">
                    <span className="disp truncate" style={{ fontSize: 19, fontWeight: 500 }}>
                      {openLabel(r, product.name)}
                    </span>
                    <span className="mono truncate" style={{ color: "var(--faint)" }}>
                      {hostOf(r.url)}
                    </span>
                  </span>
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="health-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="health-h">Health</SectionHead>
            <span style={{ color: "var(--muted)", fontSize: 13 }}>{product.name} only · last 30 days</span>
          </div>
          <ProductHealth uptime={uptime} issues={issues} expiry={expiry} hosting={hosting} />
        </section>

        <div className="flex flex-wrap items-start gap-5">
          <section aria-labelledby="res-h" className="flex min-w-0 flex-col gap-4" style={{ flex: "999 1 600px" }}>
            <div className="flex flex-wrap items-center gap-2.5">
              <SectionHead id="res-h" count={resources.length}>
                Resources
              </SectionHead>
              {data.canOrganize && <AddResourceButton organizationId={org.id} productId={product.id} productName={product.name} />}
            </div>
            {resources.length ? (
              <ResourceTable resources={resources} caption={`Resources in ${product.name}`} />
            ) : (
              <div className="card flex flex-col items-start gap-3" style={{ padding: 22 }}>
                <span className="tile" style={{ background: "var(--card2)", color: "var(--muted)" }} aria-hidden="true">
                  <PackageIcon />
                </span>
                <p className="m-0" style={{ color: "var(--muted)" }}>
                  Nothing belongs to {product.name} yet. Place resources from{" "}
                  <Link className="lnk" href="/inbox">
                    Unassigned
                  </Link>
                  , add one by hand, or let a rule bring them in on the next sync.
                </p>
              </div>
            )}
          </section>

          <aside aria-label="About this product" className="flex min-w-0 flex-col gap-[18px]" style={{ flex: "1 1 300px" }}>
            <SideCard title="Keeps itself organized" id="rules-h">
              {rules.map((rule) => (
                <div key={rule.id} className="flex flex-col gap-2" style={{ padding: 14, borderRadius: 16, background: "var(--violet-soft)" }}>
                  <span className="flex items-center gap-2" style={{ color: "var(--violet-tx)", fontWeight: 600, fontSize: 13 }}>
                    <FilterIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" />
                    {rule.enabled ? "Rule" : "Rule · paused"}
                    {rule.provider && (
                      <span className="ml-auto">
                        <ProviderLogo name={rule.provider} size={22} label={providerName(rule.provider)} />
                      </span>
                    )}
                  </span>
                  <span className="mono" style={{ color: "var(--text)", overflowWrap: "anywhere" }}>
                    <Breakable text={rule.match?.conditions.length ? rule.match.conditions.map((c) => conditionText(c)).join(" and ") : rule.name} />
                    {rule.match?.resourceType ? ` · ${TYPE_PLURAL[rule.match.resourceType]?.toLowerCase()} only` : ""}
                  </span>
                  <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                    {[
                      `Matches ${rule.placed}`,
                      `runs on every ${rule.provider ? providerName(rule.provider) + " " : ""}sync`,
                      rule.author
                        ? `by ${rule.author}${rule.changeSetId ? `, approved by ${rule.approvedByYou ? "you" : rule.approvedBy ?? "a reviewer"}` : ""}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              ))}
              <p className="m-0" style={{ fontSize: 13, color: "var(--muted)" }}>
                {rules.length === 1 && rules[0]!.match?.conditions[0] ? (
                  <>
                    New {rules[0]!.match.resourceType ? TYPE_PLURAL[rules[0]!.match.resourceType]!.toLowerCase() : "resources"} where {factLabel(rules[0]!.match.conditions[0].fact, { full: true })} is{" "}
                    <span className="mono">{String(rules[0]!.match.conditions[0].value)}</span> land here without asking. Anything else waits in Unassigned.
                  </>
                ) : rules.length > 1 ? (
                  "New resources that match these rules land here without asking. Anything else waits in Unassigned."
                ) : (
                  "No rule places anything here yet. New resources wait in Unassigned until someone places them, or a rule does."
                )}
              </p>
              <Link className="lnk self-start" href="/rules" style={{ fontSize: 13 }}>
                Manage rules
              </Link>
            </SideCard>

            <SideCard title="On dashboards" gap={12}>
              {data.dashboards.length ? (
                data.dashboards.map((d) => (
                  <Link key={d.id} href={`/d/${d.id}`} className="nav">
                    <LayoutDashboardIcon aria-hidden="true" />
                    <span className="truncate">{d.title}</span>
                  </Link>
                ))
              ) : (
                <p className="m-0" style={{ fontSize: 13, color: "var(--muted)" }}>
                  Not on a dashboard yet.
                </p>
              )}
            </SideCard>

            <SideCard title="Activity">
              <Timeline items={data.activity.map((a, i) => activityEntry(a, i))} />
            </SideCard>
          </aside>
        </div>
      </PageBody>
    </>
  );
}

function AppliedBanner({ applied, productName }: { applied: NonNullable<Awaited<ReturnType<typeof getProductOverview>>["applied"]>; productName: string }) {
  const rule = applied.newRules[0];
  const parts: React.ReactNode[] = [];
  if (applied.joined) parts.push(`${plural(applied.joined, "resource")} joined ${productName}`);
  if (rule)
    parts.push(
      <span key="rule">
        a new rule will place future{" "}
        {rule.condition ? (
          <span className="mono">{Array.isArray(rule.condition.value) ? rule.condition.value.join(", ") : rule.condition.value}</span>
        ) : (
          "matching"
        )}{" "}
        {rule.resourceType ? TYPE_PLURAL[rule.resourceType]!.toLowerCase() : "resources"} here on every sync
      </span>,
    );
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3.5"
      style={{ padding: "16px 20px", border: "1px solid var(--green-line)", background: "var(--card)", borderRadius: 22, boxShadow: "0 0 32px -10px var(--green-glow)" }}
    >
      <span className="grid shrink-0 place-items-center rounded-full" style={{ width: 40, height: 40, background: "var(--green-soft)", color: "var(--green-tx)" }} aria-hidden="true">
        <CheckIcon className="i" />
      </span>
      <p className="m-0 min-w-0" style={{ flex: "1 1 380px" }}>
        <strong style={{ color: "var(--green-tx)", fontWeight: 600 }}>
          Applied {plural(applied.changes, "change")}
          {applied.assistant ? ` from ${applied.assistant}` : ""} at {when(applied.at)}.
        </strong>{" "}
        {parts.length ? (
          <>
            {parts.map((p, i) => (
              <span key={i}>
                {i > 0 ? ", and " : ""}
                {p}
              </span>
            ))}
            .
          </>
        ) : null}
      </p>
      <Link className="lnk" href={`/inbox/${applied.changeSetId}`}>
        View change set
      </Link>
    </div>
  );
}

function foundText(found: { type: string; count: number }[]) {
  return found.map((f) => `${f.count} ${(f.count === 1 ? TYPE_LABEL[f.type] : TYPE_PLURAL[f.type])?.toLowerCase() ?? f.type}`).join(", ");
}

function activityEntry(a: ActivityItem, i: number): TimelineEntry {
  const key = `${a.kind}-${i}`;
  const csLink = (id: string) => (
    <Link className="lnk mono" href={`/inbox/${id}`} style={{ fontSize: 12 }}>
      {id}
    </Link>
  );
  switch (a.kind) {
    case "approved":
      return {
        key,
        icon: { kind: "tone", tone: "green", icon: <CheckIcon /> },
        title: `${a.byYou ? "You" : a.by ?? "A reviewer"} approved ${a.assistant ? `${a.assistant}’s` : "a"} change set`,
        sub: (
          <>
            {when(a.at)} · {csLink(a.changeSetId)}
          </>
        ),
      };
    case "proposed":
      return {
        key,
        icon: a.assistant ? { kind: "provider", name: a.assistant } : { kind: "initials", name: null },
        title: `${a.assistant ?? "Someone"} proposed ${plural(a.changes, "change")}`,
        sub:
          a.status === "pending" ? (
            <>
              {when(a.at)} · {a.via === "mcp" ? "over MCP" : "in Command"} ·{" "}
              <Link className="lnk" href={`/inbox/${a.changeSetId}`} style={{ fontSize: 12.5 }}>
                waiting for review
              </Link>
            </>
          ) : (
            `${when(a.at)} · ${a.via === "mcp" ? "over MCP" : "in Command"}${a.status === "rejected" ? " · rejected" : ""}`
          ),
      };
    case "sync":
      return {
        key,
        icon: { kind: "provider", name: a.provider },
        title: `${providerName(a.provider)} sync found ${foundText(a.found)}`,
        sub: `${when(a.at)} · ${a.detail ?? a.connectionName}`,
      };
    case "created":
      return { key, icon: { kind: "initials", name: a.by }, title: a.by ? `${a.by} created ${a.name}` : `${a.name} was created`, sub: day(a.at) };
    case "added":
      return { key, icon: { kind: "initials", name: a.by }, title: `${a.by ?? "Someone"} added ${a.resourceName}`, sub: when(a.at) };
    case "moved":
      return { key, icon: { kind: "initials", name: a.by }, title: `${a.by ?? "Someone"} moved ${a.resourceName} here`, sub: when(a.at) };
    case "rule-placed":
      return {
        key,
        icon: { kind: "tone", tone: "violet", icon: <FilterIcon /> },
        title: `A rule placed ${a.resourceName} here`,
        sub: [when(a.at), a.ruleName].filter(Boolean).join(" · "),
      };
    case "logo":
      return { key, icon: { kind: "initials", name: a.by }, title: `${a.by ?? "Someone"} ${a.removed ? "removed the logo" : "changed the logo"}`, sub: day(a.at) };
  }
}
