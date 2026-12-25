/**
 * Widget registry (PRD 7.7). Every widget declares its config schema,
 * resource requirements, size constraints and a description that AI clients
 * read through `get_widget_types`. Widgets never execute arbitrary HTML or
 * code. Markdown renders as escaped text.
 */
import { z } from "zod";

/**
 * The numbers a KPI widget can show, in display order. `flow` numbers add up
 * over the period (shown with "N d"); `financial` ones need finance:read.
 * ARR, profit, cash flow, ARPU and LTV are derived (core/business deriveKpis).
 */
export const KPI_CHOICES = [
  { key: "revenue", label: "Revenue", financial: true, flow: true },
  { key: "net_revenue", label: "Net revenue", financial: true, flow: true },
  { key: "mrr", label: "MRR", financial: true, flow: false },
  { key: "arr", label: "ARR", financial: true, flow: false },
  { key: "profit", label: "Profit", financial: true, flow: true },
  { key: "cash_flow", label: "Cash flow", financial: true, flow: true },
  { key: "expenses", label: "Expenses", financial: true, flow: true },
  { key: "transactions", label: "Transactions", financial: true, flow: true },
  { key: "subscriptions_active", label: "Active subscriptions", financial: true, flow: false },
  { key: "arpu", label: "ARPU", financial: true, flow: false },
  { key: "ltv", label: "Lifetime value", financial: true, flow: false },
  { key: "marketing_spend", label: "Marketing spend", financial: true, flow: true },
  { key: "customers_total", label: "Customers", financial: false, flow: false },
  { key: "customers_new", label: "New customers", financial: false, flow: true },
  { key: "churn_rate", label: "Churn", financial: false, flow: false },
  { key: "conversion_rate", label: "Conversion", financial: false, flow: false },
  { key: "visitors", label: "Visitors", financial: false, flow: true },
  { key: "pageviews", label: "Page views", financial: false, flow: true },
  { key: "leads", label: "Leads", financial: false, flow: true },
  { key: "support_tickets_open", label: "Open tickets", financial: false, flow: false },
  { key: "support_tickets_new", label: "New tickets", financial: false, flow: true },
  { key: "deployments", label: "Deployments", financial: false, flow: true },
  { key: "pull_requests_merged", label: "Merged pull requests", financial: false, flow: true },
  { key: "issues_open", label: "Open issues", financial: false, flow: false },
] as const;
export type KpiKey = (typeof KPI_CHOICES)[number]["key"];
export const KPI_KEYS = KPI_CHOICES.map((c) => c.key) as [KpiKey, ...KpiKey[]];
/** What a KPI widget shows when it doesn't say. */
export const DEFAULT_KPIS: KpiKey[] = ["revenue", "mrr", "arr", "profit", "customers_total", "customers_new", "churn_rate", "visitors"];

export const RESOURCE_TYPES = [
  "application",
  "website",
  "domain",
  "server",
  "container",
  "repository",
  "monitor",
  "url",
  "service",
  "custom",
  "agent",
  "account",
] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

type Size = { w: number; h: number };

export type WidgetDefinition = {
  type: string;
  title: string;
  description: string;
  /** Whether the widget points at a single resource via `resourceId`. */
  resource: { required: boolean; types?: readonly ResourceType[] } | null;
  config: z.ZodType<Record<string, unknown>>;
  /** IDs inside config that must refer to the dashboard's own organization. */
  referencedIds: (config: Record<string, unknown>) => { productIds: string[]; resourceIds: string[] };
  defaultSize: Size;
  minSize: Size;
  maxSize: Size;
};

const none = () => ({ productIds: [], resourceIds: [] });
const productIdSchema = z.string().startsWith("prd_").optional();
const windowDays = z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30);
/** A metric registry key (core/metrics.ts) or a custom one: custom:sum:<slug> / custom:last:<slug>. */
const metricKey = z
  .string()
  .max(80)
  .regex(/^[a-z][a-z_]{1,40}$|^custom:(sum|last):[a-z0-9][a-z0-9_-]{0,58}$/, "A metric key such as mrr, revenue or custom:sum:signups");
