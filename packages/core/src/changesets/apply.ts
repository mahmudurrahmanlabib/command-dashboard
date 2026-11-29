/**
 * Change-set lifecycle: propose → (human) approve | reject → applied | conflict.
 *
 * AI clients can only propose. Approval is human-only and happens in Command's
 * UI, so it works the same with every AI client and every approval leaves an
 * audit record (PRD 8.5).
 */
import { and, eq, sql } from "drizzle-orm";
import { newId, schema, type Database, type Tx } from "@command/db";
import { AuthContext, type Principal } from "../authz";
import { recordAudit } from "../audit";
import { CommandError, notFound } from "../errors";
import { normalizeLayout } from "../layout";
import { moveResourceIcon } from "../logos";
import { runRules } from "../rules";
import { slugify } from "../util";
import { ensureDefaultWorkspace } from "../orgs";
import { operationSchema, proposalSchema, type Operation } from "./operations";
import { validateOperations, type ValidationReport } from "./validate";

type StoredValidation = ValidationReport & {
  principal: { via: Principal["via"]; clientId?: string; scopes?: string[] };
};

export type ChangeSetView = {
  id: string;
  title: string;
  summary: string | null;
  status: string;
  createdAt: Date;
  createdVia: string;
  createdByUserId: string;
  createdByClientId: string | null;
  validation: StoredValidation;
  result: unknown;
  reviewPath: string;
};

function toView(row: typeof schema.changeSet.$inferSelect): ChangeSetView {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    status: row.status,
    createdAt: row.createdAt,
    createdVia: row.createdVia,
    createdByUserId: row.createdByUserId,
    createdByClientId: row.createdByClientId,
    validation: row.validation as StoredValidation,
    result: row.result,
    reviewPath: `/inbox/${row.id}`,
  };
}

export async function proposeChangeSet(db: Database, ctx: AuthContext, input: unknown): Promise<ChangeSetView & { deduplicated: boolean }> {
  const proposal = proposalSchema.parse(input);
  const { principal } = ctx;

  if (proposal.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(schema.changeSet)
      .where(and(eq(schema.changeSet.createdByUserId, principal.userId), eq(schema.changeSet.idempotencyKey, proposal.idempotencyKey)));
    if (existing) return { ...toView(existing), deduplicated: true };
  }

  const { report, resolved } = await validateOperations(db, ctx, proposal.operations);
  const validation: StoredValidation = {
    ...report,
    principal: {
      via: principal.via,
      ...(principal.clientId ? { clientId: principal.clientId } : {}),
      ...(principal.scopes ? { scopes: [...principal.scopes] } : {}),
    },
  };

  const id = newId("changeSet");
  const [row] = await db
    .insert(schema.changeSet)
    .values({
      id,
      title: proposal.title,
      summary: proposal.summary,
      status: report.ok ? "pending" : "invalid",
      operations: resolved,
      validation,
      organizationIds: report.organizationIds,
      createdByUserId: principal.userId,
      createdVia: principal.via,
      createdByClientId: principal.clientId,
      idempotencyKey: proposal.idempotencyKey,
    })
    .returning();

  await recordAudit(db, {
    actorUserId: principal.userId,
    actorClientId: principal.clientId,
    via: principal.via,
    action: "changeset.proposed",
    targetType: "change_set",
    targetId: id,
    result: report.ok ? "success" : "failed",
    details: { title: proposal.title, counts: report.counts, organizationIds: report.organizationIds },
  });
  return { ...toView(row!), deduplicated: false };
}

/** Change sets are visible to their creator, and to reviewers in every organization they touch. */
export async function getChangeSet(db: Tx, ctx: AuthContext, id: string): Promise<ChangeSetView> {
  const [row] = await db.select().from(schema.changeSet).where(eq(schema.changeSet.id, id));
  if (!row || !canSee(ctx, row)) throw notFound("Change set");
  return toView(row);
}

export async function listChangeSets(db: Tx, ctx: AuthContext, opts: { status?: string; limit?: number } = {}) {
  const rows = await db
    .select()
    .from(schema.changeSet)
    .where(opts.status ? eq(schema.changeSet.status, opts.status as never) : undefined)
    .orderBy(sql`${schema.changeSet.createdAt} desc`)
    .limit(200);
  return rows.filter((r) => canSee(ctx, r)).slice(0, opts.limit ?? 50).map(toView);
}

function canSee(ctx: AuthContext, row: typeof schema.changeSet.$inferSelect) {
  if (row.createdByUserId === ctx.principal.userId) return true;
  if (ctx.principal.via === "mcp") return false;
  return row.organizationIds.length > 0 && row.organizationIds.every((o) => ctx.can("changeset:review", o));
}

