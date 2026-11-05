/**
 * Change-set operations, schema version 1. This is the typed, versioned
 * contract AI clients write to (PRD 8.4, 8.7). A change set is an ordered list
 * of these operations. It's validated and previewed when proposed, and runs
 * only after a human approves it in Command.
 *
 * Objects created earlier in the same change set are referenced with "$refs",
 * e.g. create_product { ref: "$atlas" } and then assign_resource { productId: "$atlas" }.
 */
import { z } from "zod";
import { layoutInputSchema } from "../layout";
import { ruleMatchSchema } from "../rules";
import { RESOURCE_TYPES } from "../widgets";

export const CHANGESET_SCHEMA_VERSION = 1;

export const refSchema = z
  .string()
  .regex(/^\$[a-z0-9][a-z0-9_-]{0,39}$/, 'Refs look like "$atlas-agents"');
const orgId = z.string().min(1).max(64);
const idOrRef = (prefix: string) => z.union([z.string().startsWith(`${prefix}_`).max(40), refSchema]);
const httpUrl = z
  .string()
  .max(2048)
  .refine((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "Must be an http(s) URL");

export const createProductOp = z
  .object({
    op: z.literal("create_product"),
    ref: refSchema.optional(),
    organizationId: orgId,
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    icon: z.string().max(40).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  })
  .strict();

export const assignResourceOp = z
  .object({
    op: z.literal("assign_resource"),
    resourceId: z.string().startsWith("res_"),
    organizationId: orgId,
    productId: idOrRef("prd").nullable().optional(),
    /** Why the AI thinks so, from observable metadata. Shown to the reviewer. */
    reason: z.string().max(300).optional(),
  })
  .strict();

export const registerResourceOp = z
  .object({
    op: z.literal("register_resource"),
    ref: refSchema.optional(),
    organizationId: orgId,
    productId: idOrRef("prd").nullable().optional(),
    type: z.enum(RESOURCE_TYPES),
    displayName: z.string().trim().min(1).max(120),
    url: httpUrl.optional(),
    description: z.string().trim().max(500).optional(),
  })
  .strict();

export const createDashboardOp = z
  .object({
    op: z.literal("create_dashboard"),
    ref: refSchema.optional(),
    organizationId: orgId,
    workspaceId: z.string().startsWith("wsp_").optional(),
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).optional(),
    layout: layoutInputSchema,
  })
  .strict();

export const updateDashboardOp = z
  .object({
    op: z.literal("update_dashboard"),
    dashboardId: idOrRef("dsh"),
    /** Required for existing dashboards. The update conflicts if someone changed it in the meantime. */
    baseRevision: z.number().int().min(1).optional(),
    title: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(300).optional(),
    /** The complete new layout. Widgets left out are removed. */
    layout: layoutInputSchema.optional(),
  })
  .strict();

export const createRuleOp = z
  .object({
    op: z.literal("create_rule"),
    organizationId: orgId,
    productId: idOrRef("prd").nullable().optional(),
    name: z.string().trim().min(1).max(120),
    match: ruleMatchSchema,
    priority: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

export const operationSchema = z.discriminatedUnion("op", [
  createProductOp,
  assignResourceOp,
  registerResourceOp,
  createDashboardOp,
  updateDashboardOp,
  createRuleOp,
]);
export type Operation = z.infer<typeof operationSchema>;
export type OperationKind = Operation["op"];

export const MAX_OPERATIONS = 500;

export const proposalSchema = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(2000).optional(),
  idempotencyKey: z.string().min(8).max(100).optional(),
  operations: z.array(z.unknown()).min(1).max(MAX_OPERATIONS),
});
export type Proposal = z.infer<typeof proposalSchema>;
