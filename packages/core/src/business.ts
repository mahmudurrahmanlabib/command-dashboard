/**
 * Businesses: every organization can be run as a business, with a profile
 * (currency, website, stage) and an overview built from what's connected:
 * financial, growth and operational metrics, products and their health,
 * deadlines, meetings about it, and recent activity.
 *
 * Organizations already are the businesses and ventures (ADR-0002), and
 * products sit under them, so a business dashboard and a product dashboard
 * are the same read model at two scopes. Nothing is computed from nothing:
 * a KPI without a source is null, and the page says what to connect.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { getConnector } from "./connector-registry";
import { CommandError, forbidden, notFound } from "./errors";
import { getOrgHealthRollup } from "./home";
import { getMetricKpis, type Kpi } from "./metrics";
import { listOrganizations } from "./orgs";
import { visibleConnectionCondition } from "./overview";
import { isValidTimeZone } from "./tz";

/* Profile ---------------------------------------------------------------------- */

export const BUSINESS_STAGES = ["idea", "building", "launched", "growing", "mature", "paused"] as const;

export const businessProfileSchema = z.object({
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, e.g. USD")
    .optional(),
  website: z
    .string()
    .trim()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "Use an http(s) address")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  description: z.string().trim().max(500).optional(),
  stage: z.enum(BUSINESS_STAGES).optional(),
  timeZone: z
    .string()
    .trim()
    .optional()
    .refine((tz) => !tz || isValidTimeZone(tz), "Unknown time zone"),
  /** Show it among Businesses. Teams that aren't businesses can opt out. */
  listed: z.boolean().optional(),
});
export type BusinessProfile = z.output<typeof businessProfileSchema>;

function readProfile(raw: unknown): BusinessProfile {
  const parsed = businessProfileSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

export async function getBusinessProfile(db: Tx, ctx: AuthContext, organizationId: string): Promise<BusinessProfile> {
  if (!ctx.can("org:read", organizationId)) throw notFound("Organization");
  const [row] = await db.select({ business: schema.organizationSettings.business }).from(schema.organizationSettings).where(eq(schema.organizationSettings.organizationId, organizationId));
  return readProfile(row?.business);
}

/** Owners and admins set the business profile, in Command only. */
export async function updateBusinessProfile(db: Tx, ctx: AuthContext, organizationId: string, input: z.input<typeof businessProfileSchema>) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't change organization settings");
  ctx.assert("org:update", organizationId);
  const data = businessProfileSchema.parse(input);
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== ""));
  await db
    .insert(schema.organizationSettings)
    .values({ organizationId, business: clean })
    .onConflictDoUpdate({ target: schema.organizationSettings.organizationId, set: { business: clean, updatedAt: new Date() } });
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId,
    action: "business.profile_updated",
    targetType: "organization",
    targetId: organizationId,
    result: "success",
    details: { fields: Object.keys(clean) },
  });
}

/* KPIs, with derived ones ------------------------------------------------------- */

export const FINANCIAL_KEYS = ["revenue", "net_revenue", "mrr", "expenses", "cash_flow", "refunds", "transactions", "subscriptions_active", "marketing_spend"] as const;
export const GROWTH_KEYS = ["customers_total", "customers_active", "customers_new", "churn_rate", "conversion_rate", "visitors", "pageviews", "sessions", "leads"] as const;
export const OPERATIONAL_KEYS = ["support_tickets_open", "support_tickets_new", "deployments", "pull_requests_merged", "issues_open"] as const;

function scaleKpi(k: Kpi, factor: number, key: string, label: string, derived: string): Kpi {
  return {
    ...k,
    key,
    label,
    value: k.value * factor,
    previous: k.previous === null ? null : k.previous * factor,
    series: k.series.map((p) => ({ day: p.day, value: p.value === null ? null : p.value * factor })),
    derived,
  };
}

function combineKpis(a: Kpi, b: Kpi, op: (x: number, y: number) => number, key: string, label: string, derived: string, higherIsBetter = true): Kpi | null {
  if (a.currency !== b.currency) return null;
  const series = a.series.map((p, i) => {
    const q = b.series[i]?.value ?? null;
    return { day: p.day, value: p.value === null && q === null ? null : op(p.value ?? 0, q ?? 0) };
  });
  const value = op(a.value, b.value);
  const previous = a.previous !== null && b.previous !== null ? op(a.previous, b.previous) : null;
  return {
    key,
    label,
    unit: a.unit,
    currency: a.currency,
    value,
    previous,
    deltaPct: previous !== null && previous !== 0 ? ((value - previous) / Math.abs(previous)) * 100 : null,
    series,
    asOf: [a.asOf, b.asOf].filter(Boolean).sort().pop() ?? null,
    higherIsBetter,
    sources: [...a.sources, ...b.sources.filter((s) => !a.sources.some((x) => x.connectionId === s.connectionId))],
    derived,
  };
}