export async function rejectChangeSet(db: Database, reviewer: AuthContext, id: string, reason?: string) {
  assertHumanReviewer(reviewer);
  const cs = await getChangeSet(db, reviewer, id);
  if (cs.status !== "pending") throw new CommandError("conflict", `This change set is already ${cs.status}`);
  await db
    .update(schema.changeSet)
    .set({ status: "rejected", reviewedByUserId: reviewer.principal.userId, reviewedAt: new Date(), result: { reason: reason ?? null } })
    .where(and(eq(schema.changeSet.id, id), eq(schema.changeSet.status, "pending")));
  await recordAudit(db, {
    actorUserId: reviewer.principal.userId,
    via: reviewer.principal.via,
    action: "changeset.rejected",
    targetType: "change_set",
    targetId: id,
    result: "success",
    details: { reason },
  });
}

class ApplyConflict extends Error {}

export type ApplyResult = { status: "applied" | "conflict" | "invalid"; report?: ValidationReport; created: Record<string, string[]>; rulesAssigned: number };

/**
 * Approve and apply. The proposal is re-validated with the PROPOSER's
 * principal as it was (same AI client, same scopes) against the current
 * state, so approval never widens what the AI was allowed to do. If the AI's
 * org access was switched off in the meantime, the change set doesn't apply.
 */
export async function approveChangeSet(db: Database, reviewer: AuthContext, id: string): Promise<ApplyResult> {
  assertHumanReviewer(reviewer);
  const [row] = await db.select().from(schema.changeSet).where(eq(schema.changeSet.id, id));
  if (!row || !canSee(reviewer, row)) throw notFound("Change set");
  if (row.status !== "pending") throw new CommandError("conflict", `This change set is already ${row.status}`);
  if (row.createdByUserId !== reviewer.principal.userId) {
    // Phase 0 policy: you approve what your own AI proposed. See ADR-0005.
    throw new CommandError("forbidden", "Only the person whose AI proposed this change set can approve it");
  }

  const stored = row.validation as StoredValidation;
  const proposer: Principal = {
    userId: row.createdByUserId,
    via: stored.principal.via,
    ...(stored.principal.clientId ? { clientId: stored.principal.clientId } : {}),
    ...(stored.principal.scopes ? { scopes: new Set(stored.principal.scopes) } : {}),
    isInstanceAdmin: reviewer.principal.isInstanceAdmin,
  };

  try {
    const outcome = await db.transaction(async (tx) => {
      // Lock the row so two approvals can't race.
      const [locked] = await tx.select().from(schema.changeSet).where(eq(schema.changeSet.id, id)).for("update");
      if (!locked || locked.status !== "pending") throw new CommandError("conflict", "This change set was already handled");

      const ctx = await AuthContext.load(tx, proposer);
      const { report } = await validateOperations(tx, ctx, row.operations, { refs: stored.refs });
      if (!report.ok) {
        const isConflict = report.operations.some((o) => (o.detail as { conflict?: boolean } | undefined)?.conflict);
        await tx
          .update(schema.changeSet)
          .set({ status: isConflict ? "conflict" : "invalid", reviewedByUserId: reviewer.principal.userId, reviewedAt: new Date(), result: { revalidation: report } })
          .where(eq(schema.changeSet.id, id));
        return { status: isConflict ? ("conflict" as const) : ("invalid" as const), report, created: {}, rulesAssigned: 0 };
      }

      const created = await executeOperations(tx, proposer, row.id, row.operations.map((o) => operationSchema.parse(o)), stored.refs);
      const ruleRun = created.rule.length ? await runRules(tx, { ruleIds: created.rule }) : { assigned: 0 };

      await tx
        .update(schema.changeSet)
        .set({ status: "applied", reviewedByUserId: reviewer.principal.userId, reviewedAt: new Date(), appliedAt: new Date(), result: { created, rulesAssigned: ruleRun.assigned } })
        .where(eq(schema.changeSet.id, id));
      await recordAudit(tx, {
        actorUserId: reviewer.principal.userId,
        actorClientId: row.createdByClientId,
        via: reviewer.principal.via,
        action: "changeset.applied",
        targetType: "change_set",
        targetId: id,
        result: "success",
        details: { proposedVia: row.createdVia, created, rulesAssigned: ruleRun.assigned },
      });
      return { status: "applied" as const, created, rulesAssigned: ruleRun.assigned };
    });
    return outcome;
  } catch (e) {
    if (e instanceof ApplyConflict) {
      await db
        .update(schema.changeSet)
        .set({ status: "conflict", reviewedByUserId: reviewer.principal.userId, reviewedAt: new Date(), result: { error: e.message } })
        .where(eq(schema.changeSet.id, id));
      return { status: "conflict", created: {}, rulesAssigned: 0 };
    }
    throw e;
  }
}

function assertHumanReviewer(ctx: AuthContext) {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "Change sets are approved by a person in Command, not by an AI client");
}

