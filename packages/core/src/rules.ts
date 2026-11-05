/**
 * Classification rules: "resources from connection X with fact F = V belong to
 * org O / product P". The AI proposes rules and a human approves them. Command
 * then runs them deterministically on every sync, with no AI in the loop.
 *
 * Rules match only stable provider facts (account, host, labels), never display
 * names. PRD 8.3 forbids assigning resources on naming similarity alone.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Tx } from "@command/db";
import { RESOURCE_TYPES } from "./widgets";
import { recordAudit } from "./audit";

const FIXED_FACTS = [
  "cloudflare.accountId",
  "cloudflare.accountName",
  "docker.host",
  "docker.composeProject",
  "docker.image",
] as const;

const factKey = z.union([
  z.enum(FIXED_FACTS),
  z.string().regex(/^docker\.labels\.[A-Za-z0-9_.\-/]{1,120}$/, "Label facts look like docker.labels.<label-name>"),
]);

const condition = z.discriminatedUnion("op", [
  z.object({ fact: factKey, op: z.literal("equals"), value: z.string().min(1).max(200) }),
  z.object({ fact: factKey, op: z.literal("in"), value: z.array(z.string().min(1).max(200)).min(1).max(50) }),
]);

export const ruleMatchSchema = z
  .object({
    connectionId: z.string().startsWith("con_"),
    resourceType: z.enum(RESOURCE_TYPES).optional(),
    conditions: z.array(condition).max(10).default([]),
  })
  .strict();
export type RuleMatch = z.infer<typeof ruleMatchSchema>;

export const RULE_FACTS_HELP = {
  fixed: FIXED_FACTS,
  patterns: ["docker.labels.<label-name>"],
  note: "Rules match stable facts only. Display names and URLs can't be matched.",
};

type MatchableResource = {
  connectionId: string | null;
  type: string;
  metadata: Record<string, unknown>;
};

export function readFact(metadata: Record<string, unknown>, fact: string): string | undefined {
  const [provider, key, ...rest] = fact.split(".");
  const providerData = metadata[provider ?? ""];
  if (!providerData || typeof providerData !== "object") return undefined;
  const record = providerData as Record<string, unknown>;
  if (key === "labels" && provider === "docker") {
    const labels = record.labels;
    if (!labels || typeof labels !== "object") return undefined;
    const value = (labels as Record<string, unknown>)[rest.join(".")];
    return typeof value === "string" ? value : undefined;
  }
  const value = record[key ?? ""];
  return typeof value === "string" ? value : undefined;
}

export function ruleMatches(match: RuleMatch, resource: MatchableResource): boolean {
  if (resource.connectionId !== match.connectionId) return false;
  if (match.resourceType && resource.type !== match.resourceType) return false;
  return match.conditions.every((c) => {
    const actual = readFact(resource.metadata, c.fact);
    if (actual === undefined) return false;
    return c.op === "equals" ? actual === c.value : c.value.includes(actual);
  });
}

/** Unassigned resources a rule would claim right now. Used in previews. */
export async function previewRuleMatches(db: Tx, match: RuleMatch, limit = 50) {
  const candidates = await db
    .select({
      id: schema.resource.id,
      displayName: schema.resource.displayName,
      type: schema.resource.type,
      connectionId: schema.resource.connectionId,
      metadata: schema.resource.metadata,
    })
    .from(schema.resource)
    .where(and(isNull(schema.resource.organizationId), eq(schema.resource.connectionId, match.connectionId)));
  const matched = candidates.filter((r) => ruleMatches(match, r));
  return { count: matched.length, sample: matched.slice(0, limit).map((r) => ({ id: r.id, displayName: r.displayName, type: r.type })) };
}

/**
 * Assign every unassigned resource (optionally from one connection) that an
 * enabled rule matches. Called after each connector sync and after a change
 * set that creates rules is applied.
 */
export async function runRules(db: Tx, opts: { connectionId?: string; ruleIds?: string[] } = {}) {
  const rules = await db
    .select()
    .from(schema.rule)
    .where(eq(schema.rule.enabled, true))
    .orderBy(asc(schema.rule.priority), asc(schema.rule.createdAt));
  const parsedRules = rules
    .filter((r) => !opts.ruleIds || opts.ruleIds.includes(r.id))
    .map((r) => ({ rule: r, match: ruleMatchSchema.safeParse(r.match) }))
    .filter((r) => r.match.success)
    .map((r) => ({ rule: r.rule, match: r.match.data! }));
  if (!parsedRules.length) return { assigned: 0 };

  const conditions = [isNull(schema.resource.organizationId)];
  if (opts.connectionId) conditions.push(eq(schema.resource.connectionId, opts.connectionId));
  const unassigned = await db
    .select({
      id: schema.resource.id,
      type: schema.resource.type,
      connectionId: schema.resource.connectionId,
      metadata: schema.resource.metadata,
    })
    .from(schema.resource)
    .where(and(...conditions));

  let assigned = 0;
  for (const res of unassigned) {
    const hit = parsedRules.find((r) => ruleMatches(r.match, res));
    if (!hit) continue;
    await db
      .update(schema.resource)
      .set({
        organizationId: hit.rule.organizationId,
        productId: hit.rule.productId,
        assignedVia: "rule",
        assignedByRuleId: hit.rule.id,
        assignedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(schema.resource.id, res.id), isNull(schema.resource.organizationId)));
    await recordAudit(db, {
      via: "system",
      organizationId: hit.rule.organizationId,
      action: "resource.assigned_by_rule",
      targetType: "resource",
      targetId: res.id,
      result: "success",
      details: { ruleId: hit.rule.id, productId: hit.rule.productId },
    });
    assigned++;
  }
  return { assigned };
}

export function newRuleId() {
  return newId("rule");
}
