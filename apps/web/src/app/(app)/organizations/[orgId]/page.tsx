import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClockIcon, CircleDollarSignIcon, ExternalLinkIcon, GlobeIcon, PlugIcon, TrendingUpIcon, UsersIcon } from "lucide-react";
import { CommandError, METRICS, getBusinessOverview, type Kpi } from "@command/core";
import { EditBusinessButton, EnterMetricButton, ManualValues, type MetricChoice } from "@/components/business/business-forms";
import { LineChart } from "@/components/charts/charts";
import { Chip, Crumbs, PageBody, PageHeader, SectionHead, Stat, ago } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { ActivityList, AgendaList } from "@/components/connected/feeds";
import { IssuesWidget, UptimeWidget } from "@/components/health/health-widgets";
import { RangePills, parseRange } from "@/components/home/range-pills";
import { KpiTile } from "@/components/kpi/kpi-tile";
import { EntityLogo } from "@/components/logo";
import { OrgScope } from "@/components/shell/org-scope";
import { PersonalMark } from "@/components/shell/personal-mark";
import { TopBar } from "@/components/shell/top-bar";
import { formatMetric } from "@/lib/format";
import { getShellData } from "@/lib/shell-data";
import { getViewerTimeZone } from "@/lib/viewer-tz";

export const metadata = { title: "Business" };

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function chartFor(kpis: (Kpi | undefined)[]) {
  const shown = kpis.filter((k): k is Kpi => !!k);
  if (!shown.length) return null;
  const unit = shown[0]!.unit;
  const currency = shown[0]!.currency;
  const same = shown.filter((k) => k.unit === unit && k.currency === currency);
  return { labels: same[0]!.series.map((p) => dayLabel(p.day)), series: same.map((k) => ({ label: k.label, values: k.series.map((p) => p.value) })), format: (v: number) => formatMetric(v, unit, currency, { compact: true }) };
}

