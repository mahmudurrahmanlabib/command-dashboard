/**
 * Change-set validation (PRD 8.5 step 3). Runs at proposal time to produce the
 * preview and again at approval time against the current state. It never
 * writes.
 */
import { and, inArray, sql, type AnyColumn } from "drizzle-orm";
import { newId, schema, type Tx } from "@command/db";
import type { IdKind } from "@command/db/ids";
import type { AuthContext, Permission } from "../authz";
import { layoutReferences, normalizeLayout, parseStoredLayout, toLayoutInput, type Layout } from "../layout";
import { previewRuleMatches } from "../rules";
import { slugify } from "../util";
import { operationSchema, type Operation } from "./operations";

export type OpReport = {
  index: number;
  op: string;
  ok: boolean;
  /** One line a human can read, e.g. "Assign atlasagents.test (domain) to SovereignML / AtlasAgents". */
  summary: string;
  errors: string[];
  warnings: string[];
  organizationId?: string;
  detail?: Record<string, unknown>;
};

export type ValidationReport = {
  schemaVersion: 1;
  ok: boolean;
  refs: Record<string, string>;
  operations: OpReport[];
  organizationIds: string[];
  counts: Partial<Record<Operation["op"], number>>;
};

const REF_KIND: Record<string, IdKind> = {
  create_product: "product",
  register_resource: "resource",
  create_dashboard: "dashboard",
};

type ResourceState = { id: string; organizationId: string | null; productId: string | null; displayName: string; type: string; connectionId: string | null };

