/**
 * Read models for the app shell: sidebar counts, the "resources organized"
 * gauge, the pending-proposal card and the Today activity strip. Every query
 * is filtered the same way the catalog is: visibleResourceCondition for
 * resources, orgIdsWith(...) for everything owned by an organization.
 */
import { and, count, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { listChangeSets, type ChangeSetView } from "./changesets/apply";
import { getConnector } from "./connector-registry";

export type OrgCounts = { dashboards: number; products: number; resources: number; rules: number; connections: number };

export type PendingProposal = {
  id: string;
  title: string;
  createdAt: Date;
  /** "Claude", "ChatGPT", … from the OAuth client's name; null when proposed in the UI. */
  clientName: string | null;
  changes: number;
  assignments: number;
  rules: number;
  products: number;
  dashboards: number;
  reviewPath: string;
};

export type NavSummary = {
  /** Per organization, keyed by organization id. */
  orgs: Record<string, OrgCounts>;
  /** Totals across every organization the viewer can see. */
  all: OrgCounts;
  unassigned: number;
  organized: number;
  totalResources: number;
  missing: number;
  pending: PendingProposal[];
};

/** Connections this viewer can see: their organizations' (connection:read) and the ones they manage. */
export function visibleConnectionCondition(ctx: AuthContext) {
  const orgIds = ctx.orgIdsWith("connection:read");
  const managed = ctx.connectionIdsForUnassigned();
  const conditions = [];
  if (orgIds.length) conditions.push(inArray(schema.connection.ownerOrganizationId, orgIds));
  if (managed.length) conditions.push(inArray(schema.connection.id, managed));
  return conditions.length ? or(...conditions)! : eq(schema.connection.id, "__none__");
}

const emptyCounts = (): OrgCounts => ({ dashboards: 0, products: 0, resources: 0, rules: 0, connections: 0 });

/** Names of OAuth clients by client id, so a change set can say "Claude" instead of an id. */
export async function clientNames(db: Tx, clientIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(clientIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await db
    .select({ clientId: schema.oauthClient.clientId, name: schema.oauthClient.name })
    .from(schema.oauthClient)
    .where(inArray(schema.oauthClient.clientId, ids));
  return new Map(rows.map((r) => [r.clientId, r.name ?? r.clientId]));
}

/** A friendly assistant name from an OAuth client name ("Claude Desktop" → "Claude"). */
export function assistantName(clientName: string | null | undefined): string | null {
  if (!clientName) return null;
  const n = clientName.toLowerCase();
  if (n.includes("claude")) return "Claude";
  if (n.includes("chatgpt") || n.includes("openai")) return "ChatGPT";
  return clientName;
}

export function toPendingProposal(cs: ChangeSetView, names: Map<string, string>): PendingProposal {
  const counts = cs.validation?.counts ?? {};
  const raw = cs.createdByClientId ? names.get(cs.createdByClientId) ?? null : null;
  return {
    id: cs.id,
    title: cs.title,
    createdAt: cs.createdAt,
    clientName: cs.createdVia === "mcp" ? assistantName(raw) ?? "Your AI" : null,
    changes: cs.validation?.operations?.length ?? 0,
    assignments: counts.assign_resource ?? 0,
    rules: counts.create_rule ?? 0,
    products: counts.create_product ?? 0,
    dashboards: (counts.create_dashboard ?? 0) + (counts.update_dashboard ?? 0),
    reviewPath: cs.reviewPath,
  };
}

export async function getNavSummary(db: Tx, ctx: AuthContext): Promise<NavSummary> {
  const orgIds = ctx.orgIdsWith("org:read");
  const orgs: Record<string, OrgCounts> = Object.fromEntries(orgIds.map((id) => [id, emptyCounts()]));
  const all = emptyCounts();
  const add = (orgId: string | null, key: keyof OrgCounts, n: number) => {
    if (orgId && orgs[orgId]) orgs[orgId][key] += n;
    all[key] += n;
  };

  const dashOrgs = ctx.orgIdsWith("dashboard:read");
  const resOrgs = ctx.orgIdsWith("resource:read");

  const [dashboards, products, resources, rules, connections, pending] = await Promise.all([
    dashOrgs.length
      ? db
          .select({ orgId: schema.dashboard.organizationId, n: count() })
          .from(schema.dashboard)
          .where(and(inArray(schema.dashboard.organizationId, dashOrgs), isNull(schema.dashboard.overviewOf)))
          .groupBy(schema.dashboard.organizationId)
      : [],
    resOrgs.length
      ? db
          .select({ orgId: schema.product.organizationId, n: count() })
          .from(schema.product)
          .where(inArray(schema.product.organizationId, resOrgs))
          .groupBy(schema.product.organizationId)
      : [],
    db
      .select({
        orgId: schema.resource.organizationId,
        missing: sql<number>`count(*) filter (where ${schema.resource.status} = 'missing')`.mapWith(Number),
        n: count(),
      })
      .from(schema.resource)
      .where(visibleResourceCondition(ctx))
      .groupBy(schema.resource.organizationId),
    resOrgs.length
      ? db
          .select({ orgId: schema.rule.organizationId, n: count() })
          .from(schema.rule)
          .where(inArray(schema.rule.organizationId, resOrgs))
          .groupBy(schema.rule.organizationId)
      : [],
    db
      .select({ orgId: schema.connection.ownerOrganizationId, n: count() })
      .from(schema.connection)
      .where(visibleConnectionCondition(ctx))
      .groupBy(schema.connection.ownerOrganizationId),
    listChangeSets(db, ctx, { status: "pending", limit: 20 }),
  ]);

  for (const r of dashboards) add(r.orgId, "dashboards", r.n);
  for (const r of products) add(r.orgId, "products", r.n);
  for (const r of rules) add(r.orgId, "rules", r.n);
  for (const r of connections) add(r.orgId, "connections", r.n);

  let unassigned = 0;
  let organized = 0;
  let missing = 0;
  for (const r of resources) {
    missing += r.missing;
    if (r.orgId) {
      organized += r.n;
      add(r.orgId, "resources", r.n);
    } else {
      unassigned += r.n;
      all.resources += r.n;
    }
  }

  const names = await clientNames(db, pending.map((p) => p.createdByClientId ?? ""));
  return {
    orgs,
    all,
    unassigned,
    organized,
    totalResources: organized + unassigned,
    missing,
    pending: pending.map((p) => toPendingProposal(p, names)),
  };
}

export type ActivityEvent =
  | { kind: "sync"; at: Date; connectionId: string; connectionName: string; provider: string; found: { type: string; count: number }[] }
  | { kind: "proposal"; at: Date; changeSetId: string; clientName: string | null; changes: number; status: string }
  | { kind: "applied"; at: Date; changeSetId: string; clientName: string | null; changes: number };

/**
 * What happened since `since` (default: local midnight): connector syncs and
 * AI proposals, oldest first, for the Today strip.
 */
export async function getActivity(
  db: Tx,
  ctx: AuthContext,
  opts: { since?: Date; organizationId?: string } = {},
): Promise<ActivityEvent[]> {
  const since =
    opts.since ??
    (() => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      return d;
    })();

  const connConditions = [visibleConnectionCondition(ctx), isNotNull(schema.connection.lastSyncAt), gte(schema.connection.lastSyncAt, since)];
  const conns = await db
    .select({
      id: schema.connection.id,
      name: schema.connection.name,
      provider: schema.connection.provider,
      lastSyncAt: schema.connection.lastSyncAt,
      ownerOrganizationId: schema.connection.ownerOrganizationId,
    })
    .from(schema.connection)
    .where(and(...connConditions));

  const connIds = conns.map((c) => c.id);
  const typeCounts = connIds.length
    ? await db
        .select({ connectionId: schema.resource.connectionId, type: schema.resource.type, n: count() })
        .from(schema.resource)
        .where(
          and(
            visibleResourceCondition(ctx),
            inArray(schema.resource.connectionId, connIds),
            ne(schema.resource.status, "missing"),
            opts.organizationId
              ? or(eq(schema.resource.organizationId, opts.organizationId), isNull(schema.resource.organizationId))
              : undefined,
          ),
        )
        .groupBy(schema.resource.connectionId, schema.resource.type)
    : [];

  const events: ActivityEvent[] = conns.map((c) => ({
    kind: "sync",
    at: c.lastSyncAt!,
    connectionId: c.id,
    connectionName: c.name,
    provider: c.provider,
    found: typeCounts.filter((t) => t.connectionId === c.id).map((t) => ({ type: t.type, count: t.n })),
  }));

  const sets = (await listChangeSets(db, ctx, { limit: 50 })).filter(
    (cs) =>
      (cs.createdAt >= since || (cs.status === "applied" && cs.validation && cs.createdAt >= new Date(since.getTime() - 86_400_000))) &&
      (!opts.organizationId || cs.validation?.organizationIds?.includes(opts.organizationId)),
  );
  const names = await clientNames(db, sets.map((s) => s.createdByClientId ?? ""));
  for (const cs of sets) {
    const p = toPendingProposal(cs, names);
    if (cs.createdAt >= since) events.push({ kind: "proposal", at: cs.createdAt, changeSetId: cs.id, clientName: p.clientName, changes: p.changes, status: cs.status });
  }
  // Applied times live on the row, not the view; read them directly.
  const appliedIds = sets.filter((s) => s.status === "applied").map((s) => s.id);
  if (appliedIds.length) {
    const rows = await db
      .select({ id: schema.changeSet.id, appliedAt: schema.changeSet.appliedAt })
      .from(schema.changeSet)
      .where(and(inArray(schema.changeSet.id, appliedIds), gte(schema.changeSet.appliedAt, since)));
    for (const r of rows) {
      const cs = sets.find((s) => s.id === r.id)!;
      const p = toPendingProposal(cs, names);
      events.push({ kind: "applied", at: r.appliedAt!, changeSetId: r.id, clientName: p.clientName, changes: p.changes });
    }
  }

  return events.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Connections the viewer can see, with resource counts, for the Connections page and resource pages. */
export async function listConnections(db: Tx, ctx: AuthContext, organizationId?: string) {
  const rows = await db
    .select({
      id: schema.connection.id,
      configKey: schema.connection.configKey,
      provider: schema.connection.provider,
      name: schema.connection.name,
      ownerOrganizationId: schema.connection.ownerOrganizationId,
      config: schema.connection.config,
      enabled: schema.connection.enabled,
      managedInUi: schema.connection.managedInUi,
      lastSyncAt: schema.connection.lastSyncAt,
      lastError: schema.connection.lastError,
      createdAt: schema.connection.createdAt,
      productId: schema.connection.productId,
      lastSyncDurationMs: schema.connection.lastSyncDurationMs,
      lastSyncAttemptAt: schema.connection.lastSyncAttemptAt,
      state: schema.connection.state,
    })
    .from(schema.connection)
    .where(
      and(
        visibleConnectionCondition(ctx),
        organizationId ? eq(schema.connection.ownerOrganizationId, organizationId) : undefined,
      ),
    )
    .orderBy(schema.connection.name);
  if (!rows.length) return [];
  const counts = await db
    .select({
      connectionId: schema.resource.connectionId,
      total: count(),
      unassigned: sql<number>`count(*) filter (where ${schema.resource.organizationId} is null)`.mapWith(Number),
      missing: sql<number>`count(*) filter (where ${schema.resource.status} = 'missing')`.mapWith(Number),
    })
    .from(schema.resource)
    .where(and(visibleResourceCondition(ctx), inArray(schema.resource.connectionId, rows.map((r) => r.id))))
    .groupBy(schema.resource.connectionId);
  return rows.map((r) => {
    const c = counts.find((x) => x.connectionId === r.id);
    // Never expose credentials; config holds only non-secret settings, but keep it to known-safe keys.
    const { accountId, host, accountName } = (r.config ?? {}) as Record<string, unknown>;
    return {
      ...r,
      config: { accountId, host: redactHost(host), accountName } as Record<string, unknown>,
      // Built here from the full config: the page only gets the redacted keys above.
      appUrl: connectionAppUrl(r.provider, r.config),
      manageable: ctx.canManageConnection(r.id),
      resources: c?.total ?? 0,
      unassigned: c?.unassigned ?? 0,
      missing: c?.missing ?? 0,
    };
  });
}

/** The provider's own web app for a connection, or undefined when its settings don't give one. */
export function connectionAppUrl(provider: string, config: unknown): string | undefined {
  const def = getConnector(provider);
  if (!def?.appUrl) return undefined;
  const parsed = def.configSchema.safeParse(config ?? {});
  if (!parsed.success) return undefined;
  try {
    const url = def.appUrl(parsed.data as never);
    return url && /^https?:\/\//i.test(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A connection host as safe display text: any user:password in a URL
 * (tcp://user:secret@host:2376) is replaced, so credentials never reach the UI.
 */
export function redactHost(host: unknown): string | undefined {
  if (typeof host !== "string" || !host) return undefined;
  return host.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, "$1••••@").replace(/^[^/@:\s]+:[^/@\s]+@/, "••••@");
}

/** Rules the viewer can see, newest first, with how many resources each currently places. */
export async function listRules(db: Tx, ctx: AuthContext, organizationId?: string) {
  const orgIds = ctx.orgIdsWith("resource:read").filter((id) => !organizationId || id === organizationId);
  if (!orgIds.length) return [];
  const rows = await db
    .select({
      id: schema.rule.id,
      organizationId: schema.rule.organizationId,
      organizationName: schema.organization.name,
      productId: schema.rule.productId,
      productName: schema.product.name,
      name: schema.rule.name,
      match: schema.rule.match,
      priority: schema.rule.priority,
      enabled: schema.rule.enabled,
      createdByUserId: schema.rule.createdByUserId,
      changeSetId: schema.rule.changeSetId,
      createdAt: schema.rule.createdAt,
    })
    .from(schema.rule)
    .innerJoin(schema.organization, eq(schema.organization.id, schema.rule.organizationId))
    .leftJoin(schema.product, eq(schema.product.id, schema.rule.productId))
    .where(inArray(schema.rule.organizationId, orgIds))
    .orderBy(sql`${schema.rule.createdAt} desc`);
  if (!rows.length) return [];
  const placed = await db
    .select({ ruleId: schema.resource.assignedByRuleId, n: count() })
    .from(schema.resource)
    .where(and(visibleResourceCondition(ctx), inArray(schema.resource.assignedByRuleId, rows.map((r) => r.id))))
    .groupBy(schema.resource.assignedByRuleId);
  return rows.map((r) => ({ ...r, placed: placed.find((p) => p.ruleId === r.id)?.n ?? 0 }));
}
