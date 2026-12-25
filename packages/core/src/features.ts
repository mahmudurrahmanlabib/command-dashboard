/**
 * Features a person can switch on or off (ADR-0018): which parts of Command
 * they see. The instance sets defaults in command.yaml (`features:`); each
 * person picks their own when they first sign in and can change them in
 * Settings. Switching a feature off only hides it: dashboards keep every
 * widget, so turning it back on restores the page as it was.
 */
import { eq } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import { z } from "zod";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { CommandError } from "./errors";
import { METRIC_BY_KEY } from "./metrics";

export const FEATURES = [
  { key: "money", label: "Money", description: "Revenue, MRR, profit, and money in and out." },
  { key: "growth", label: "Growth", description: "Customers, churn, traffic and new customers." },
  { key: "operations", label: "Operations", description: "Uptime, open issues, tickets and deployments." },
  { key: "schedule", label: "Schedule and activity", description: "What happened recently across your sources, and what's coming up." },
  { key: "sources", label: "Sources", description: "Which connected services are syncing and which need attention." },
  { key: "products", label: "Products", description: "The products of each organization, with links to their apps." },
  { key: "resources", label: "Resources not in a product", description: "Domains, servers and apps of an organization that no product holds." },
  { key: "content", label: "Content calendar", description: "Posts to make and publish, tasks for each person, and ideas." },
  { key: "calendar", label: "Calendar", description: "Your meetings: the Calendar page, Today on Home, and agenda widgets." },
] as const;

export type FeatureKey = (typeof FEATURES)[number]["key"];
export type Features = Record<FeatureKey, boolean>;
export const FEATURE_KEYS = FEATURES.map((f) => f.key) as [FeatureKey, ...FeatureKey[]];

/** Only known keys, only booleans. Anything else is dropped. */
export const featureChoicesSchema = z.record(z.string(), z.boolean()).transform((v) => {
  const out: Partial<Features> = {};
  for (const k of FEATURE_KEYS) if (typeof v[k] === "boolean") out[k] = v[k];
  return out;
});

const ALL_ON = Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])) as Features;

/** Defaults, then the person's own choices on top. */
export function effectiveFeatures(defaults: Partial<Features> | null | undefined, choices: Partial<Features> | null | undefined): Features {
  return { ...ALL_ON, ...pick(defaults), ...pick(choices) };
}

function pick(v: Partial<Record<string, unknown>> | null | undefined): Partial<Features> {
  const out: Partial<Features> = {};
  if (!v) return out;
  for (const k of FEATURE_KEYS) if (typeof v[k] === "boolean") out[k] = v[k] as boolean;
  return out;
}

const INSTANCE = "instance";

export async function getInstanceFeatureDefaults(db: Tx): Promise<Partial<Features>> {
  const [row] = await db.select({ features: schema.instanceSettings.features }).from(schema.instanceSettings).where(eq(schema.instanceSettings.id, INSTANCE));
  return pick(row?.features);
}

/** Written by the command.yaml sync. Keys left out of the file are on. */
export async function setInstanceFeatureDefaults(db: Tx, features: Partial<Features>) {
  const value = pick(features);
  await db
    .insert(schema.instanceSettings)
    .values({ id: INSTANCE, features: value })
    .onConflictDoUpdate({ target: schema.instanceSettings.id, set: { features: value, updatedAt: new Date() } });
}

export type FeatureState = {
  features: Features;
  /** The instance defaults, to show what a person would get without choosing. */
  defaults: Features;
  /** The person's own choices (keys they never chose follow the defaults). */
  choices: Partial<Features>;
  /** true: show the first-sign-in choice before anything else. */
  needsOnboarding: boolean;
};