export async function validateOperations(
  db: Tx,
  ctx: AuthContext,
  rawOperations: unknown[],
  opts: { refs?: Record<string, string> } = {},
): Promise<{ report: ValidationReport; resolved: unknown[] }> {
  const reports: OpReport[] = rawOperations.map((_, index) => ({ index, op: "unknown", ok: true, summary: "", errors: [], warnings: [] }));
  const fail = (i: number, message: string) => {
    reports[i]!.ok = false;
    reports[i]!.errors.push(message);
  };

  // 1. Shape.
  const parsed: (Operation | null)[] = rawOperations.map((raw, i) => {
    const op = (raw as { op?: unknown })?.op;
    if (typeof op === "string") reports[i]!.op = op;
    const result = operationSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) fail(i, `${issue.path.join(".") || "operation"}: ${issue.message}`);
      return null;
    }
    return result.data;
  });

  // 2. Allocate real ids for $refs (reused from the proposal on re-validation).
  const refs: Record<string, string> = {};
  parsed.forEach((op, i) => {
    if (!op || !("ref" in op) || !op.ref) return;
    if (refs[op.ref]) return fail(i, `Ref ${op.ref} is defined twice`);
    refs[op.ref] = opts.refs?.[op.ref] ?? newId(REF_KIND[op.op]!);
  });

  // 3. Substitute refs everywhere (except the `ref` field itself).
  const ops: (Operation | null)[] = parsed.map((op, i) => {
    if (!op) return null;
    const unknownRefs: string[] = [];
    const substituted = substituteRefs(op, refs, unknownRefs) as Operation;
    for (const r of unknownRefs) fail(i, `Unknown ref ${r}. Define it with "ref" on an earlier create_* operation`);
    return substituted;
  });

  // 4. Batch-load everything the operations refer to, restricted to what the principal can see.
  const ids = collectIds(ops);
  // Sequential on purpose: this also runs inside approval transactions, where queries share one connection.
  const resources = await (loadResources(db, ctx, ids.resourceIds));
  const products = await (ids.productIds.length
      ? db
          .select({ id: schema.product.id, organizationId: schema.product.organizationId, name: schema.product.name })
          .from(schema.product)
          .where(and(inArray(schema.product.id, ids.productIds), inArrayOrNone(schema.product.organizationId, ctx.orgIdsWith("org:read"))))
      : Promise.resolve([]));
  const dashboards = await (ids.dashboardIds.length
      ? db
          .select({
            id: schema.dashboard.id,
            organizationId: schema.dashboard.organizationId,
            title: schema.dashboard.title,
            revision: schema.dashboard.revision,
            layout: schema.dashboard.layout,
          })
          .from(schema.dashboard)
          .where(and(inArray(schema.dashboard.id, ids.dashboardIds), inArrayOrNone(schema.dashboard.organizationId, ctx.orgIdsWith("dashboard:read"))))
      : Promise.resolve([]));
  const workspaces = await (ids.workspaceIds.length
      ? db
          .select({ id: schema.workspace.id, organizationId: schema.workspace.organizationId })
          .from(schema.workspace)
          .where(inArray(schema.workspace.id, ids.workspaceIds))
      : Promise.resolve([]));
  const connections = await (ids.connectionIds.length
      ? db
          .select({ id: schema.connection.id, name: schema.connection.name, provider: schema.connection.provider })
          .from(schema.connection)
          .where(inArray(schema.connection.id, ids.connectionIds))
      : Promise.resolve([]));
  const orgs = await (ids.organizationIds.length
      ? db
          .select({ id: schema.organization.id, name: schema.organization.name })
          .from(schema.organization)
          .where(inArray(schema.organization.id, ids.organizationIds))
      : Promise.resolve([]));

  const resourceState = new Map<string, ResourceState>(resources.map((r) => [r.id, { ...r }]));
  const productState = new Map(products.map((p) => [p.id, p]));
  const dashboardState = new Map(dashboards.map((d) => [d.id, { ...d, isNew: false }]));
  const workspaceById = new Map(workspaces.map((w) => [w.id, w]));
  const connectionById = new Map(connections.map((c) => [c.id, c]));
  const orgName = (id: string) => orgs.find((o) => o.id === id)?.name ?? "an organization you can't access";
  const productName = (id: string | null | undefined) => (id ? (productState.get(id)?.name ?? id) : null);

  const existingSlugs = await loadProductSlugs(db, ops);

  const permissionError = (permission: Permission, organizationId: string): string | null => {
    if (!ctx.roleIn(organizationId)) return "Organization not found";
    if (ctx.can(permission, organizationId)) return null;
    try {
      ctx.assert(permission, organizationId);
    } catch (e) {
      return (e as Error).message;
    }
    return "You don't have permission to do that";
  };

  const checkLayoutRefs = (i: number, layout: Layout, organizationId: string) => {
    const refsInLayout = layoutReferences(layout);
    for (const rid of refsInLayout.resourceIds) {
      const r = resourceState.get(rid);
      if (!r) fail(i, `Widget refers to resource ${rid}, which wasn't found`);
      else if (r.organizationId !== organizationId) {
        fail(i, `Widget refers to "${r.displayName}", which belongs to ${r.organizationId ? orgName(r.organizationId) : "no organization (Unassigned)"}, not this dashboard's organization`);
      }
    }
    for (const pid of refsInLayout.productIds) {
      const p = productState.get(pid);
      if (!p) fail(i, `Widget refers to product ${pid}, which wasn't found`);
      else if (p.organizationId !== organizationId) fail(i, `Widget refers to product "${p.name}" from another organization`);
    }
  };

  // 5. Simulate the operations in order.
  const resolved: unknown[] = [];
  ops.forEach((op, i) => {
    const report = reports[i]!;
    if (!op) {
      resolved.push(rawOperations[i]);
      return;
    }
    switch (op.op) {
      case "create_product": {
        report.organizationId = op.organizationId;
        const err = permissionError("resource:organize", op.organizationId);
        if (err) fail(i, err);
        const slug = slugify(op.name);
        const key = `${op.organizationId}:${slug}`;
        if (existingSlugs.has(key)) fail(i, `A product named "${op.name}" already exists in ${orgName(op.organizationId)} (${existingSlugs.get(key)}). Use its id instead`);
        const id = op.ref ? refs[op.ref]! : newId("product");
        existingSlugs.set(key, id);
        productState.set(id, { id, organizationId: op.organizationId, name: op.name });
        report.summary = `Create product "${op.name}" in ${orgName(op.organizationId)}`;
        report.detail = { productId: id };
        resolved.push({ ...op, ref: op.ref });
        break;
      }
      case "assign_resource": {
        report.organizationId = op.organizationId;
        const res = resourceState.get(op.resourceId);
        if (!res) {
          fail(i, `Resource ${op.resourceId} not found`);
          report.summary = `Assign ${op.resourceId}`;
          resolved.push(op);
          break;
        }
        const err = permissionError("resource:organize", op.organizationId);
        if (err) fail(i, err);
        if (res.organizationId && res.organizationId !== op.organizationId) {
          const srcErr = permissionError("resource:organize", res.organizationId);
          if (srcErr) fail(i, `Can't move it out of ${orgName(res.organizationId)}: ${srcErr}`);
          else report.warnings.push(`Moves it out of ${orgName(res.organizationId)}`);
        }
        if (!res.organizationId && !ctx.canManageConnection(res.connectionId)) {
          fail(i, "Only people who manage this resource's connection can assign it");
        }
        if (op.productId) {
          const p = productState.get(op.productId);
          if (!p) fail(i, `Product ${op.productId} not found`);
          else if (p.organizationId !== op.organizationId) fail(i, `Product "${p.name}" belongs to another organization`);
        }
        if (res.organizationId === op.organizationId && (op.productId ?? null) === res.productId) {
          report.warnings.push("Already assigned this way, so nothing changes");
        }
        const target = [orgName(op.organizationId), productName(op.productId)].filter(Boolean).join(" / ");
        report.summary = `Assign "${res.displayName}" (${res.type}) to ${target}`;
        report.detail = { from: { organizationId: res.organizationId, productId: res.productId }, reason: op.reason };
        resourceState.set(res.id, { ...res, organizationId: op.organizationId, productId: op.productId ?? null });
        resolved.push(op);
        break;
      }
      case "register_resource": {
        report.organizationId = op.organizationId;
        const err = permissionError("resource:organize", op.organizationId);
        if (err) fail(i, err);
        if (op.productId) {
          const p = productState.get(op.productId);
          if (!p) fail(i, `Product ${op.productId} not found`);
          else if (p.organizationId !== op.organizationId) fail(i, `Product "${p.name}" belongs to another organization`);
        }
        const id = op.ref ? refs[op.ref]! : newId("resource");
        resourceState.set(id, {
          id,
          organizationId: op.organizationId,
          productId: op.productId ?? null,
          displayName: op.displayName,
          type: op.type,
          connectionId: null,
        });
        report.summary = `Register ${op.type} "${op.displayName}"${op.url ? ` (${op.url})` : ""} in ${[orgName(op.organizationId), productName(op.productId)].filter(Boolean).join(" / ")}`;
        report.warnings.push("Added by AI. It will be labeled as AI-provided, not as synced from a provider");
        report.detail = { resourceId: id };
        resolved.push(op);
        break;
      }
      case "create_dashboard": {
        report.organizationId = op.organizationId;
        const err = permissionError("dashboard:write", op.organizationId);
        if (err) fail(i, err);
        if (op.workspaceId) {
          const w = workspaceById.get(op.workspaceId);
          if (!w || w.organizationId !== op.organizationId) fail(i, `Workspace ${op.workspaceId} not found in this organization`);
        }
        const { layout, issues } = normalizeLayout(op.layout);
        for (const issue of issues) fail(i, `layout.${issue.path}: ${issue.message}`);
        if (layout) checkLayoutRefs(i, layout, op.organizationId);
        const id = op.ref ? refs[op.ref]! : newId("dashboard");
        dashboardState.set(id, { id, organizationId: op.organizationId, title: op.title, revision: 0, layout: layout ?? null, isNew: true });
        report.summary = `Create dashboard "${op.title}" in ${orgName(op.organizationId)} with ${layout?.sections.length ?? 0} sections and ${layout?.widgets.length ?? 0} widgets`;
        report.detail = { dashboardId: id };
        resolved.push(layout ? { ...op, layout: toLayoutInput(layout) } : op);
        break;
      }
      case "update_dashboard": {
        const d = dashboardState.get(op.dashboardId);
        if (!d) {
          fail(i, `Dashboard ${op.dashboardId} not found`);
          report.summary = `Update dashboard ${op.dashboardId}`;
          resolved.push(op);
          break;
        }
        report.organizationId = d.organizationId;
        const err = permissionError("dashboard:write", d.organizationId);
        if (err) fail(i, err);
        if (!d.isNew) {
          if (op.baseRevision === undefined) fail(i, `baseRevision is required. The dashboard is at revision ${d.revision}`);
          else if (op.baseRevision !== d.revision) {
            fail(i, `Conflict: the dashboard is now at revision ${d.revision}, not ${op.baseRevision}. Fetch it again and redo the change`);
            report.detail = { conflict: true, currentRevision: d.revision };
          }
        }
        let newLayout: Layout | undefined;
        if (op.layout) {
          const { layout, issues } = normalizeLayout(op.layout);
          for (const issue of issues) fail(i, `layout.${issue.path}: ${issue.message}`);
          newLayout = layout;
          if (layout) checkLayoutRefs(i, layout, d.organizationId);
        }
        const diff = newLayout ? diffLayouts(d.layout ? parseStoredLayout(d.layout) : null, newLayout) : null;
        if (diff?.removed) report.warnings.push(`Removes ${diff.removed} widget${diff.removed === 1 ? "" : "s"}`);
        const parts = [
          op.title && op.title !== d.title ? `rename to "${op.title}"` : null,
          diff ? describeDiff(diff) : null,
        ].filter(Boolean);
        report.summary = `Update dashboard "${d.title}": ${parts.join("; ") || "no visible changes"}`;
        report.detail = { ...(report.detail ?? {}), diff };
        if (newLayout) dashboardState.set(d.id, { ...d, layout: newLayout });
        resolved.push(newLayout ? { ...op, layout: toLayoutInput(newLayout) } : op);
        break;
      }
      case "create_rule": {
        report.organizationId = op.organizationId;
        const err = permissionError("resource:organize", op.organizationId);
        if (err) fail(i, err);
        const conn = connectionById.get(op.match.connectionId);
        if (!conn || !ctx.canManageConnection(op.match.connectionId)) fail(i, `Connection ${op.match.connectionId} not found`);
        if (op.productId) {
          const p = productState.get(op.productId);
          if (!p) fail(i, `Product ${op.productId} not found`);
          else if (p.organizationId !== op.organizationId) fail(i, `Product "${p.name}" belongs to another organization`);
        }
        const facts = op.match.conditions.map((c) => `${c.fact} ${c.op === "equals" ? "=" : "in"} ${Array.isArray(c.value) ? c.value.join(", ") : c.value}`);
        report.summary = `Rule "${op.name}": ${op.match.resourceType ?? "resources"} from ${conn?.name ?? op.match.connectionId}${facts.length ? ` where ${facts.join(" and ")}` : ""} → ${[orgName(op.organizationId), productName(op.productId)].filter(Boolean).join(" / ")}`;
        resolved.push(op);
        break;
      }
    }
  });

  // Rule previews need a query each, so run them after the synchronous pass.
  for (const [i, op] of ops.entries()) {
    {
      if (op?.op !== "create_rule" || !reports[i]!.ok) continue;
      const preview = await previewRuleMatches(db, op.match, 10);
      reports[i]!.detail = { ...(reports[i]!.detail ?? {}), matchesNow: preview };
      if (preview.count === 0) reports[i]!.warnings.push("Doesn't match any unassigned resource right now. It applies to future syncs");
      else reports[i]!.summary += `. Claims ${preview.count} unassigned resource${preview.count === 1 ? "" : "s"} now`;
    }
  }

  const organizationIds = [...new Set(reports.map((r) => r.organizationId).filter((x): x is string => !!x))];
  const counts: ValidationReport["counts"] = {};
  for (const op of ops) if (op) counts[op.op] = (counts[op.op] ?? 0) + 1;

  return {
    report: {
      schemaVersion: 1,
      ok: reports.every((r) => r.ok),
      refs,
      operations: reports,
      organizationIds,
      counts,
    },
    resolved,
  };
}

