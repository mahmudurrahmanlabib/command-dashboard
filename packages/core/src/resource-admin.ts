/**
 * Changing and removing a resource by hand, and the monthly-cost total.
 *
 * Who may: someone who can organize in the resource's organization, or, for
 * an Unassigned resource, someone who manages its connection. People only:
 * AI clients propose changes as change sets and cannot edit or remove here.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Database, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { CommandError, notFound } from "./errors";
import { layoutReferences, parseStoredLayout } from "./layout";
import { MEDIA_PATH_PREFIX } from "./media-path";
import { assertAccountRefs } from "./accounts";
import { cleanDetails, readResourceDetails, resourceDetailsSchema, withDetails } from "./resource-details";
import { RESOURCE_TYPES } from "./widgets";

const r = schema.resource;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const updateResourceSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  type: z.enum(RESOURCE_TYPES),
  url: z
    .string()
    .trim()
    .max(2048)
    .refine((u) => !u || (/^https?:\/\//i.test(u) && URL.canParse(u)), "Must be an http(s) URL")
    .nullish()
    .transform((v) => v || null),
  description: optionalText(500),
  hostingProvider: optionalText(80),
  hostingRegion: optionalText(80),
  /** When it renews or lapses, as YYYY-MM-DD. */
  expiresAt: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Use a date")
    .nullish()
    .transform((v) => (v ? new Date(`${v}T00:00:00Z`) : null)),
  details: resourceDetailsSchema.optional(),
});
export type UpdateResourceInput = z.input<typeof updateResourceSchema>;

function assertPerson(ctx: AuthContext) {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "AI clients propose changes as a change set. A person makes this change in Command");
}

/** May this person change or remove the resource? Also used to decide which controls to show. */
export function canChangeResource(ctx: AuthContext, res: { organizationId: string | null; connectionId: string | null }): boolean {
  if (ctx.principal.via === "mcp") return false;
  return res.organizationId ? ctx.can("resource:organize", res.organizationId) : ctx.canManageConnection(res.connectionId);
}

async function lockResource(tx: Tx, ctx: AuthContext, id: string) {
  const [row] = await tx.select().from(r).where(and(eq(r.id, id), visibleResourceCondition(ctx))).for("update");
  if (!row) throw notFound("Resource");
  if (!canChangeResource(ctx, row)) throw new CommandError("forbidden", "You can't change this resource");
  return row;
}

/**
 * Save a person's edits. For a synced resource the provider owns the name,
 * link, type, hosting and expiry, so only the hand-written details change.
 */
export async function updateResource(db: Database, ctx: AuthContext, id: string, input: UpdateResourceInput) {
  assertPerson(ctx);
  const data = updateResourceSchema.parse(input);
  const details = cleanDetails(data.details);
  return db.transaction(async (tx) => {
    const current = await lockResource(tx, ctx, id);
    await assertAccountRefs(tx, ctx, details, id);
    const synced = current.source === "connector";
    const metadata = withDetails(current.metadata, details);
    const patch = synced
      ? { metadata }
      : {
          displayName: data.displayName,
          type: data.type,
          url: data.url,
          description: data.description,
          hostingProvider: data.hostingProvider,
          hostingRegion: data.hostingRegion,
          expiresAt: data.expiresAt,
          metadata,
        };
    await tx.update(r).set({ ...patch, updatedAt: new Date() }).where(eq(r.id, id));
    const before = readResourceDetails(current.metadata);
    const changed = [
      ...Object.keys(patch).filter((k) => k !== "metadata" && String((current as Record<string, unknown>)[k] ?? "") !== String((patch as Record<string, unknown>)[k] ?? "")),
      ...[...new Set([...Object.keys(before), ...Object.keys(details)])]
        .filter((k) => JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((details as Record<string, unknown>)[k]))
        .map((k) => `details.${k}`),
    ];
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: current.organizationId,
      action: "resource.updated",
      targetType: "resource",
      targetId: id,
      result: "success",
      // Field names only: addresses and costs don't belong in the audit trail.
      details: { changed },
    });
    return { id, changed };
  });
}