async function executeOperations(tx: Tx, proposer: Principal, changeSetId: string, ops: Operation[], refs: Record<string, string>) {
  const created: Record<"product" | "resource" | "dashboard" | "rule", string[]> = { product: [], resource: [], dashboard: [], rule: [] };
  const audit = (organizationId: string | null, action: string, targetType: string, targetId: string, details: Record<string, unknown> = {}) =>
    recordAudit(tx, {
      actorUserId: proposer.userId,
      actorClientId: proposer.clientId,
      via: proposer.via,
      organizationId,
      action,
      targetType,
      targetId,
      result: "success",
      details: { changeSetId, ...details },
    });
  const now = new Date();

  for (const op of ops) {
    switch (op.op) {
      case "create_product": {
        const id = op.ref ? refs[op.ref]! : newId("product");
        await tx.insert(schema.product).values({
          id,
          organizationId: op.organizationId,
          name: op.name,
          slug: slugify(op.name),
          description: op.description,
          icon: op.icon,
          color: op.color,
        });
        created.product.push(id);
        await audit(op.organizationId, "product.created", "product", id, { name: op.name });
        break;
      }
      case "assign_resource": {
        await tx
          .update(schema.resource)
          .set({
            organizationId: op.organizationId,
            productId: op.productId ?? null,
            assignedVia: proposer.via === "mcp" ? "ai" : "manual",
            assignedByRuleId: null,
            assignedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.resource.id, op.resourceId))
          .returning({ icon: schema.resource.icon })
          .then(([moved]) => moveResourceIcon(tx, moved?.icon, op.organizationId));
        await audit(op.organizationId, "resource.assigned", "resource", op.resourceId, { productId: op.productId, reason: op.reason });
        break;
      }
      case "register_resource": {
        const id = op.ref ? refs[op.ref]! : newId("resource");
        await tx.insert(schema.resource).values({
          id,
          type: op.type,
          displayName: op.displayName,
          url: op.url,
          description: op.description,
          source: proposer.via === "mcp" ? "ai" : "manual",
          organizationId: op.organizationId,
          productId: op.productId ?? null,
          assignedVia: proposer.via === "mcp" ? "ai" : "manual",
          assignedAt: now,
          createdByUserId: proposer.userId,
          createdVia: proposer.via,
          createdByClientId: proposer.clientId,
        });
        created.resource.push(id);
        await audit(op.organizationId, "resource.registered", "resource", id, { type: op.type });
        break;
      }
      case "create_dashboard": {
        const id = op.ref ? refs[op.ref]! : newId("dashboard");
        const workspaceId = op.workspaceId ?? (await ensureDefaultWorkspace(tx, op.organizationId));
        const { layout } = normalizeLayout(op.layout);
        if (!layout) throw new CommandError("invalid", "Layout became invalid");
        await tx.insert(schema.dashboard).values({
          id,
          organizationId: op.organizationId,
          workspaceId,
          title: op.title,
          description: op.description,
          layout,
          revision: 1,
          createdByUserId: proposer.userId,
        });
        await tx.insert(schema.dashboardVersion).values({
          id: newId("dashboardVersion"),
          dashboardId: id,
          revision: 1,
          layout,
          title: op.title,
          createdByUserId: proposer.userId,
          createdVia: proposer.via,
          changeSetId,
        });
        created.dashboard.push(id);
        await audit(op.organizationId, "dashboard.created", "dashboard", id, { title: op.title });
        break;
      }
      case "update_dashboard": {
        const [current] = await tx.select().from(schema.dashboard).where(eq(schema.dashboard.id, op.dashboardId)).for("update");
        if (!current) throw new ApplyConflict("Dashboard disappeared");
        const createdHere = created.dashboard.includes(op.dashboardId);
        if (!createdHere && op.baseRevision !== current.revision) throw new ApplyConflict(`Dashboard is at revision ${current.revision}`);
        const layout = op.layout ? normalizeLayout(op.layout).layout : (current.layout as never);
        if (!layout) throw new CommandError("invalid", "Layout became invalid");
        const nextRevision = current.revision + 1;
        const updated = await tx
          .update(schema.dashboard)
          .set({ layout, title: op.title ?? current.title, description: op.description ?? current.description, revision: nextRevision, updatedAt: now })
          .where(and(eq(schema.dashboard.id, current.id), eq(schema.dashboard.revision, current.revision)))
          .returning({ id: schema.dashboard.id });
        if (!updated.length) throw new ApplyConflict("Dashboard changed during apply");
        await tx.insert(schema.dashboardVersion).values({
          id: newId("dashboardVersion"),
          dashboardId: current.id,
          revision: nextRevision,
          layout,
          title: op.title ?? current.title,
          createdByUserId: proposer.userId,
          createdVia: proposer.via,
          changeSetId,
        });
        await audit(current.organizationId, "dashboard.updated", "dashboard", current.id, { revision: nextRevision });
        break;
      }
      case "create_rule": {
        const id = newId("rule");
        await tx.insert(schema.rule).values({
          id,
          organizationId: op.organizationId,
          productId: op.productId ?? null,
          name: op.name,
          match: op.match,
          priority: op.priority ?? 100,
          createdByUserId: proposer.userId,
          createdVia: proposer.via,
          changeSetId,
        });
        created.rule.push(id);
        await audit(op.organizationId, "rule.created", "rule", id, { name: op.name });
        break;
      }
    }
  }
  return created;
}