/* -------------------------------------------------------------------------- */

function substituteRefs(value: unknown, refs: Record<string, string>, unknownRefs: string[], key?: string): unknown {
  if (typeof value === "string") {
    if (key === "ref") return value;
    if (/^\$[a-z0-9][a-z0-9_-]{0,39}$/.test(value)) {
      if (refs[value]) return refs[value];
      unknownRefs.push(value);
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => substituteRefs(v, refs, unknownRefs));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substituteRefs(v, refs, unknownRefs, k)]));
  }
  return value;
}

function collectIds(ops: (Operation | null)[]) {
  const resourceIds = new Set<string>();
  const productIds = new Set<string>();
  const dashboardIds = new Set<string>();
  const workspaceIds = new Set<string>();
  const connectionIds = new Set<string>();
  const organizationIds = new Set<string>();
  for (const op of ops) {
    if (!op) continue;
    if ("organizationId" in op) organizationIds.add(op.organizationId);
    if ("productId" in op && op.productId) productIds.add(op.productId);
    switch (op.op) {
      case "assign_resource":
        resourceIds.add(op.resourceId);
        break;
      case "create_dashboard":
        if (op.workspaceId) workspaceIds.add(op.workspaceId);
        break;
      case "update_dashboard":
        dashboardIds.add(op.dashboardId);
        break;
      case "create_rule":
        connectionIds.add(op.match.connectionId);
        break;
    }
    if ((op.op === "create_dashboard" || op.op === "update_dashboard") && op.layout) {
      for (const w of op.layout.widgets ?? []) {
        if (w.resourceId) resourceIds.add(w.resourceId);
        const cfg = (w.config ?? {}) as Record<string, unknown>;
        if (typeof cfg.productId === "string") productIds.add(cfg.productId);
        if (Array.isArray(cfg.resourceIds)) cfg.resourceIds.forEach((r) => typeof r === "string" && resourceIds.add(r));
      }
    }
  }
  // The organization of every resource being moved also needs a name.
  return {
    resourceIds: [...resourceIds],
    productIds: [...productIds],
    dashboardIds: [...dashboardIds],
    workspaceIds: [...workspaceIds],
    connectionIds: [...connectionIds],
    organizationIds: [...organizationIds],
  };
}

