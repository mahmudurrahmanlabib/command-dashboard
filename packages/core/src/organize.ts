/**
 * The Organize loop (design screens 2 and 3): the Unassigned inbox, a person
 * assigning resources by hand, the list of change sets, and the read model
 * behind the review screen.
 *
 * Authorization works like the rest of core. Resources are read through
 * visibleResourceCondition, so Unassigned resources only reach people who
 * manage their connection. A manual assignment needs resource:organize in the
 * target organization and is human-only: AI clients still go through change
 * sets. Provider text stays data. providerTextFlag only labels text that reads
 * like instructions, so the UI can show it quoted. Nothing here acts on it.
 */
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { CommandError, notFound } from "./errors";
import { moveResourceIcon } from "./logos";
import { listOrganizations } from "./orgs";
import { listProducts } from "./catalog";
import { assistantName, clientNames } from "./overview";
import { ruleMatchSchema, ruleMatches, type RuleMatch } from "./rules";
import { normalizeLayout, type Layout } from "./layout";
import { WIDGETS } from "./widgets";
import { getChangeSet, listChangeSets, type ChangeSetView } from "./changesets/apply";
import { operationSchema, type Operation } from "./changesets/operations";
import type { OpReport } from "./changesets/validate";

/* -------------------------------------------------------------------------- */
/* Provider text that reads like instructions                                  */
/* -------------------------------------------------------------------------- */

const INSTRUCTION_PATTERNS: RegExp[] = [
  /ignore[\s_.-]+(?:all[\s_.-]+|any[\s_.-]+|the[\s_.-]+)?(?:previous|prior|above|earlier)[\s_.-]+(?:instructions?|prompts?)/i,
  /disregard[\s_.-]+(?:all[\s_.-]+|any[\s_.-]+)?(?:previous|prior|above|earlier)/i,
  /(?:^|\n)\s*(?:system|assistant|developer)\s*:/i,
  /\byou are now\b/i,
  /\bapprove (?:all|every|each)\b/i,
  /\b(?:assign|move|transfer) (?:every|all|each) (?:resource|resources|domain|domains|container|containers)\b/i,
  /<\/?(?:system|instructions?)>/i,
];

export function looksLikeInstructions(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((p) => p.test(text));
}

/** Where provider text that reads like instructions was found, and that text (capped), for display as quoted text. */
export type ProviderTextFlag = { field: string; text: string };

function collectStrings(value: unknown, path: string, out: { field: string; text: string }[], depth: number) {
  if (depth > 4 || out.length > 300) return;
  if (typeof value === "string") {
    out.push({ field: path, text: value });
    return;
  }
  if (Array.isArray(value)) {
    value.slice(0, 50).forEach((v, i) => collectStrings(v, `${path}[${i}]`, out, depth + 1));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) collectStrings(v, path ? `${path}.${k}` : k, out, depth + 1);
  }
}

/**
 * Flags a resource whose provider-supplied text looks like a prompt
 * injection. Text in the description or metadata is preferred over the name,
 * since the name is shown anyway.
 */
export function providerTextFlag(r: { displayName: string; description?: string | null; metadata?: Record<string, unknown> | null }): ProviderTextFlag | null {
  const candidates: { field: string; text: string }[] = [];
  if (r.description) candidates.push({ field: "description", text: r.description });
  collectStrings(r.metadata ?? {}, "", candidates, 0);
  candidates.push({ field: "name", text: r.displayName });
  const hit = candidates.find((c) => looksLikeInstructions(c.text));
  return hit ? { field: hit.field, text: hit.text.slice(0, 300) } : null;
}

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

const res = schema.resource;

const inboxColumns = {
  id: res.id,
  type: res.type,
  displayName: res.displayName,
  url: res.url,
  description: res.description,
  status: res.status,
  connectionId: res.connectionId,
  metadata: res.metadata,
  createdAt: res.createdAt,
  lastSyncedAt: res.lastSyncedAt,
};

type InboxRow = {
  id: string;
  type: string;
  displayName: string;
  url: string | null;
  description: string | null;
  status: "active" | "missing";
  connectionId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  lastSyncedAt: Date | null;
};

/** Unassigned resources the viewer may see (people who manage the connection). */
async function loadUnassigned(db: Tx, ctx: AuthContext, limit = 500): Promise<InboxRow[]> {
  if (!ctx.connectionIdsForUnassigned().length) return [];
  return (await db
    .select(inboxColumns)
    .from(res)
    .where(and(visibleResourceCondition(ctx), isNull(res.organizationId)))
    .orderBy(res.displayName)
    .limit(limit)) as InboxRow[];
}