/** ARR, profit, cash flow, ARPU and LTV from what's reported, each saying how it was derived. */
export function deriveKpis(k: Record<string, Kpi>): Record<string, Kpi> {
  const out: Record<string, Kpi> = { ...k };
  if (k.mrr) out.arr = scaleKpi(k.mrr, 12, "arr", "ARR", "MRR × 12");
  if (k.revenue && k.expenses) {
    const profit = combineKpis(k.revenue, k.expenses, (x, y) => x - y, "profit", "Profit", "Revenue − expenses");
    if (profit) out.profit = profit;
  }
  if (!k.cash_flow && k.expenses && (k.net_revenue ?? k.revenue)) {
    const cash = combineKpis((k.net_revenue ?? k.revenue)!, k.expenses, (x, y) => x - y, "cash_flow", "Cash flow", `${k.net_revenue ? "Net revenue" : "Revenue"} − expenses`);
    if (cash) out.cash_flow = cash;
  }
  const customers = k.customers_active ?? k.subscriptions_active;
  if (k.mrr && customers && customers.value > 0) {
    const arpu = k.mrr.value / customers.value;
    out.arpu = {
      ...k.mrr,
      key: "arpu",
      label: "ARPU",
      value: arpu,
      previous: k.mrr.previous !== null && customers.previous ? k.mrr.previous / customers.previous : null,
      deltaPct: null,
      series: k.mrr.series.map((p, i) => ({ day: p.day, value: p.value !== null && customers.series[i]?.value ? p.value / customers.series[i]!.value! : null })),
      derived: `MRR ÷ ${k.customers_active ? "active customers" : "active subscriptions"}`,
    };
    if (k.churn_rate && k.churn_rate.value > 0) {
      out.ltv = { ...out.arpu, key: "ltv", label: "Customer lifetime value", value: arpu / (k.churn_rate.value / 100), previous: null, deltaPct: null, series: [], derived: "ARPU ÷ monthly churn" };
    }
  }
  return out;
}

/* Businesses list ----------------------------------------------------------------- */

export type BusinessCard = {
  id: string;
  name: string;
  logo: string | null;
  personal: boolean;
  role: string;
  profile: BusinessProfile;
  products: number;
  resources: number;
  kpis: { revenue: Kpi | null; mrr: Kpi | null; customers: Kpi | null; visitors: Kpi | null };
  canSeeFinance: boolean;
  health: { uptimePct: number | null; openIssues: number; critical: number };
  sources: number;
  failingSources: number;
};

/** Every organization the viewer can see, as cards for the Organizations page: the same counts as each organization's own page. */
export async function listBusinesses(db: Tx, ctx: AuthContext, opts: { days?: number } = {}): Promise<BusinessCard[]> {
  const days = opts.days ?? 30;
  const orgs = await listOrganizations(db, ctx);
  if (!orgs.length) return [];
  const orgIds = orgs.map((o) => o.id);
  const [settings, products, resources, rollup, conns] = await Promise.all([
    db.select({ organizationId: schema.organizationSettings.organizationId, business: schema.organizationSettings.business }).from(schema.organizationSettings).where(inArray(schema.organizationSettings.organizationId, orgIds)),
    db.select({ organizationId: schema.product.organizationId, n: sql<number>`count(*)::int` }).from(schema.product).where(inArray(schema.product.organizationId, ctx.orgIdsWith("resource:read").length ? ctx.orgIdsWith("resource:read") : ["__none__"])).groupBy(schema.product.organizationId),
    db.select({ organizationId: schema.resource.organizationId, n: sql<number>`count(*)::int` }).from(schema.resource).where(and(visibleResourceCondition(ctx), isNotNull(schema.resource.organizationId))).groupBy(schema.resource.organizationId),
    getOrgHealthRollup(db, ctx, { days }),
    db.select({ owner: schema.connection.ownerOrganizationId, provider: schema.connection.provider, lastError: schema.connection.lastError, enabled: schema.connection.enabled }).from(schema.connection).where(visibleConnectionCondition(ctx)),
  ]);
  const cards: BusinessCard[] = [];
  for (const o of orgs) {
    const profile = readProfile(settings.find((s) => s.organizationId === o.id)?.business);
    const kpis = await getMetricKpis(db, ctx, { organizationId: o.id }, { keys: ["revenue", "mrr", "customers_total", "customers_active", "visitors"], days, currency: profile.currency });
    const owned = conns.filter((c) => c.owner === o.id && c.enabled && getConnector(c.provider)?.capabilities.some((cap) => cap === "metrics" || cap === "activity"));
    cards.push({
      id: o.id,
      name: o.name,
      logo: o.logo,
      personal: o.personal,
      role: o.role,
      profile,
      products: products.find((p) => p.organizationId === o.id)?.n ?? 0,
      resources: resources.find((r) => r.organizationId === o.id)?.n ?? 0,
      kpis: { revenue: kpis.revenue ?? null, mrr: kpis.mrr ?? null, customers: kpis.customers_total ?? kpis.customers_active ?? null, visitors: kpis.visitors ?? null },
      canSeeFinance: ctx.can("finance:read", o.id),
      health: rollup[o.id] ?? { uptimePct: null, openIssues: 0, critical: 0 },
      sources: owned.length,
      failingSources: owned.filter((c) => c.lastError).length,
    });
  }
  return cards;
}

export function assertBusinessScope(ctx: AuthContext, organizationId: string) {
  if (!ctx.can("resource:read", organizationId)) throw new CommandError("not_found", "Organization not found");
}