async function loadResources(db: Tx, ctx: AuthContext, ids: string[]) {
  if (!ids.length) return [];
  const { visibleResourceCondition } = await import("../authz");
  return db
    .select({
      id: schema.resource.id,
      organizationId: schema.resource.organizationId,
      productId: schema.resource.productId,
      displayName: schema.resource.displayName,
      type: schema.resource.type,
      connectionId: schema.resource.connectionId,
    })
    .from(schema.resource)
    .where(and(inArray(schema.resource.id, ids), visibleResourceCondition(ctx)));
}

async function loadProductSlugs(db: Tx, ops: (Operation | null)[]) {
  const orgIds = [...new Set(ops.filter((o) => o?.op === "create_product").map((o) => (o as { organizationId: string }).organizationId))];
  const map = new Map<string, string>();
  if (!orgIds.length) return map;
  const rows = await db
    .select({ id: schema.product.id, organizationId: schema.product.organizationId, slug: schema.product.slug })
    .from(schema.product)
    .where(inArray(schema.product.organizationId, orgIds));
  for (const r of rows) map.set(`${r.organizationId}:${r.slug}`, r.id);
  return map;
}

function inArrayOrNone(column: AnyColumn, values: string[]) {
  return values.length ? inArray(column, values) : sql`false`;
}