/** What the signed-in person sees. Share links and AI clients have no preferences: everything is on. */
export async function getMyFeatures(db: Tx, ctx: AuthContext): Promise<FeatureState> {
  const defaults = await getInstanceFeatureDefaults(db);
  const userId = ctx.principal.userId;
  const [row] = userId
    ? await db.select().from(schema.userPreferences).where(eq(schema.userPreferences.userId, userId))
    : [];
  const choices = pick(row?.features);
  return {
    features: effectiveFeatures(defaults, choices),
    defaults: effectiveFeatures(defaults, {}),
    choices,
    needsOnboarding: !!userId && ctx.principal.via !== "mcp" && !row?.onboardedAt,
  };
}

/**
 * Save the person's choices. `onboarded` finishes the first-sign-in step.
 * A choice equal to the default is still stored: it stays put if the default changes.
 */
export async function setMyFeatures(db: Tx, ctx: AuthContext, input: { features: Record<string, boolean>; onboarded?: boolean }) {
  const userId = ctx.principal.userId;
  if (!userId || ctx.principal.via === "mcp") throw new CommandError("forbidden", "Only a signed-in person can change their features");
  const features = featureChoicesSchema.parse(input.features);
  const now = new Date();
  const [existing] = await db.select().from(schema.userPreferences).where(eq(schema.userPreferences.userId, userId));
  const onboardedAt = existing?.onboardedAt ?? (input.onboarded ? now : null);
  await db
    .insert(schema.userPreferences)
    .values({ userId, features, onboardedAt, updatedAt: now })
    .onConflictDoUpdate({ target: schema.userPreferences.userId, set: { features, onboardedAt, updatedAt: now } });
  await recordAudit(db, {
    actorUserId: userId,
    via: ctx.principal.via,
    action: "preferences.features_changed",
    targetType: "user",
    targetId: userId,
    result: "success",
    details: { features, onboarded: !!input.onboarded },
  });
  return effectiveFeatures(await getInstanceFeatureDefaults(db), features);
}

/* Which widgets each feature covers ------------------------------------------------ */

const CATEGORY_FEATURE: Record<string, FeatureKey | undefined> = { financial: "money", growth: "growth", operational: "operations" };
// KPIs that business-kpis derives rather than reads from a series.
const DERIVED_KPI: Record<string, FeatureKey> = { arr: "money", profit: "money", arpu: "money", ltv: "money", churn_rate: "growth", conversion_rate: "growth" };

function metricFeature(key: string): FeatureKey | undefined {
  if (DERIVED_KPI[key]) return DERIVED_KPI[key];
  const def = METRIC_BY_KEY.get(key);
  return def ? CATEGORY_FEATURE[def.category] : undefined;
}

/**
 * Whether the person's features hide a widget. A widget about one kind of thing
 * (an agenda, the sources list, uptime) is hidden when that feature is off. A
 * widget of numbers is hidden only when every number in it belongs to a feature
 * that is off; one with numbers of no feature (AI cost, a custom metric) stays.
 */
export function isWidgetHidden(widget: { type: string; config?: unknown }, features: Features): boolean {
  const config = (widget.config ?? {}) as { metric?: string; metrics?: string[]; kpis?: string[] };
  switch (widget.type) {
    case "calendar-agenda":
      return !features.calendar || !features.schedule;
    case "content-schedule":
      return !features.content;
    case "meeting-stats":
      return !features.calendar;
    case "activity-feed":
      return !features.schedule;
    case "integration-health":
      return !features.sources;
    case "uptime":
    case "issues":
      return !features.operations;
    case "product-summary":
      return !features.products;
    case "metric":
    case "metric-chart":
    case "business-kpis": {
      const keys = widget.type === "metric" ? [config.metric ?? ""] : widget.type === "metric-chart" ? (config.metrics ?? []) : (config.kpis ?? []);
      if (!keys.length) return false;
      return keys.every((k) => {
        const f = metricFeature(k);
        return f !== undefined && !features[f];
      });
    }
    default:
      return false;
  }
}

/** Ids of the widgets the person has switched off. The layout itself is never changed. */
export function hiddenWidgetIds(layout: { widgets: { id: string; type: string; config?: unknown }[] }, features: Features): string[] {
  return layout.widgets.filter((w) => isWidgetHidden(w, features)).map((w) => w.id);
}
