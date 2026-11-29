/**
 * Stripe: revenue, net revenue, refunds and payments per day (balance
 * transactions), MRR and active subscriptions (computed from active
 * subscriptions' prices), new customers, 30-day churn, and recent payments,
 * customers and subscription changes as activity.
 *
 * Use a restricted key with read access to balance transactions, charges,
 * customers and subscriptions. Days Command fetched completely are written
 * even when they're zero; days it didn't fetch stay unknown.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredActivity, type DiscoveredMetric } from "../connectors";
import { HttpError } from "../safe-fetch";

const API = "https://api.stripe.com/v1";
const DAY = 86_400_000;
// Currencies Stripe counts in whole units (no cents).
const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);

const config = z.object({
  backfillDays: z.coerce.number().int().min(7).max(365).default(90),
});
const secret = z.object({
  apiKey: z
    .string()
    .trim()
    .regex(/^(rk|sk)_(live|test)_[A-Za-z0-9]+$/, "A Stripe secret or restricted key starts with rk_ or sk_"),
});
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

type List<T> = { data: T[]; has_more: boolean };
type BalanceTxn = { id: string; amount: number; fee: number; net: number; currency: string; type: string; created: number; reporting_category?: string };
type Price = { unit_amount: number | null; currency: string; recurring?: { interval: "day" | "week" | "month" | "year"; interval_count: number } | null };
type Subscription = {
  id: string;
  status: string;
  created: number;
  canceled_at?: number | null;
  customer: string | { id: string };
  items: { data: { quantity?: number; price: Price }[] };
  discount?: { coupon?: { percent_off?: number | null } } | null;
};
type Customer = { id: string; created: number; name?: string | null; email?: string | null };
type Charge = { id: string; amount: number; currency: string; created: number; paid: boolean; status: string; description?: string | null; billing_details?: { name?: string | null }; receipt_url?: string | null };

const major = (amount: number, currency: string) => (ZERO_DECIMAL.has(currency.toLowerCase()) ? amount : amount / 100);
const dayOf = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);

async function list<T extends { id: string }>(ctx: Ctx, path: string, params: Record<string, string>, max = 10_000): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  while (out.length < max) {
    const qs = new URLSearchParams({ limit: "100", ...params, ...(after ? { starting_after: after } : {}) });
    let page: List<T>;
    try {
      page = await ctx.http.json<List<T>>({ url: `${API}${path}?${qs}`, headers: { authorization: `Bearer ${ctx.secret.apiKey}` }, signal: ctx.signal });
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) throw new ConnectorError("Stripe rejected the key. Create a restricted key with read access and paste it again");
      if (e instanceof HttpError && e.status === 403) throw new ConnectorError(`The Stripe key can't read ${path.slice(1)}. Give the restricted key read access to it`);
      throw e;
    }
    out.push(...page.data);
    if (!page.has_more || !page.data.length) break;
    after = page.data[page.data.length - 1]!.id;
  }
  return out;
}

/** Monthly amount of one subscription, in major units, after a percentage discount. */
export function monthlyAmount(sub: Pick<Subscription, "items" | "discount">): { currency: string; amount: number } | null {
  let currency: string | null = null;
  let total = 0;
  for (const item of sub.items.data) {
    const p = item.price;
    if (!p.recurring || p.unit_amount === null) continue;
    currency ??= p.currency;
    if (p.currency !== currency) continue;
    const perInterval = major(p.unit_amount, p.currency) * (item.quantity ?? 1);
    const count = Math.max(1, p.recurring.interval_count || 1);
    const perMonth = p.recurring.interval === "month" ? perInterval / count : p.recurring.interval === "year" ? perInterval / 12 / count : p.recurring.interval === "week" ? (perInterval * 52) / 12 / count : (perInterval * 365) / 12 / count;
    total += perMonth;
  }
  if (!currency) return null;
  const pct = sub.discount?.coupon?.percent_off ?? 0;
  return { currency: currency.toUpperCase(), amount: total * (1 - pct / 100) };
}

