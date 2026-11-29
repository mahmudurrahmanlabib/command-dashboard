import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { newId, schema, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { CommandError } from "./errors";

export async function listOrganizations(db: Tx, ctx: AuthContext) {
  const ids = ctx.orgIdsWith("org:read");
  if (!ids.length) return [];
  const rows = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
      logo: schema.organization.logo,
      aiAccess: schema.organizationSettings.aiAccess,
      personalForUserId: schema.organizationSettings.personalForUserId,
    })
    .from(schema.organization)
    .leftJoin(schema.organizationSettings, eq(schema.organizationSettings.organizationId, schema.organization.id))
    .where(inArray(schema.organization.id, ids))
    // Your personal space first, then organizations by name.
    .orderBy(asc(isNull(schema.organizationSettings.personalForUserId)), schema.organization.name);
  return rows.map(({ personalForUserId, ...r }) => ({ ...r, aiAccess: r.aiAccess ?? "read_write", role: ctx.roleIn(r.id)!, personal: personalForUserId !== null }));
}

export async function ensureDefaultWorkspace(db: Tx, organizationId: string): Promise<string> {
  const [existing] = await db
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(eq(schema.workspace.organizationId, organizationId))
    .orderBy(schema.workspace.createdAt)
    .limit(1);
  if (existing) return existing.id;
  const id = newId("workspace");
  await db.insert(schema.workspace).values({ id, organizationId, name: "General", slug: "general" }).onConflictDoNothing();
  const [row] = await db
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(and(eq(schema.workspace.organizationId, organizationId), eq(schema.workspace.slug, "general")));
  return row!.id;
}

export async function listWorkspaces(db: Tx, ctx: AuthContext, organizationId?: string) {
  const ids = organizationId ? [organizationId].filter((o) => ctx.can("org:read", o)) : ctx.orgIdsWith("org:read");
  if (!ids.length) return [];
  return db
    .select({ id: schema.workspace.id, organizationId: schema.workspace.organizationId, name: schema.workspace.name, slug: schema.workspace.slug })
    .from(schema.workspace)
    .where(inArray(schema.workspace.organizationId, ids))
    .orderBy(schema.workspace.name);
}

/** PRD 8.12: per-organization AI access. Only org owners and admins can change it, and only from the UI. */
export async function setAiAccess(db: Tx, ctx: AuthContext, organizationId: string, aiAccess: "off" | "read" | "read_write") {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "AI clients can't change AI access settings");
  ctx.assert("member:manage", organizationId);
  await db
    .insert(schema.organizationSettings)
    .values({ organizationId, aiAccess, detailsInUi: true })
    // Changed in Command, so command.yaml stops overwriting it (ADR-0012).
    .onConflictDoUpdate({ target: schema.organizationSettings.organizationId, set: { aiAccess, detailsInUi: true, updatedAt: new Date() } });
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId,
    action: "organization.ai_access_changed",
    targetType: "organization",
    targetId: organizationId,
    result: "success",
    details: { aiAccess },
  });
}