const productRef = (c: Record<string, unknown>) => ({ productIds: c.productId ? [c.productId as string] : [], resourceIds: [] });

const definitions: WidgetDefinition[] = [
  {
    type: "app-link",
    title: "Application shortcut",
    description: "A large tile that opens one resource's URL. Best for applications and services people launch every day.",
    resource: { required: true },
    config: z.object({ label: z.string().max(80).optional() }).strict(),
    referencedIds: none,
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 6, h: 4 },
  },
  {
    type: "link-group",
    title: "Link group",
    description: "A titled list of several resources, e.g. 'Support tools'. Each entry opens its URL.",
    resource: null,
    config: z
      .object({
        resourceIds: z.array(z.string().startsWith("res_")).min(1).max(20),
      })
      .strict(),
    referencedIds: (c) => ({ productIds: [], resourceIds: (c.resourceIds as string[]) ?? [] }),
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 12, h: 8 },
  },
  {
    type: "resource-list",
    title: "Resource list",
    description:
      "A live list of the organization's resources, optionally filtered by product and type, e.g. all domains of AtlasAgents. Updates automatically as connectors sync.",
    resource: null,
    config: z
      .object({
        productId: z.string().startsWith("prd_").optional(),
        resourceType: z.enum(RESOURCE_TYPES).optional(),
        limit: z.number().int().min(1).max(50).default(10),
      })
      .strict(),
    referencedIds: (c) => ({ productIds: c.productId ? [c.productId as string] : [], resourceIds: [] }),
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: 12 },
  },
  {
    type: "hosts",
    title: "Hosts",
    description:
      "The organization's servers as cards: icon, name, how each is reached, where it runs and its tags. Optionally one product's servers. Updates as servers are added.",
    resource: null,
    config: z
      .object({
        productId: z.string().startsWith("prd_").optional(),
        limit: z.number().int().min(1).max(48).default(12),
      })
      .strict(),
    referencedIds: productRef,
    defaultSize: { w: 12, h: 3 },
    minSize: { w: 4, h: 2 },
    maxSize: { w: 12, h: 8 },
  },
  {
    type: "product-summary",
    title: "Product summary",
    description: "A product's resource counts by type, with links to its product page.",
    resource: null,
    config: z.object({ productId: z.string().startsWith("prd_") }).strict(),
    referencedIds: (c) => ({ productIds: [c.productId as string], resourceIds: [] }),
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 8, h: 6 },
  },
  {
    type: "markdown",
    title: "Text",
    description: "Plain text notes. Line breaks are kept and HTML is not rendered.",
    resource: null,
    config: z.object({ text: z.string().max(4000) }).strict(),
    referencedIds: none,
    defaultSize: { w: 4, h: 2 },
    minSize: { w: 2, h: 1 },
    maxSize: { w: 12, h: 12 },
  },
  {
    type: "clock",
    title: "Clock",
    description: "Current time and date, optionally in a given IANA time zone such as 'Asia/Dhaka'.",
    resource: null,
    config: z
      .object({
        timeZone: z
          .string()
          .max(64)
          .refine((tz) => {
            try {
              new Intl.DateTimeFormat("en", { timeZone: tz });
              return true;
            } catch {
              return false;
            }
          }, "Unknown time zone")
          .optional(),
      })
      .strict(),
    referencedIds: none,
    defaultSize: { w: 2, h: 2 },
    minSize: { w: 2, h: 1 },
    maxSize: { w: 4, h: 3 },
  },
  {
    type: "domain-expiry",
    title: "Domain expiry",
    description:
      "Days until each domain's registration expires, soonest first, as colored bars. Optionally limited to one product. Use it on every organization overview: an expired domain takes everything behind it down.",
    resource: null,
    config: z
      .object({
        productId: z.string().startsWith("prd_").optional(),
        limit: z.number().int().min(1).max(20).default(6),
        warnDays: z.number().int().min(1).max(365).default(30),
      })
      .strict(),
    referencedIds: productRef,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 3, h: 4 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "uptime",
    title: "Uptime",
    description:
      "Availability over the last 7, 30 or 90 days: the overall percentage, a daily line, and the monitored resources that are down or least reliable.",
    resource: null,
    config: z
      .object({
        productId: z.string().startsWith("prd_").optional(),
        days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
      })
      .strict(),
    referencedIds: productRef,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 3, h: 4 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "issues",
    title: "Concurrent issues",
    description:
      "Open incidents right now, how many were open at once over the last days, and the latest ones by severity. Incident titles come from providers and are shown as text.",
    resource: null,
    config: z
      .object({
        productId: z.string().startsWith("prd_").optional(),
        days: z.number().int().min(1).max(30).default(7),
      })
      .strict(),
    referencedIds: productRef,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 3, h: 4 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "hosting",
    title: "Hosting",
    description: "Where the applications, servers and containers run, by hosting provider and region, as a donut chart.",
    resource: null,
    config: z.object({ productId: z.string().startsWith("prd_").optional() }).strict(),
    referencedIds: productRef,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 3, h: 4 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "metric",
    title: "Metric",
    description:
      "One number with its change and a sparkline: MRR, revenue, customers, visitors, open tickets, unread email, AI cost, or a custom metric. From connected sources or values entered by hand, optionally for one product. Says 'not connected' when nothing reports it, never zero.",
    resource: null,
    config: z.object({ metric: metricKey, productId: productIdSchema, days: windowDays }).strict(),
    referencedIds: productRef,
    defaultSize: { w: 3, h: 3 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 6, h: 5 },
  },
  {
    type: "metric-chart",
    title: "Metric chart",
    description: "One to four metrics over time as lines, e.g. revenue and expenses, or visitors and new customers. Optionally for one product.",
    resource: null,
    config: z.object({ metrics: z.array(metricKey).min(1).max(4), productId: productIdSchema, days: windowDays }).strict(),
    referencedIds: productRef,
    defaultSize: { w: 6, h: 5 },
    minSize: { w: 4, h: 4 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "business-kpis",
    title: "Business KPIs",
    description:
      "A row of numbers with their changes, from connected sources. Choose which with kpis (default: revenue, MRR, ARR, profit, customers, new customers, churn, visitors); any of revenue, net_revenue, mrr, arr, profit, cash_flow, expenses, transactions, subscriptions_active, arpu, ltv, marketing_spend, customers_total, customers_new, churn_rate, conversion_rate, visitors, pageviews, leads, support_tickets_open, support_tickets_new, deployments, pull_requests_merged, issues_open. Financial numbers show only to people allowed to see them.",
    resource: null,
    config: z.object({ productId: productIdSchema, days: windowDays, kpis: z.array(z.enum(KPI_KEYS)).min(1).max(16).optional() }).strict(),
    referencedIds: productRef,
    defaultSize: { w: 12, h: 3 },
    minSize: { w: 6, h: 2 },
    maxSize: { w: 12, h: 6 },
  },
  {
    type: "activity-feed",
    title: "Activity",
    description:
      "Recent events from connected systems: payments, new customers, deployments, releases, agent sessions, messages. Optionally only some kinds, or one product. Titles come from providers and show as text.",
    resource: null,
    config: z
      .object({
        productId: productIdSchema,
        groups: z.array(z.enum(["money", "customers", "delivery", "agents", "communication", "operations"])).max(6).optional(),
        limit: z.number().int().min(3).max(30).default(10),
      })
      .strict(),
    referencedIds: productRef,
    defaultSize: { w: 4, h: 6 },
    minSize: { w: 3, h: 3 },
    maxSize: { w: 12, h: 12 },
  },
  {
    type: "calendar-agenda",
    title: "Agenda",
    description:
      "Upcoming meetings and events from the unified calendar (Google, Outlook, Cal.com, CalDAV and feeds) about this organization or one product. On a personal dashboard, every calendar you connected.",
    resource: null,
    config: z.object({ days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14)]).default(7), productId: productIdSchema }).strict(),
    referencedIds: productRef,
    defaultSize: { w: 4, h: 6 },
    minSize: { w: 3, h: 3 },
    maxSize: { w: 12, h: 12 },
  },
  {
    type: "content-schedule",
    title: "Content schedule",
    description: "Upcoming posts from the content calendar: the day, title, brand and platforms. On a personal dashboard, every organization's.",
    resource: null,
    config: z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(14), z.literal(31)]).default(7) }).strict(),
    referencedIds: none,
    defaultSize: { w: 4, h: 6 },
    minSize: { w: 3, h: 3 },
    maxSize: { w: 12, h: 12 },
  },
  {
    type: "meeting-stats",
    title: "Meeting stats",
    description: "Meetings today, this week and this month, scheduled hours, free time, conflicts, and which calendars they come from.",
    resource: null,
    config: z.object({ productId: productIdSchema }).strict(),
    referencedIds: productRef,
    defaultSize: { w: 6, h: 5 },
    minSize: { w: 4, h: 3 },
    maxSize: { w: 12, h: 8 },
  },
  {
    type: "ai-usage",
    title: "AI usage",
    description:
      "Tokens, requests and cost from connected AI providers over 7, 30 or 90 days, by provider and by model. Providers that don't report usage are named, not counted as zero.",
    resource: null,
    config: z.object({ days: windowDays }).strict(),
    referencedIds: none,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 4, h: 4 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "ai-providers",
    title: "AI providers and agents",
    description: "Connected AI providers, local model servers and agent runtimes (Hermes), with health, models and what the agents are doing.",
    resource: null,
    config: z.object({}).strict(),
    referencedIds: none,
    defaultSize: { w: 6, h: 5 },
    minSize: { w: 4, h: 3 },
    maxSize: { w: 12, h: 10 },
  },
  {
    type: "integration-health",
    title: "Integrations",
    description: "Connected services and whether each is syncing, failing or stale. Optionally one category: calendars, business, analytics, AI, infrastructure, monitoring, development or communication.",
    resource: null,
    config: z
      .object({ category: z.enum(["calendar", "business", "analytics", "ai", "infrastructure", "monitoring", "development", "communication"]).optional() })
      .strict(),
    referencedIds: none,
    defaultSize: { w: 4, h: 5 },
    minSize: { w: 3, h: 3 },
    maxSize: { w: 12, h: 10 },
  },
];

/** Widget types whose data comes from the health read models (core/health). */
export const HEALTH_WIDGET_TYPES = ["domain-expiry", "uptime", "issues", "hosting"] as const;

/** Widget types whose data comes from connected services beyond the catalog (metrics, calendars, AI, activity). */
export const CONNECTED_WIDGET_TYPES = ["metric", "metric-chart", "business-kpis", "activity-feed", "calendar-agenda", "content-schedule", "meeting-stats", "ai-usage", "ai-providers", "integration-health"] as const;

export const WIDGETS: ReadonlyMap<string, WidgetDefinition> = new Map(definitions.map((d) => [d.type, d]));
export const WIDGET_TYPES = definitions.map((d) => d.type) as [string, ...string[]];

/** Public description for AI clients and the widget picker. */
export function describeWidgetTypes() {
  return definitions.map((d) => ({
    type: d.type,
    title: d.title,
    description: d.description,
    needsResourceId: d.resource?.required ?? false,
    config: z.toJSONSchema(d.config, { io: "input" }),
    defaultSize: d.defaultSize,
    minSize: d.minSize,
    maxSize: d.maxSize,
  }));
}