export const stripe: ConnectorDefinition<Config, Secret> = {
  provider: "stripe",
  displayName: "Stripe",
  description: "Revenue, MRR, subscriptions, new customers, churn and recent payments.",
  category: "business",
  logo: "stripe",
  docsUrl: "https://docs.stripe.com/keys#limit-access",
  auth: { kind: "api_key" },
  configFields: [{ key: "backfillDays", label: "Days of history on the first sync", kind: "number", placeholder: "90" }],
  credentialFields: [{ key: "apiKey", label: "Restricted key", kind: "secret", required: true, placeholder: "rk_live_…", help: "Stripe → Developers → API keys → Create restricted key, with read access only." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["metrics", "activity"],
  requiredPermissions: ["Balance transactions: Read", "Charges: Read", "Customers: Read", "Subscriptions: Read"],
  minSyncIntervalSeconds: 900,
  appUrl: () => "https://dashboard.stripe.com/",
  async validate(ctx) {
    await list<BalanceTxn>(ctx, "/balance_transactions", { limit: "1" }, 1);
    return { ok: true, detail: "Key accepted" };
  },
  async sync(ctx) {
    const today = ctx.now.toISOString().slice(0, 10);
    const backfillStart = new Date(Date.parse(`${today}T00:00:00Z`) - (ctx.config.backfillDays - 1) * DAY);
    // After the first sync, re-read the last three days fully: late refunds and fees land there.
    const since = ctx.lastSyncAt ? new Date(Math.max(backfillStart.getTime(), Date.parse(`${ctx.lastSyncAt.toISOString().slice(0, 10)}T00:00:00Z`) - 2 * DAY)) : backfillStart;
    const sinceUnix = Math.floor(since.getTime() / 1000);

    const txns = await list<BalanceTxn>(ctx, "/balance_transactions", { "created[gte]": String(sinceUnix) }, 50_000);
    const days: string[] = [];
    for (let t = since.getTime(); t <= Date.parse(`${today}T00:00:00Z`); t += DAY) days.push(new Date(t).toISOString().slice(0, 10));
    const currencies = new Set(txns.map((t) => t.currency.toUpperCase()));
    if (!currencies.size) currencies.add("USD");
    const metrics: DiscoveredMetric[] = [];
    for (const currency of currencies) {
      const sums = { revenue: new Map<string, number>(), net_revenue: new Map<string, number>(), refunds: new Map<string, number>(), transactions: new Map<string, number>() };
      for (const d of days) for (const m of Object.values(sums)) m.set(d, 0);
      for (const t of txns.filter((x) => x.currency.toUpperCase() === currency)) {
        const d = dayOf(t.created);
        if (!sums.revenue.has(d)) continue;
        const add = (m: Map<string, number>, v: number) => m.set(d, (m.get(d) ?? 0) + v);
        if (t.type === "charge" || t.type === "payment") {
          add(sums.revenue, major(t.amount, currency));
          add(sums.transactions, 1);
        }
        if (t.type === "refund" || t.type === "payment_refund") add(sums.refunds, major(-t.amount, currency));
        if (["charge", "payment", "refund", "payment_refund", "adjustment", "dispute"].includes(t.type)) add(sums.net_revenue, major(t.net, currency));
      }
      for (const [key, values] of Object.entries(sums)) {
        metrics.push({ key, currency: key === "transactions" ? undefined : currency, points: [...values].map(([day, value]) => ({ day, value })) });
      }
    }

    // MRR and subscriptions: a level, recorded for today.
    const active = await list<Subscription>(ctx, "/subscriptions", { status: "active" }, 20_000);
    const mrr = new Map<string, number>();
    const activeCustomers = new Set<string>();
    for (const s of active) {
      const m = monthlyAmount(s);
      if (m) mrr.set(m.currency, (mrr.get(m.currency) ?? 0) + m.amount);
      activeCustomers.add(typeof s.customer === "string" ? s.customer : s.customer.id);
    }
    for (const [currency, value] of mrr) metrics.push({ key: "mrr", currency, points: [{ day: today, value: Math.round(value * 100) / 100 }] });
    if (!mrr.size) metrics.push({ key: "mrr", currency: [...currencies][0], points: [{ day: today, value: 0 }] });
    metrics.push({ key: "subscriptions_active", points: [{ day: today, value: active.length }] });
    metrics.push({ key: "customers_active", points: [{ day: today, value: activeCustomers.size }] });

    // Churn over 30 days: canceled ÷ (active now − started since + canceled since).
    const thirty = Math.floor((ctx.now.getTime() - 30 * DAY) / 1000);
    const canceled = (await list<Subscription>(ctx, "/subscriptions", { status: "canceled" }, 5000)).filter((s) => (s.canceled_at ?? 0) >= thirty);
    const startedSince = active.filter((s) => s.created >= thirty).length;
    const base = active.length - startedSince + canceled.length;
    if (base > 0) metrics.push({ key: "churn_rate", points: [{ day: today, value: Math.round((canceled.length / base) * 10_000) / 100 }] });

    // New customers per day, over the days fetched.
    const customers = await list<Customer>(ctx, "/customers", { "created[gte]": String(sinceUnix) }, 20_000);
    const newPerDay = new Map(days.map((d) => [d, 0]));
    for (const c of customers) {
      const d = dayOf(c.created);
      if (newPerDay.has(d)) newPerDay.set(d, newPerDay.get(d)! + 1);
    }
    metrics.push({ key: "customers_new", points: [...newPerDay].map(([day, value]) => ({ day, value })) });

    // Activity: the latest payments, new customers and subscription changes.
    const charges = await list<Charge>(ctx, "/charges", { "created[gte]": String(Math.floor((ctx.now.getTime() - 14 * DAY) / 1000)) }, 100);
    const activity: DiscoveredActivity[] = [
      ...charges
        .filter((c) => c.paid && c.status === "succeeded")
        .map((c) => ({
          externalId: `charge:${c.id}`,
          kind: "transaction",
          title: c.billing_details?.name ? `Payment from ${c.billing_details.name}` : c.description || "Payment",
          amount: major(c.amount, c.currency),
          currency: c.currency.toUpperCase(),
          occurredAt: new Date(c.created * 1000),
          url: `https://dashboard.stripe.com/payments/${c.id}`,
        })),
      ...customers.slice(0, 50).map((c) => ({
        externalId: `customer:${c.id}`,
        kind: "customer",
        title: c.name || c.email || "New customer",
        occurredAt: new Date(c.created * 1000),
        url: `https://dashboard.stripe.com/customers/${c.id}`,
      })),
      ...active
        .filter((s) => s.created >= thirty)
        .slice(0, 50)
        .map((s) => {
          const m = monthlyAmount(s);
          return { externalId: `sub-start:${s.id}`, kind: "subscription_started", title: "New subscription", amount: m?.amount, currency: m?.currency, occurredAt: new Date(s.created * 1000), url: `https://dashboard.stripe.com/subscriptions/${s.id}` };
        }),
      ...canceled.slice(0, 50).map((s) => {
        const m = monthlyAmount(s);
        return { externalId: `sub-cancel:${s.id}`, kind: "subscription_canceled", title: "Subscription canceled", amount: m?.amount, currency: m?.currency, occurredAt: new Date((s.canceled_at ?? s.created) * 1000), url: `https://dashboard.stripe.com/subscriptions/${s.id}` };
      }),
    ];
    return {
      metrics,
      activity,
      state: { currencies: [...currencies], subscriptions: active.length, fetchedFrom: since.toISOString().slice(0, 10), mode: ctx.secret.apiKey.includes("_test_") ? "test" : "live" },
    };
  },
};
