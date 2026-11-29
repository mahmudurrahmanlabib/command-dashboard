/**
 * Activity: recent events from connected systems (payments, new customers,
 * deployments, releases, agent sessions, messages), for business overviews,
 * product pages and the activity widget.
 *
 * Visibility: an item tied to a resource (a repository, an agent) is visible
 * exactly when that resource is (visibleResourceCondition), so moving the
 * resource moves its history. Other items belong to their connection's
 * organization, or, for a shared connection, to the people who manage it.
 * Payment-like items also need finance:read. Titles are provider text.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { newId, schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { cleanMetadata, cleanText, cleanUrl, type DiscoveredActivity } from "./connectors";

export type ActivityKind = { label: string; sensitive: boolean; group: "money" | "customers" | "delivery" | "agents" | "communication" | "operations" };

export const ACTIVITY_KINDS: Record<string, ActivityKind> = {
  transaction: { label: "Payment", sensitive: true, group: "money" },
  refund: { label: "Refund", sensitive: true, group: "money" },
  payout: { label: "Payout", sensitive: true, group: "money" },
  subscription_started: { label: "New subscription", sensitive: true, group: "money" },
  subscription_canceled: { label: "Canceled subscription", sensitive: true, group: "money" },
  customer: { label: "New customer", sensitive: false, group: "customers" },
  deployment: { label: "Deployment", sensitive: false, group: "delivery" },
  release: { label: "Release", sensitive: false, group: "delivery" },
  commit: { label: "Commit", sensitive: false, group: "delivery" },
  pull_request: { label: "Pull request", sensitive: false, group: "delivery" },
  issue: { label: "Issue", sensitive: false, group: "delivery" },
  workflow_run: { label: "Workflow run", sensitive: false, group: "delivery" },
  incident: { label: "Incident", sensitive: false, group: "operations" },
  alert: { label: "Alert", sensitive: false, group: "operations" },
  agent_session: { label: "Agent session", sensitive: false, group: "agents" },
  agent_job: { label: "Scheduled agent job", sensitive: false, group: "agents" },
  message: { label: "Message", sensitive: false, group: "communication" },
  email: { label: "Email", sensitive: false, group: "communication" },
  notification: { label: "Notification", sensitive: false, group: "communication" },
};

const MAX_ITEMS_PER_SYNC = 500;

/**
 * Write what a connector reported, keyed by (connection, external id), so a re-sync updates
 * instead of duplicating. Unknown kinds are skipped. Items tied to a resource take their
 * organization from that resource when read; the rest take the connection's.
 */
export async function applyActivity(
  tx: Tx,
  connection: { id: string; ownerOrganizationId: string | null; productId: string | null },
  items: DiscoveredActivity[],
): Promise<{ written: number; skipped: number }> {
  const known = items.filter((i) => ACTIVITY_KINDS[i.kind] && i.occurredAt instanceof Date && !Number.isNaN(i.occurredAt.getTime())).slice(0, MAX_ITEMS_PER_SYNC);
  const extIds = [...new Set(known.map((i) => i.resourceExternalId).filter((x): x is string => !!x))];
  const resources = extIds.length
    ? await tx
        .select({ id: schema.resource.id, externalId: schema.resource.externalId })
        .from(schema.resource)
        .where(and(eq(schema.resource.connectionId, connection.id), inArray(schema.resource.externalId, extIds)))
    : [];
  const resourceByExt = new Map(resources.map((r) => [r.externalId!, r.id]));
  let written = 0;
  for (const item of known) {
    const externalId = cleanText(item.externalId, 300);
    const title = cleanText(item.title, 300);
    if (!externalId || !title) continue;
    const kind = ACTIVITY_KINDS[item.kind]!;
    const resourceId = item.resourceExternalId ? (resourceByExt.get(item.resourceExternalId) ?? null) : null;
    const values = {
      organizationId: resourceId ? null : connection.ownerOrganizationId,
      productId: resourceId ? null : connection.productId,
      resourceId,
      kind: item.kind,
      title,
      detail: cleanText(item.detail, 1000) ?? null,
      url: cleanUrl(item.url) ?? null,
      actor: cleanText(item.actor, 200) ?? null,
      amount: typeof item.amount === "number" && Number.isFinite(item.amount) ? item.amount : null,
      currency: item.currency && /^[A-Za-z]{3}$/.test(item.currency) ? item.currency.toUpperCase() : null,
      sensitive: kind.sensitive,
      occurredAt: item.occurredAt,
      metadata: (cleanMetadata(item.metadata ?? {}) as Record<string, unknown>) ?? {},
    };
    await tx
      .insert(schema.activityItem)
      .values({ id: newId("activity"), connectionId: connection.id, externalId, ...values })
      .onConflictDoUpdate({ target: [schema.activityItem.connectionId, schema.activityItem.externalId], set: values });
    written++;
  }
  return { written, skipped: items.length - written };
}