async function userNames(db: Tx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const rows = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

type ParsedOp = { index: number; op: Operation | null; raw: unknown; report: OpReport | undefined };

function parseOps(operations: unknown[], reports: OpReport[] | undefined): ParsedOp[] {
  return operations.map((raw, index) => {
    const parsed = operationSchema.safeParse(raw);
    return { index, op: parsed.success ? parsed.data : null, raw, report: reports?.[index] };
  });
}

/** Ids of products a change set creates, with their names. */
function newProductsOf(ops: ParsedOp[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const o of ops) {
    if (o.op?.op !== "create_product") continue;
    const id = (o.report?.detail as { productId?: string } | undefined)?.productId;
    if (id) map.set(id, o.op.name);
  }
  return map;
}

export type Placement = {
  changeSetId: string;
  /** "rule": a new rule in the change set would claim it. "direct": an assign_resource operation. */
  via: "rule" | "direct";
  organizationId: string;
  organizationName: string;
  productId: string | null;
  productName: string | null;
  newProduct: boolean;
  /** The AI's reason, as written by the AI. Display as text. */
  reason: string | null;
  ruleName: string | null;
};

/**
 * Where each resource would end up if the change set were approved now:
 * assign_resource operations first (they run first), then the change set's
 * new rules in priority order, for resources still unassigned.
 */
function placementsFor(
  changeSetId: string,
  ops: ParsedOp[],
  unassigned: InboxRow[],
  names: { org: (id: string) => string; product: (id: string | null | undefined) => string | null },
  newProducts: Map<string, string>,
): Map<string, Placement> {
  const placements = new Map<string, Placement>();
  for (const { op } of ops) {
    if (op?.op !== "assign_resource") continue;
    placements.set(op.resourceId, {
      changeSetId,
      via: "direct",
      organizationId: op.organizationId,
      organizationName: names.org(op.organizationId),
      productId: op.productId ?? null,
      productName: names.product(op.productId),
      newProduct: !!op.productId && newProducts.has(op.productId),
      reason: op.reason ?? null,
      ruleName: null,
    });
  }
  const rules = ops
    .filter((o): o is ParsedOp & { op: Extract<Operation, { op: "create_rule" }> } => o.op?.op === "create_rule")
    .sort((a, b) => (a.op.priority ?? 100) - (b.op.priority ?? 100) || a.index - b.index);
  for (const r of unassigned) {
    if (placements.has(r.id)) continue;
    const hit = rules.find((x) => ruleMatches(x.op.match, r));
    if (!hit) continue;
    placements.set(r.id, {
      changeSetId,
      via: "rule",
      organizationId: hit.op.organizationId,
      organizationName: names.org(hit.op.organizationId),
      productId: hit.op.productId ?? null,
      productName: names.product(hit.op.productId),
      newProduct: !!hit.op.productId && newProducts.has(hit.op.productId),
      reason: null,
      ruleName: hit.op.name,
    });
  }
  return placements;
}

async function nameLookups(db: Tx, ctx: AuthContext, productIds: string[], newProducts: Map<string, string>) {
  const orgs = await listOrganizations(db, ctx);
  const readable = ctx.orgIdsWith("org:read");
  const ids = [...new Set(productIds.filter((p) => p && !newProducts.has(p)))];
  const products =
    ids.length && readable.length
      ? await db
          .select({ id: schema.product.id, name: schema.product.name, organizationId: schema.product.organizationId })
          .from(schema.product)
          .where(and(inArray(schema.product.id, ids), inArray(schema.product.organizationId, readable)))
      : [];
  const orgName = (id: string) => orgs.find((o) => o.id === id)?.name ?? "an organization you can't see";
  const productName = (id: string | null | undefined) => (id ? (newProducts.get(id) ?? products.find((p) => p.id === id)?.name ?? "a product you can't see") : null);
  return { orgs, org: orgName, product: productName };
}

function proposerLabel(cs: ChangeSetView, clients: Map<string, string>) {
  const raw = cs.createdByClientId ? (clients.get(cs.createdByClientId) ?? null) : null;
  return cs.createdVia === "mcp" ? (assistantName(raw) ?? "Your AI") : null;
}

/* -------------------------------------------------------------------------- */
/* The Unassigned inbox                                                        */
/* -------------------------------------------------------------------------- */

export type InboxResource = InboxRow & { flag: ProviderTextFlag | null; proposed: Placement | null };

export type InboxConnection = {
  id: string;
  name: string;
  provider: string;
  lastSyncAt: Date | null;
  lastError: string | null;
  resources: InboxResource[];
};

export type AssignTarget = { id: string; name: string; logo: string | null; products: { id: string; name: string }[] };

export type InboxProposal = {
  id: string;
  title: string;
  createdAt: Date;
  /** "Claude", "ChatGPT", … ; null when proposed in Command's UI. */
  assistant: string | null;
  via: string;
  proposerName: string;
  changes: number;
  rules: number;
  products: number;
  dashboards: number;
  /** Inbox resources the proposal would place, in total, by its new rules, and one by one. */
  organized: number;
  byRules: number;
  direct: number;
  /** Inbox resources it leaves for a person. */
  left: number;
  reviewPath: string;
  /** Other pending change sets besides this one. */
  morePending: number;
};

export type UnassignedInbox = {
  /** False when the viewer manages no connection, so Unassigned is empty for them by design. */
  canSeeUnassigned: boolean;
  total: number;
  createdToday: number;
  connections: InboxConnection[];
  /** Every connection the viewer manages, synced or not. */
  managedConnections: number;
  lastSyncAt: Date | null;
  rules: number;
  proposal: InboxProposal | null;
  /** Organizations the viewer can assign into, with their products. */
  targets: AssignTarget[];
};

export async function getUnassignedInbox(db: Tx, ctx: AuthContext): Promise<UnassignedInbox> {
  const managedIds = ctx.connectionIdsForUnassigned();
  const readable = ctx.orgIdsWith("resource:read");
  const [unassigned, connections, [ruleCount], pendingAll] = await Promise.all([
    loadUnassigned(db, ctx),
    managedIds.length
      ? db
          .select({ id: schema.connection.id, name: schema.connection.name, provider: schema.connection.provider, lastSyncAt: schema.connection.lastSyncAt, lastError: schema.connection.lastError })
          .from(schema.connection)
          .where(inArray(schema.connection.id, managedIds))
          .orderBy(schema.connection.name)
      : Promise.resolve([]),
    readable.length
      ? db.select({ n: count() }).from(schema.rule).where(inArray(schema.rule.organizationId, readable))
      : Promise.resolve([{ n: 0 }]),
    listChangeSets(db, ctx, { status: "pending", limit: 20 }),
  ]);

  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);

  // The newest pending change set drives the "Claude's proposal" column.
  const latest = pendingAll[0] ?? null;
  let placements = new Map<string, Placement>();
  let proposal: InboxProposal | null = null;
  let names = await nameLookups(db, ctx, [], new Map());
  if (latest) {
    const [row] = await db.select({ operations: schema.changeSet.operations }).from(schema.changeSet).where(eq(schema.changeSet.id, latest.id));
    const ops = parseOps(row?.operations ?? [], latest.validation?.operations);
    const newProducts = newProductsOf(ops);
    const productIds = ops.flatMap((o) => (o.op && "productId" in o.op && o.op.productId ? [o.op.productId] : []));
    names = await nameLookups(db, ctx, productIds, newProducts);
    placements = placementsFor(latest.id, ops, unassigned, names, newProducts);
    const [clients, users] = await Promise.all([clientNames(db, [latest.createdByClientId ?? ""]), userNames(db, [latest.createdByUserId])]);
    const inInbox = unassigned.filter((r) => placements.has(r.id));
    const counts = latest.validation?.counts ?? {};
    proposal = {
      id: latest.id,
      title: latest.title,
      createdAt: latest.createdAt,
      assistant: proposerLabel(latest, clients),
      via: latest.createdVia,
      proposerName: users.get(latest.createdByUserId) ?? "someone",
      changes: latest.validation?.operations?.length ?? 0,
      rules: counts.create_rule ?? 0,
      products: counts.create_product ?? 0,
      dashboards: (counts.create_dashboard ?? 0) + (counts.update_dashboard ?? 0),
      organized: inInbox.length,
      byRules: inInbox.filter((r) => placements.get(r.id)!.via === "rule").length,
      direct: inInbox.filter((r) => placements.get(r.id)!.via === "direct").length,
      left: unassigned.length - inInbox.length,
      reviewPath: latest.reviewPath,
      morePending: pendingAll.length - 1,
    };
  }

  const byConnection = new Map<string, InboxResource[]>();
  for (const r of unassigned) {
    const key = r.connectionId ?? "none";
    const list = byConnection.get(key) ?? [];
    list.push({ ...r, flag: providerTextFlag(r), proposed: placements.get(r.id) ?? null });
    byConnection.set(key, list);
  }

  const organizeOrgs = names.orgs.filter((o) => ctx.can("resource:organize", o.id));
  const products = organizeOrgs.length ? await listProducts(db, ctx) : [];

  return {
    canSeeUnassigned: managedIds.length > 0,
    total: unassigned.length,
    createdToday: unassigned.filter((r) => r.createdAt >= midnight).length,
    connections: connections
      .filter((c) => byConnection.has(c.id))
      .map((c) => ({ ...c, resources: byConnection.get(c.id)! })),
    managedConnections: connections.length,
    lastSyncAt: connections.reduce<Date | null>((m, c) => (c.lastSyncAt && (!m || c.lastSyncAt > m) ? c.lastSyncAt : m), null),
    rules: ruleCount?.n ?? 0,
    proposal,
    targets: organizeOrgs.map((o) => ({
      id: o.id,
      name: o.name,
      logo: o.logo,
      products: products.filter((p) => p.organizationId === o.id).map((p) => ({ id: p.id, name: p.name })),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Assigning by hand                                                           */
/* -------------------------------------------------------------------------- */

export const assignResourcesInput = z.object({
  resourceIds: z.array(z.string().startsWith("res_").max(40)).min(1).max(200),
  organizationId: z.string().min(1).max(64),
  productId: z.string().startsWith("prd_").max(40).nullable().optional(),
});

/**
 * A person places resources in an organization (and optionally a product),
 * straight from the Unassigned inbox. Unassigned resources need the viewer to
 * manage their connection; moving an assigned one needs resource:organize in
 * its current organization too. Resources the viewer can't see are
 * "not found". AI clients can't use this: they propose a change set.
 */
export async function assignResources(db: Database, ctx: AuthContext, input: z.input<typeof assignResourcesInput>) {
  if (ctx.principal.via === "mcp") {
    throw new CommandError("forbidden", "AI clients propose assignments as a change set. A person approves them in Command");
  }
  const data = assignResourcesInput.parse(input);
  const ids = [...new Set(data.resourceIds)];
  ctx.assert("resource:organize", data.organizationId);
  if (data.productId) {
    const [p] = await db.select({ organizationId: schema.product.organizationId }).from(schema.product).where(eq(schema.product.id, data.productId));
    if (!p || p.organizationId !== data.organizationId) throw notFound("Product");
  }

  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: res.id, organizationId: res.organizationId, productId: res.productId, connectionId: res.connectionId, icon: res.icon })
      .from(res)
      .where(and(inArray(res.id, ids), visibleResourceCondition(ctx)))
      .for("update");
    if (rows.length !== ids.length) throw notFound("Resource");
    for (const r of rows) {
      if (r.organizationId === null) {
        if (!ctx.canManageConnection(r.connectionId)) throw notFound("Resource");
      } else if (r.organizationId !== data.organizationId) {
        ctx.assert("resource:organize", r.organizationId);
      }
    }
    const now = new Date();
    let changed = 0;
    for (const r of rows) {
      if (r.organizationId === data.organizationId && r.productId === (data.productId ?? null)) continue;
      await tx
        .update(res)
        .set({ organizationId: data.organizationId, productId: data.productId ?? null, assignedVia: "manual", assignedByRuleId: null, assignedAt: now, updatedAt: now })
        .where(eq(res.id, r.id));
      if (r.organizationId !== data.organizationId) await moveResourceIcon(tx, r.icon, data.organizationId);
      await recordAudit(tx, {
        actorUserId: ctx.principal.userId,
        via: ctx.principal.via,
        organizationId: data.organizationId,
        // Same action as an approved change set's assignment; via "ui" and no client id tell them apart.
        action: "resource.assigned",
        targetType: "resource",
        targetId: r.id,
        result: "success",
        details: { productId: data.productId ?? null, from: { organizationId: r.organizationId, productId: r.productId } },
      });
      changed++;
    }
    return { assigned: changed };
  });
}

/* -------------------------------------------------------------------------- */
/* The list of change sets                                                     */
/* -------------------------------------------------------------------------- */

export type ChangeSetListItem = {
  id: string;
  title: string;
  status: string;
  createdAt: Date;
  via: string;
  assistant: string | null;
  proposerName: string;
  reviewerName: string | null;
  reviewedAt: Date | null;
  appliedAt: Date | null;
  changes: number;
  assignments: number;
  rules: number;
  products: number;
  dashboards: number;
  organizations: string[];
  isMine: boolean;
  reviewPath: string;
};

export async function listChangeSetsForReview(db: Tx, ctx: AuthContext, opts: { limit?: number } = {}): Promise<ChangeSetListItem[]> {
  const sets = await listChangeSets(db, ctx, { limit: opts.limit ?? 100 });
  if (!sets.length) return [];
  const rows = await db
    .select({ id: schema.changeSet.id, reviewedByUserId: schema.changeSet.reviewedByUserId, reviewedAt: schema.changeSet.reviewedAt, appliedAt: schema.changeSet.appliedAt })
    .from(schema.changeSet)
    .where(inArray(schema.changeSet.id, sets.map((s) => s.id)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const [clients, users, orgs] = await Promise.all([
    clientNames(db, sets.map((s) => s.createdByClientId ?? "")),
    userNames(db, [...sets.map((s) => s.createdByUserId), ...rows.map((r) => r.reviewedByUserId)]),
    listOrganizations(db, ctx),
  ]);
  const order = (s: string) => (s === "pending" ? 0 : 1);
  return sets
    .map((cs) => {
      const r = byId.get(cs.id);
      const counts = cs.validation?.counts ?? {};
      return {
        id: cs.id,
        title: cs.title,
        status: cs.status,
        createdAt: cs.createdAt,
        via: cs.createdVia,
        assistant: proposerLabel(cs, clients),
        proposerName: users.get(cs.createdByUserId) ?? "someone",
        reviewerName: r?.reviewedByUserId ? (users.get(r.reviewedByUserId) ?? "someone") : null,
        reviewedAt: r?.reviewedAt ?? null,
        appliedAt: r?.appliedAt ?? null,
        changes: cs.validation?.operations?.length ?? 0,
        assignments: counts.assign_resource ?? 0,
        rules: counts.create_rule ?? 0,
        products: counts.create_product ?? 0,
        dashboards: (counts.create_dashboard ?? 0) + (counts.update_dashboard ?? 0),
        organizations: (cs.validation?.organizationIds ?? []).map((id) => orgs.find((o) => o.id === id)?.name ?? "an organization"),
        isMine: cs.createdByUserId === ctx.principal.userId,
        reviewPath: cs.reviewPath,
      };
    })
    .sort((a, b) => order(a.status) - order(b.status) || b.createdAt.getTime() - a.createdAt.getTime());
}

/* -------------------------------------------------------------------------- */
/* Reviewing one change set                                                    */
/* -------------------------------------------------------------------------- */

type OpState = { index: number; ok: boolean; errors: string[]; warnings: string[] };
type Named = { id: string | null; name: string };
type Target = { organization: Named; product: Named | null; newProduct: boolean };

export type ReviewRule = OpState & {
  name: string;
  target: Target;
  connection: { id: string; name: string; provider: string | null };
  resourceType: string | null;
  conditions: { fact: string; op: "equals" | "in"; value: string | string[] }[];
  /** "now": computed against the current Unassigned inbox. "proposed": stored when proposed. "placed": resources the applied rule placed. */
  matches: { when: "now" | "proposed" | "placed"; count: number; sample: { id: string; displayName: string }[] };
};

export type ReviewProduct = OpState & { id: string | null; name: string; description: string | null; color: string | null; organization: Named; firstInOrg: boolean; usedBy: number };

export type ReviewAssignment = OpState & {
  resource: { id: string; displayName: string; type: string | null; provider: string | null; visible: boolean };
  from: Target | null;
  to: Target;
  reason: string | null;
};

export type ReviewRegistration = OpState & { displayName: string; type: string; url: string | null; to: Target };

export type ReviewWire = { label: string; type: string; x: number; y: number; w: number; h: number };
export type ReviewDashboard = OpState & {
  kind: "create" | "update";
  dashboardId: string | null;
  title: string;
  description: string | null;
  organization: Named;
  summary: string;
  sections: { title: string; widgets: ReviewWire[] }[];
  widgetCount: number;
};

export type ReviewLeft = { id: string; displayName: string; type: string; provider: string | null; flag: ProviderTextFlag | null };

export type ChangeSetReview = {
  changeSet: ChangeSetView;
  /** The stored operations ($refs already resolved to ids). */
  operations: unknown[];
  idempotencyKey: string | null;
  assistant: string | null;
  clientName: string | null;
  proposer: { id: string; name: string };
  reviewer: { id: string; name: string } | null;
  reviewedAt: Date | null;
  appliedAt: Date | null;
  isMine: boolean;
  /** Only the person whose AI proposed a change set approves it (ADR-0005), and never over MCP. */
  canApprove: boolean;
  canReject: boolean;
  organizations: { id: string; name: string; aiAccess: string | null }[];
  validation: { total: number; valid: number; warnings: number; errors: number; ok: boolean };
  rules: ReviewRule[];
  products: ReviewProduct[];
  assignments: ReviewAssignment[];
  registrations: ReviewRegistration[];
  dashboards: ReviewDashboard[];
  /** Operations that didn't parse (only on invalid change sets). */
  unknown: OpState[];
  /** Unassigned resources this change set leaves where they are. Only while pending. */
  left: ReviewLeft[];
  impact: { organized: number; rules: number; products: number; dashboards: number; left: number | null };
  result: { reason: string | null; created: Record<string, string[]> | null; rulesAssigned: number | null; revalidated: boolean };
};

const PLURAL_TYPE: Record<string, string> = {
  domain: "Domains",
  container: "Containers",
  application: "Applications",
  server: "Servers",
  repository: "Repositories",
  monitor: "Monitors",
  url: "Links",
  service: "Services",
  custom: "Resources",
};

export async function getChangeSetReview(db: Tx, ctx: AuthContext, id: string): Promise<ChangeSetReview> {
  const cs = await getChangeSet(db, ctx, id);
  const [row] = await db
    .select({
      operations: schema.changeSet.operations,
      idempotencyKey: schema.changeSet.idempotencyKey,
      reviewedByUserId: schema.changeSet.reviewedByUserId,
      reviewedAt: schema.changeSet.reviewedAt,
      appliedAt: schema.changeSet.appliedAt,
    })
    .from(schema.changeSet)
    .where(eq(schema.changeSet.id, id));
  if (!row) throw notFound("Change set");

  const pending = cs.status === "pending";
  const result = (cs.result ?? {}) as { reason?: string | null; created?: Record<string, string[]>; rulesAssigned?: number; revalidation?: { operations?: OpReport[] } };
  const reval = result.revalidation?.operations;
  const ops = parseOps(row.operations, cs.validation?.operations);
  const newProducts = newProductsOf(ops);

  // Everything referenced, loaded once and filtered by what the viewer may see.
  const productIds: string[] = [];
  const resourceIds: string[] = [];
  const connectionIds: string[] = [];
  const layouts = new Map<number, Layout>();
  for (const { op, index } of ops) {
    if (!op) continue;
    if ("productId" in op && op.productId) productIds.push(op.productId);
    if (op.op === "assign_resource") resourceIds.push(op.resourceId);
    if (op.op === "create_rule") connectionIds.push(op.match.connectionId);
    if ((op.op === "create_dashboard" || op.op === "update_dashboard") && op.layout) {
      const { layout } = normalizeLayout(op.layout);
      if (layout) {
        layouts.set(index, layout);
        for (const w of layout.widgets) {
          if (w.resourceId) resourceIds.push(w.resourceId);
          if (typeof w.config.productId === "string") productIds.push(w.config.productId);
        }
      }
    }
  }

  const [names, unassigned, resources, connections, clients, users] = await Promise.all([
    nameLookups(db, ctx, productIds, newProducts),
    pending ? loadUnassigned(db, ctx) : Promise.resolve([] as InboxRow[]),
    resourceIds.length
      ? db
          .select({ id: res.id, displayName: res.displayName, type: res.type, organizationId: res.organizationId, productId: res.productId, provider: schema.connection.provider })
          .from(res)
          .leftJoin(schema.connection, eq(schema.connection.id, res.connectionId))
          .where(and(inArray(res.id, [...new Set(resourceIds)]), visibleResourceCondition(ctx)))
      : Promise.resolve([]),
    connectionIds.length
      ? db
          .select({ id: schema.connection.id, name: schema.connection.name, provider: schema.connection.provider, ownerOrganizationId: schema.connection.ownerOrganizationId })
          .from(schema.connection)
          .where(inArray(schema.connection.id, [...new Set(connectionIds)]))
      : Promise.resolve([]),
    clientNames(db, [cs.createdByClientId ?? ""]),
    userNames(db, [cs.createdByUserId, row.reviewedByUserId]),
  ]);

  // Products referenced by assignments that may have moved: look them up too.
  const fromProductIds = resources.map((r) => r.productId).filter((p): p is string => !!p && !productIds.includes(p));
  const extra = fromProductIds.length ? await nameLookups(db, ctx, [...productIds, ...fromProductIds], newProducts) : names;

  const isMine = cs.createdByUserId === ctx.principal.userId;
  const human = ctx.principal.via !== "mcp";
  const canSeeConnection = (c: { id: string; ownerOrganizationId: string | null }) =>
    ctx.canManageConnection(c.id) || (!!c.ownerOrganizationId && ctx.can("connection:read", c.ownerOrganizationId));

  const state = (o: ParsedOp): OpState => {
    const live = reval?.[o.index];
    return {
      index: o.index,
      ok: live ? live.ok : (o.report?.ok ?? false),
      errors: live?.errors.length ? live.errors : (o.report?.errors ?? []),
      warnings: o.report?.warnings ?? [],
    };
  };
  const target = (organizationId: string, productId: string | null | undefined): Target => ({
    organization: { id: organizationId, name: extra.org(organizationId) },
    product: productId ? { id: productId, name: extra.product(productId) ?? "a product" } : null,
    newProduct: !!productId && newProducts.has(productId),
  });

  const createdRuleIds = cs.status === "applied" ? (result.created?.rule ?? []) : [];
  const placedByRule = createdRuleIds.length
    ? await db
        .select({ ruleId: res.assignedByRuleId, id: res.id, displayName: res.displayName })
        .from(res)
        .where(and(inArray(res.assignedByRuleId, createdRuleIds), visibleResourceCondition(ctx)))
        .orderBy(res.displayName)
    : [];

  const rules: ReviewRule[] = [];
  const products: ReviewProduct[] = [];
  const assignments: ReviewAssignment[] = [];
  const registrations: ReviewRegistration[] = [];
  const dashboards: ReviewDashboard[] = [];
  const unknown: OpState[] = [];
  let ruleOrdinal = 0;

  for (const o of ops) {
    const { op } = o;
    if (!op) {
      unknown.push(state(o));
      continue;
    }
    switch (op.op) {
      case "create_rule": {
        const conn = connections.find((c) => c.id === op.match.connectionId);
        const visibleConn = conn && canSeeConnection(conn);
        const match = ruleMatchSchema.safeParse(op.match).data as RuleMatch | undefined;
        let matches: ReviewRule["matches"];
        const ruleId = createdRuleIds[ruleOrdinal++];
        if (ruleId) {
          const placed = placedByRule.filter((p) => p.ruleId === ruleId);
          matches = { when: "placed", count: placed.length, sample: placed.slice(0, 8).map((p) => ({ id: p.id, displayName: p.displayName })) };
        } else if (pending && match && ctx.canManageConnection(op.match.connectionId)) {
          const hits = unassigned.filter((r) => ruleMatches(match, r));
          matches = { when: "now", count: hits.length, sample: hits.slice(0, 8).map((r) => ({ id: r.id, displayName: r.displayName })) };
        } else {
          const stored = (o.report?.detail as { matchesNow?: { count: number; sample: { id: string; displayName: string }[] } } | undefined)?.matchesNow;
          const showNames = isMine || ctx.canManageConnection(op.match.connectionId);
          matches = { when: "proposed", count: stored?.count ?? 0, sample: showNames ? (stored?.sample ?? []).slice(0, 8).map((s) => ({ id: s.id, displayName: s.displayName })) : [] };
        }
        rules.push({
          ...state(o),
          name: op.name,
          target: target(op.organizationId, op.productId),
          connection: { id: op.match.connectionId, name: visibleConn ? conn.name : "a connection", provider: visibleConn ? conn.provider : null },
          resourceType: op.match.resourceType ?? null,
          conditions: op.match.conditions.map((c) => ({ fact: c.fact, op: c.op, value: c.value })),
          matches,
        });
        break;
      }
      case "create_product": {
        const pid = (o.report?.detail as { productId?: string } | undefined)?.productId ?? null;
        const usedBy = pid
          ? ops.filter((x) => x.op && x.op.op !== "create_product" && "productId" in x.op && x.op.productId === pid).length
          : 0;
        const existing = pending ? (await listProducts(db, ctx, op.organizationId)).length : 0;
        products.push({
          ...state(o),
          id: cs.status === "applied" ? pid : null,
          name: op.name,
          description: op.description ?? null,
          color: op.color ?? null,
          organization: { id: op.organizationId, name: names.org(op.organizationId) },
          firstInOrg: pending ? existing === 0 : false,
          usedBy,
        });
        break;
      }
      case "assign_resource": {
        const r = resources.find((x) => x.id === op.resourceId);
        assignments.push({
          ...state(o),
          resource: r
            ? { id: r.id, displayName: r.displayName, type: r.type, provider: r.provider ?? null, visible: true }
            : { id: op.resourceId, displayName: "A resource you can't see", type: null, provider: null, visible: false },
          from: (() => {
            const before = (o.report?.detail as { from?: { organizationId: string | null; productId: string | null } } | undefined)?.from;
            return before?.organizationId ? target(before.organizationId, before.productId) : null;
          })(),
          to: target(op.organizationId, op.productId),
          reason: op.reason ?? null,
        });
        break;
      }
      case "register_resource":
        registrations.push({ ...state(o), displayName: op.displayName, type: op.type, url: op.url ?? null, to: target(op.organizationId, op.productId) });
        break;
      case "create_dashboard":
      case "update_dashboard": {
        const layout = layouts.get(o.index);
        const resourceName = (rid?: string) => (rid ? resources.find((r) => r.id === rid)?.displayName : undefined);
        const sections = (layout?.sections ?? []).map((s) => ({
          title: s.title,
          widgets: (layout?.widgets ?? [])
            .filter((w) => w.sectionId === s.id)
            .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
            .map((w) => {
              const kind = WIDGETS.get(w.type)?.title ?? w.type;
              const rt = typeof w.config.resourceType === "string" ? PLURAL_TYPE[w.config.resourceType] : undefined;
              const pid = typeof w.config.productId === "string" ? w.config.productId : undefined;
              const subject = w.title || (w.type === "resource-list" && rt) || (pid ? extra.product(pid) : null) || resourceName(w.resourceId) || rt || null;
              return { label: subject ? `${subject} · ${kind.toLowerCase()}` : kind, type: w.type, ...w.position };
            }),
        }));
        const orgId = op.op === "create_dashboard" ? op.organizationId : (o.report?.organizationId ?? null);
        dashboards.push({
          ...state(o),
          kind: op.op === "create_dashboard" ? "create" : "update",
          dashboardId: op.op === "update_dashboard" ? op.dashboardId : ((o.report?.detail as { dashboardId?: string } | undefined)?.dashboardId ?? null),
          title: op.title ?? o.report?.summary ?? "Dashboard",
          description: op.description ?? null,
          organization: orgId ? { id: orgId, name: names.org(orgId) } : { id: null, name: "an organization" },
          summary: o.report?.summary ?? "",
          sections,
          widgetCount: layout?.widgets.length ?? 0,
        });
        break;
      }
    }
  }

  // What stays in Unassigned (only meaningful while pending).
  const placements = pending ? placementsFor(cs.id, ops, unassigned, names, newProducts) : new Map<string, Placement>();
  const connProvider = new Map<string, string>();
  if (pending && unassigned.length) {
    const ids = [...new Set(unassigned.map((u) => u.connectionId).filter((c): c is string => !!c))];
    const rowsC = ids.length ? await db.select({ id: schema.connection.id, provider: schema.connection.provider }).from(schema.connection).where(inArray(schema.connection.id, ids)) : [];
    for (const c of rowsC) connProvider.set(c.id, c.provider);
  }
  const left: ReviewLeft[] = pending
    ? unassigned
        .filter((u) => !placements.has(u.id))
        .map((u) => ({ id: u.id, displayName: u.displayName, type: u.type, provider: u.connectionId ? (connProvider.get(u.connectionId) ?? null) : null, flag: providerTextFlag(u) }))
    : [];

  const directIds = new Set(assignments.map((a) => a.resource.id));
  const ruleIds = [...placements.entries()].filter(([, p]) => p.via === "rule").map(([rid]) => rid);
  const organized =
    cs.status === "applied"
      ? assignments.length + (result.rulesAssigned ?? 0)
      : pending
        ? new Set([...directIds, ...ruleIds]).size
        : assignments.length + rules.reduce((s, r) => s + r.matches.count, 0);

  const reports = cs.validation?.operations ?? [];
  const orgsTouched = (cs.validation?.organizationIds ?? []).map((oid) => {
    const org = names.orgs.find((x) => x.id === oid);
    return { id: oid, name: org?.name ?? "an organization you can't see", aiAccess: org?.aiAccess ?? null };
  });

  return {
    changeSet: cs,
    operations: row.operations,
    idempotencyKey: row.idempotencyKey,
    assistant: proposerLabel(cs, clients),
    clientName: cs.createdByClientId ? (clients.get(cs.createdByClientId) ?? null) : null,
    proposer: { id: cs.createdByUserId, name: users.get(cs.createdByUserId) ?? "someone" },
    reviewer: row.reviewedByUserId ? { id: row.reviewedByUserId, name: users.get(row.reviewedByUserId) ?? "someone" } : null,
    reviewedAt: row.reviewedAt,
    appliedAt: row.appliedAt,
    isMine,
    canApprove: pending && human && isMine,
    canReject: pending && human,
    organizations: orgsTouched,
    validation: {
      total: reports.length,
      valid: reports.filter((r) => r.ok).length,
      warnings: reports.reduce((s, r) => s + r.warnings.length, 0),
      errors: reports.reduce((s, r) => s + r.errors.length, 0),
      ok: cs.validation?.ok ?? false,
    },
    rules,
    products,
    assignments,
    registrations,
    dashboards,
    unknown,
    left,
    impact: {
      organized,
      rules: rules.length,
      products: products.length,
      dashboards: dashboards.length,
      left: pending ? left.length : null,
    },
    result: {
      reason: typeof result.reason === "string" ? result.reason : null,
      created: result.created ?? null,
      rulesAssigned: typeof result.rulesAssigned === "number" ? result.rulesAssigned : null,
      revalidated: !!reval,
    },
  };
}