export default async function BusinessPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ range?: string; product?: string }> }) {
  const [{ orgId }, { range, product }] = await Promise.all([params, searchParams]);
  const days = parseRange(range);
  const { ctx, db } = await getShellData();
  const timeZone = await getViewerTimeZone();
  const o = await getBusinessOverview(db, ctx, { organizationId: orgId, productId: product || undefined, days, timeZone }).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const k = o.kpis;
  const fin = (key: string) => (o.canSeeFinance ? (k[key] ?? null) : null);
  const finReason = o.canSeeFinance ? ("not_connected" as const) : ("restricted" as const);
  const base = `/businesses/${orgId}`;
  const q = (p: Record<string, string | undefined>) => {
    const s = new URLSearchParams(Object.entries({ range: String(days), product, ...p }).filter(([, v]) => v) as [string, string][]);
    return `${base}?${s}`;
  };
  const revenueChart = chartFor([fin("revenue") ?? undefined, fin("net_revenue") ?? undefined, fin("expenses") ?? undefined]);
  const growthChart = chartFor([k.visitors, k.sessions]);
  const customersChart = chartFor([k.customers_new]);
  const metricChoices: MetricChoice[] = METRICS.filter((m) => !m.key.startsWith("ai_") && !m.key.startsWith("agent_") && !["cpu_usage", "memory_usage", "disk_usage", "dns_queries", "dns_blocked", "email_unread", "messages"].includes(m.key)).map((m) => ({ key: m.key, label: m.label, unit: m.unit, sensitive: m.sensitive, category: m.category }));
  const connectHref = `/connections`;
  const failingSources = o.sources.filter((s) => s.status === "failing").length;
  const scopeName = o.product ? o.product.name : o.organization.name;

  return (
    <>
      <OrgScope orgId={o.organization.id} />
      <TopBar>
        <Crumbs items={[{ label: "Businesses", href: "/businesses" }, { label: o.organization.name, href: o.product ? base : undefined }, ...(o.product ? [{ label: o.product.name }] : [])]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={o.products.length || (o.product ? 1 : 0)} label={o.product ? "Product" : "Products"} />
            <Stat value={o.meetings.count} badge={o.meetings.hours ? `${o.meetings.hours} h` : undefined} tone="conn" label="Meetings, 7 days" />
            <Stat value={o.sources.length} badge={failingSources ? `${failingSources} failing` : o.sources.length ? "syncing" : undefined} tone={failingSources ? "bad" : "ok"} label="Sources" />
          </>
        }
      >
        {o.product ? <EntityLogo name={o.product.name} logo={o.product.logo} size={60} shape="rounded" /> : o.organization.personal && !o.organization.logo ? <PersonalMark size={60} /> : <EntityLogo name={o.organization.name} logo={o.organization.logo} size={60} />}
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="disp m-0 truncate" style={{ fontSize: 28, fontWeight: 600, lineHeight: 1.1 }}>{scopeName}</h1>
          <span className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--muted)" }}>
            {o.product ? <span>Product of {o.organization.name}</span> : o.profile.description ? <span className="max-w-[560px] truncate">{o.profile.description}</span> : <span>Business overview</span>}
            {o.profile.stage && <Chip size="xs">{o.profile.stage}</Chip>}
            {o.profile.website && (
              <a className="lnk inline-flex items-center gap-1" href={o.profile.website} target="_blank" rel="noreferrer noopener">
                <GlobeIcon style={{ width: 13, height: 13 }} aria-hidden="true" /> {new URL(o.profile.website).host}
              </a>
            )}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {o.canEditProfile && !o.product && <EditBusinessButton organizationId={o.organization.id} name={o.organization.name} profile={o.profile} />}
          {o.canWriteMetrics && <EnterMetricButton organizationId={o.organization.id} products={o.products.map((p) => ({ id: p.id, name: p.name }))} metrics={metricChoices} currency={o.profile.currency ?? "USD"} canFinance={o.canSeeFinance} defaultProductId={o.product?.id} />}
        </div>
      </PageHeader>

      <PageBody>
        <div className="flex flex-wrap items-center gap-2">
          <RangePills days={days} path={base} params={{ product }} />
          {o.products.length > 0 && (
            <nav aria-label="Product" className="ml-auto flex flex-wrap gap-1.5">
              <Link href={q({ product: undefined })} className={`pill sm ${!o.product ? "solid" : ""}`}>Whole business</Link>
              {o.products.slice(0, 8).map((p) => (
                <Link key={p.id} href={q({ product: p.id })} className="pill sm">{p.name}</Link>
              ))}
            </nav>
          )}
          {o.product && (
            <Link href={q({ product: undefined })} className="pill sm ml-auto">Whole business</Link>
          )}
        </div>

        <section aria-labelledby="fin-h" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="fin-h">Financial</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>
              {o.canSeeFinance ? `Last ${days} days${o.profile.currency ? ` · ${o.profile.currency}` : ""}. Only what sources report; derived numbers say how.` : "Financial numbers are visible to owners, admins and editors."}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <KpiTile label="Revenue" kpi={fin("revenue")} reason={finReason} connectHref={connectHref} icon={<CircleDollarSignIcon className="i" style={{ width: 15, height: 15 }} />} />
            <KpiTile label="MRR" kpi={fin("mrr")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="ARR" kpi={fin("arr")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="Profit" kpi={fin("profit")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="Cash flow" kpi={fin("cash_flow")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="Expenses" kpi={fin("expenses")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="Transactions" kpi={fin("transactions")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="Active subscriptions" kpi={fin("subscriptions_active")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="ARPU" kpi={fin("arpu")} reason={finReason} connectHref={connectHref} />
            <KpiTile label="Lifetime value" kpi={fin("ltv")} reason={finReason} connectHref={connectHref} />
          </div>
          {revenueChart && (
            <div className="hc">
              <h3 className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Money in and out</h3>
              <LineChart labels={revenueChart.labels} series={revenueChart.series} format={revenueChart.format} />
            </div>
          )}
        </section>

        <section aria-labelledby="growth-h" className="flex flex-col gap-4">
          <SectionHead id="growth-h">Growth</SectionHead>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <KpiTile label="Customers" kpi={k.customers_total ?? k.customers_active} connectHref={connectHref} icon={<UsersIcon className="i" style={{ width: 15, height: 15 }} />} />
            <KpiTile label="New customers" kpi={k.customers_new} connectHref={connectHref} />
            <KpiTile label="Churn" kpi={k.churn_rate} connectHref={connectHref} />
            <KpiTile label="Conversion" kpi={k.conversion_rate} connectHref={connectHref} />
            <KpiTile label="Visitors" kpi={k.visitors} connectHref={connectHref} icon={<TrendingUpIcon className="i" style={{ width: 15, height: 15 }} />} />
            <KpiTile label="Page views" kpi={k.pageviews} connectHref={connectHref} />
            <KpiTile label="Leads" kpi={k.leads} connectHref={connectHref} />
            <KpiTile label="Marketing spend" kpi={fin("marketing_spend")} reason={finReason} connectHref={connectHref} />
          </div>
          {(growthChart || customersChart) && (
            <div className="g12">
              {growthChart && (
                <div className="hc" style={{ gridColumn: customersChart ? "span 6" : "span 12" }}>
                  <h3 className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Traffic</h3>
                  <LineChart labels={growthChart.labels} series={growthChart.series} format={growthChart.format} />
                </div>
              )}
              {customersChart && (
                <div className="hc" style={{ gridColumn: growthChart ? "span 6" : "span 12" }}>
                  <h3 className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>New customers</h3>
                  <LineChart labels={customersChart.labels} series={customersChart.series} format={customersChart.format} />
                </div>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="ops-h" className="flex flex-col gap-4">
          <SectionHead id="ops-h">Operations</SectionHead>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <KpiTile label="Open tickets" kpi={k.support_tickets_open} connectHref={connectHref} />
            <KpiTile label="New tickets" kpi={k.support_tickets_new} connectHref={connectHref} />
            <KpiTile label="Deployments" kpi={k.deployments} connectHref={connectHref} />
            <KpiTile label="Merged pull requests" kpi={k.pull_requests_merged} connectHref={connectHref} />
            <KpiTile label="AI cost" kpi={o.canSeeFinance ? o.ai.cost : null} reason={finReason} connectHref="/ai" />
          </div>
          <div className="g12">
            <div style={{ gridColumn: "span 6" }}>
              <UptimeWidget data={o.uptime} />
            </div>
            <div style={{ gridColumn: "span 6" }}>
              <IssuesWidget data={o.issues} />
            </div>
          </div>
        </section>

        {!o.product && (
          <section aria-labelledby="prod-h" className="flex flex-col gap-4">
            <SectionHead id="prod-h" count={o.products.length}>Products</SectionHead>
            {o.products.length ? (
              <div className="card overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th style={{ textAlign: "right" }}>MRR</th>
                      <th style={{ textAlign: "right" }}>Revenue, {days} d</th>
                      <th style={{ textAlign: "right" }}>Visitors, {days} d</th>
                      <th style={{ textAlign: "right" }}>Resources</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.products.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link href={q({ product: p.id })} className="inline-flex items-center gap-2.5 font-medium hover:underline">
                            <EntityLogo name={p.name} logo={p.logo} size={28} shape="rounded" />
                            {p.name}
                          </Link>
                        </td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>{o.canSeeFinance && p.mrr ? formatMetric(p.mrr.value, "currency", p.mrr.currency, { compact: true }) : "–"}</td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>{o.canSeeFinance && p.revenue ? formatMetric(p.revenue.value, "currency", p.revenue.currency, { compact: true }) : "–"}</td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>{p.visitors ? formatMetric(p.visitors.value, "count", null, { compact: true }) : "–"}</td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>
                          <Link href={`/p/${p.id}`} className="hover:underline">{p.resources}</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="card m-0 p-5" style={{ color: "var(--muted)" }}>No products yet. Add them on the organization page, or ask your AI to propose them.</p>
            )}
          </section>
        )}

        <div className="g12">
          <section aria-labelledby="meet-h" className="hc" style={{ gridColumn: "span 6" }}>
            <div className="flex items-center gap-2">
              <CalendarClockIcon className="i" aria-hidden="true" style={{ color: "var(--blue)" }} />
              <h2 id="meet-h" className="disp m-0 flex-1" style={{ fontSize: 19, fontWeight: 500 }}>Meetings, next 7 days</h2>
              <Link className="lnk text-[13px]" href="/calendar">Calendar</Link>
            </div>
            <AgendaList events={o.meetings.upcoming} timeZone={timeZone} empty="No meetings about this business in the next 7 days. Tag meetings, or give a calendar a business, in Calendar." />
          </section>
          <section aria-labelledby="dl-h" className="hc" style={{ gridColumn: "span 6" }}>
            <h2 id="dl-h" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Upcoming deadlines</h2>
            {o.deadlines.length ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {o.deadlines.map((d) => (
                  <li key={`${d.href}-${d.at}`} className="flex items-center gap-3">
                    <Chip tone={d.daysLeft < 0 ? "bad" : d.daysLeft <= 14 ? "warn" : "default"} size="xs">{d.daysLeft < 0 ? `${-d.daysLeft} d ago` : `${d.daysLeft} d`}</Chip>
                    <Link href={d.href} className="min-w-0 flex-1 truncate hover:underline">{d.title}</Link>
                    <span style={{ color: "var(--faint)", fontSize: 12.5 }}>{new Date(d.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>Nothing lapses in the next 60 days.</p>
            )}
          </section>
        </div>

        <div className="g12">
          <section aria-labelledby="act-h" className="hc" style={{ gridColumn: "span 7" }}>
            <h2 id="act-h" className="disp m-0" style={{ fontSize: 19, fontWeight: 500 }}>Activity</h2>
            <ActivityList items={o.activity} />
          </section>
          <section aria-labelledby="src-h" className="hc" style={{ gridColumn: "span 5" }}>
            <div className="flex items-center gap-2">
              <PlugIcon className="i" aria-hidden="true" style={{ color: "var(--blue)" }} />
              <h2 id="src-h" className="disp m-0 flex-1" style={{ fontSize: 19, fontWeight: 500 }}>Sources</h2>
              <Link className="lnk text-[13px]" href="/connections">Connect</Link>
            </div>
            {o.sources.length ? (
              <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                {o.sources.map((s) => (
                  <li key={s.connectionId} className="flex min-w-0 items-center gap-3">
                    <ProviderLogo name={s.provider} size={28} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{s.name}</span>
                      <span className="truncate" style={{ fontSize: 12, color: s.lastError ? "var(--red-tx)" : "var(--faint)" }}>{s.lastError ?? (s.lastSyncAt ? `Synced ${ago(s.lastSyncAt)}` : "Not synced yet")}</span>
                    </span>
                    <span className={`dot ${s.status === "healthy" ? "ok" : s.status === "failing" ? "bad" : s.status === "waiting" ? "warn" : ""}`} aria-label={s.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>
                Nothing reports to this business yet. Connect Stripe for revenue and MRR, Plausible for traffic, GitHub for delivery, or enter values by hand.
              </p>
            )}
            {o.canWriteMetrics && (
              <div className="flex flex-col gap-2 pt-2" style={{ borderTop: "1px solid var(--line)" }}>
                <span className="lbl">Entered by hand</span>
                <ManualValues series={o.manual} />
              </div>
            )}
          </section>
        </div>
        {o.profile.website && (
          <a className="lnk inline-flex items-center gap-1 self-start text-[13px]" href={o.profile.website} target="_blank" rel="noreferrer noopener">
            Open the website <ExternalLinkIcon style={{ width: 13, height: 13 }} aria-hidden="true" />
          </a>
        )}
      </PageBody>
    </>
  );
}