/** Delete activity older than `days` (default 180). Run by the scheduler. */
export async function pruneActivity(db: Tx, days = 180) {
  await db.delete(schema.activityItem).where(lt(schema.activityItem.occurredAt, new Date(Date.now() - days * 86_400_000)));
}

/* Reading ---------------------------------------------------------------------- */

function visibleActivityCondition(ctx: AuthContext): SQL {
  const a = schema.activityItem;
  const r = schema.resource;
  const readable = ctx.orgIdsWith("resource:read");
  const finance = ctx.orgIdsWith("finance:read");
  const managed = ctx.principal.via === "mcp" ? [] : ctx.connectionIdsForUnassigned();
  const viaResource = and(isNotNull(a.resourceId), visibleResourceCondition(ctx))!;
  const own: SQL[] = [];
  if (readable.length) own.push(inArray(a.organizationId, readable));
  if (managed.length) own.push(and(isNull(a.organizationId), inArray(a.connectionId, managed))!);
  const direct = own.length ? and(isNull(a.resourceId), or(...own))! : sql`false`;
  // Payment-like items: only where the viewer has finance:read (or manages the shared connection).
  const effectiveOrg = sql`coalesce(${r.organizationId}, ${a.organizationId})`;
  const moneyOk = or(
    eq(a.sensitive, false),
    finance.length ? sql`${effectiveOrg} in (${sql.join(finance.map((f) => sql`${f}`), sql`, `)})` : sql`false`,
    managed.length ? and(sql`${effectiveOrg} is null`, inArray(a.connectionId, managed)) : sql`false`,
  )!;
  return and(or(viaResource, direct), moneyOk)!;
}

export type ActivityView = {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  detail: string | null;
  url: string | null;
  actor: string | null;
  amount: number | null;
  currency: string | null;
  occurredAt: Date;
  organizationId: string | null;
  productId: string | null;
  resourceId: string | null;
  resourceName: string | null;
  connectionId: string | null;
  connectionName: string | null;
  provider: string | null;
};

/** Recent activity in a scope, newest first. */
export async function getActivityFeed(
  db: Tx,
  ctx: AuthContext,
  opts: { organizationId?: string; productId?: string; kinds?: string[]; groups?: ActivityKind["group"][]; since?: Date; limit?: number; connectionIds?: string[] } = {},
): Promise<ActivityView[]> {
  const a = schema.activityItem;
  const r = schema.resource;
  const kinds = opts.groups?.length ? Object.entries(ACTIVITY_KINDS).filter(([, k]) => opts.groups!.includes(k.group)).map(([id]) => id) : opts.kinds;
  const rows = await db
    .select({
      id: a.id,
      kind: a.kind,
      title: a.title,
      detail: a.detail,
      url: a.url,
      actor: a.actor,
      amount: a.amount,
      currency: a.currency,
      occurredAt: a.occurredAt,
      organizationId: sql<string | null>`coalesce(${r.organizationId}, ${a.organizationId})`,
      productId: sql<string | null>`coalesce(${r.productId}, ${a.productId})`,
      resourceId: a.resourceId,
      resourceName: r.displayName,
      connectionId: a.connectionId,
      connectionName: schema.connection.name,
      provider: schema.connection.provider,
    })
    .from(a)
    .leftJoin(r, eq(r.id, a.resourceId))
    .leftJoin(schema.connection, eq(schema.connection.id, a.connectionId))
    .where(
      and(
        visibleActivityCondition(ctx),
        opts.organizationId ? sql`coalesce(${r.organizationId}, ${a.organizationId}) = ${opts.organizationId}` : undefined,
        opts.productId ? sql`coalesce(${r.productId}, ${a.productId}) = ${opts.productId}` : undefined,
        kinds?.length ? inArray(a.kind, kinds) : undefined,
        opts.since ? gte(a.occurredAt, opts.since) : undefined,
        opts.connectionIds?.length ? inArray(a.connectionId, opts.connectionIds) : undefined,
      ),
    )
    .orderBy(desc(a.occurredAt))
    .limit(Math.min(200, opts.limit ?? 20));
  return rows.map((row) => ({ ...row, kindLabel: ACTIVITY_KINDS[row.kind]?.label ?? row.kind }));
}