/** Take the resource out of every dashboard in its organization, as a new revision of each. */
async function removeFromDashboards(tx: Tx, ctx: AuthContext, organizationId: string, resourceId: string) {
  const dashboards = await tx.select().from(schema.dashboard).where(eq(schema.dashboard.organizationId, organizationId)).for("update");
  let touched = 0;
  for (const d of dashboards) {
    const layout = parseStoredLayout(d.layout);
    if (!layoutReferences(layout).resourceIds.includes(resourceId)) continue;
    const widgets = layout.widgets.flatMap((w) => {
      if (w.resourceId === resourceId) return [];
      const ids = (w.config as { resourceIds?: unknown }).resourceIds;
      if (Array.isArray(ids) && ids.includes(resourceId)) {
        const rest = ids.filter((x) => x !== resourceId);
        return rest.length ? [{ ...w, config: { ...w.config, resourceIds: rest } }] : [];
      }
      return [w];
    });
    const next = { ...layout, widgets };
    const revision = d.revision + 1;
    await tx.update(schema.dashboard).set({ layout: next, revision, updatedAt: new Date() }).where(eq(schema.dashboard.id, d.id));
    await tx.insert(schema.dashboardVersion).values({
      id: newId("dashboardVersion"),
      dashboardId: d.id,
      revision,
      layout: next,
      title: d.title,
      createdByUserId: ctx.principal.userId,
      createdVia: ctx.principal.via,
    });
    touched++;
  }
  return touched;
}

/**
 * Remove a resource from Command for good, with its checks, incidents, icon
 * and dashboard tiles. This is a person's decision, unlike a sync, which only
 * ever marks things missing. If a connection still reports the resource, the
 * next sync brings it back as new, in Unassigned.
 */
export async function deleteResource(db: Database, ctx: AuthContext, id: string) {
  assertPerson(ctx);
  return db.transaction(async (tx) => {
    const current = await lockResource(tx, ctx, id);
    const dashboards = current.organizationId ? await removeFromDashboards(tx, ctx, current.organizationId, id) : 0;
    if (current.icon?.startsWith(MEDIA_PATH_PREFIX)) {
      await tx.delete(schema.media).where(eq(schema.media.id, current.icon.slice(MEDIA_PATH_PREFIX.length)));
    }
    await tx.delete(r).where(eq(r.id, id));
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: current.organizationId,
      action: "resource.removed",
      targetType: "resource",
      targetId: id,
      result: "success",
      details: { displayName: current.displayName, type: current.type, source: current.source, productId: current.productId, dashboards },
    });
    return { id, organizationId: current.organizationId, productId: current.productId, dashboards };
  });
}

export type MonthlyCost = { totals: { currency: string; amount: number }[]; resources: number };

/**
 * What the visible resources in a scope cost each month, per currency. Yearly
 * costs count as a twelfth. Amounts in different currencies are never added together.
 */
export async function getMonthlyCost(db: Tx, ctx: AuthContext, scope: { organizationId?: string; productId?: string } = {}): Promise<MonthlyCost> {
  // `monthlyCost` is how amounts were stored before billing periods.
  const cost = sql<string | null>`coalesce(${r.metadata}->'manual'->>'cost', ${r.metadata}->'manual'->>'monthlyCost')`;
  const conditions: SQL[] = [visibleResourceCondition(ctx)!, sql`(${cost}) is not null`];
  if (scope.organizationId) conditions.push(eq(r.organizationId, scope.organizationId));
  if (scope.productId) conditions.push(eq(r.productId, scope.productId));
  const rows = await db
    .select({ cost, currency: sql<string | null>`${r.metadata}->'manual'->>'currency'`, period: sql<string | null>`${r.metadata}->'manual'->>'billingPeriod'` })
    .from(r)
    .where(and(...conditions));
  const sums = new Map<string, number>();
  let resources = 0;
  for (const row of rows) {
    const amount = Number(row.cost) / (row.period === "yearly" ? 12 : 1);
    if (!Number.isFinite(amount)) continue;
    const currency = row.currency || "USD";
    sums.set(currency, (sums.get(currency) ?? 0) + amount);
    resources++;
  }
  return {
    totals: [...sums].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount),
    resources,
  };
}