export type LayoutDiff = { added: number; removed: number; moved: number; changed: number; sectionsAdded: number; sectionsRemoved: number };

export function diffLayouts(before: Layout | null, after: Layout): LayoutDiff {
  const old = new Map((before?.widgets ?? []).map((w) => [w.id, w]));
  const now = new Map(after.widgets.map((w) => [w.id, w]));
  let added = 0;
  let moved = 0;
  let changed = 0;
  for (const [id, w] of now) {
    const prev = old.get(id);
    if (!prev) added++;
    else if (prev.sectionId !== w.sectionId) moved++;
    else if (JSON.stringify(prev.config) !== JSON.stringify(w.config) || JSON.stringify(prev.position) !== JSON.stringify(w.position) || prev.title !== w.title) changed++;
  }
  const removed = [...old.keys()].filter((id) => !now.has(id)).length;
  const oldSections = new Set((before?.sections ?? []).map((s) => s.id));
  const newSections = new Set(after.sections.map((s) => s.id));
  return {
    added,
    removed,
    moved,
    changed,
    sectionsAdded: [...newSections].filter((s) => !oldSections.has(s)).length,
    sectionsRemoved: [...oldSections].filter((s) => !newSections.has(s)).length,
  };
}

function describeDiff(d: LayoutDiff): string {
  const parts: string[] = [];
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  if (d.sectionsAdded) parts.push(`add ${n(d.sectionsAdded, "section")}`);
  if (d.sectionsRemoved) parts.push(`remove ${n(d.sectionsRemoved, "section")}`);
  if (d.added) parts.push(`add ${n(d.added, "widget")}`);
  if (d.moved) parts.push(`move ${n(d.moved, "widget")}`);
  if (d.changed) parts.push(`rearrange or edit ${n(d.changed, "widget")}`);
  if (d.removed) parts.push(`remove ${n(d.removed, "widget")}`);
  return parts.join(", ") || "no layout changes";
}
