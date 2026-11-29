/**
 * Read-only share links and embeds for dashboards.
 *
 * A link carries a random 256-bit token; only its SHA-256 hash is stored, so
 * the database alone can't open a dashboard. Opening a link builds a share
 * context (AuthContext.forShare): one organization, one dashboard, read-only,
 * financial data only when the link was made with it. A link stops working
 * when it's revoked, when it expires, or when the person who made it can no
 * longer share that dashboard (left the organization, lost the role, blocked).
 * Shared data is reduced further: no meeting links, locations, descriptions or
 * attendees, no raw sync errors, no account names. Owners and admins create
 * links (dashboard:share). Never available to AI clients.
 */
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { newId, schema, type Tx } from "@command/db";
import { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { searchResources } from "./catalog";
import { getDashboard } from "./dashboards";
import { CommandError, notFound } from "./errors";
import type { Issues, Uptime } from "./health";
import { getRecentlyResolvedIncidents, getResourceHealthContext, type ResolvedIncident } from "./home";

const MAX_ACTIVE_PER_DASHBOARD = 20;
const VIEW_TOUCH_MS = 5 * 60_000;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** Tokens are 43 url-safe characters; anything else can't be one. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const createShareSchema = z.object({
  dashboardId: z.string().min(1),
  label: z.string().trim().max(80).optional(),
  allowEmbed: z.boolean().default(false),
  includeFinancial: z.boolean().default(false),
  /** Days until the link stops working; omitted = until revoked. */
  expiresInDays: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).optional(),
});

export type DashboardShareView = {
  id: string;
  label: string | null;
  allowEmbed: boolean;
  includeFinancial: boolean;
  createdAt: Date;
  createdBy: string | null;
  expiresAt: Date | null;
  lastViewedAt: Date | null;
  status: "active" | "expired" | "revoked";
};

async function dashboardOrg(db: Tx, ctx: AuthContext, dashboardId: string) {
  const [row] = await db.select({ id: schema.dashboard.id, organizationId: schema.dashboard.organizationId, title: schema.dashboard.title }).from(schema.dashboard).where(eq(schema.dashboard.id, dashboardId));
  if (!row || !ctx.can("dashboard:read", row.organizationId)) throw notFound("Dashboard");
  return row;
}

/** Make a share link. The token is returned once and never stored. */
export async function createDashboardShare(db: Tx, ctx: AuthContext, input: z.input<typeof createShareSchema>): Promise<{ id: string; token: string }> {
  const data = createShareSchema.parse(input);
  if (ctx.principal.via === "mcp" || ctx.principal.share) throw new CommandError("forbidden", "Share links are made by people in Command");
  const d = await dashboardOrg(db, ctx, data.dashboardId);
  ctx.assert("dashboard:share", d.organizationId);
  if (data.includeFinancial && !ctx.can("finance:read", d.organizationId)) throw new CommandError("forbidden", "You can't share financial data in this organization");

  const now = new Date();
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.dashboardShare)
    .where(and(eq(schema.dashboardShare.dashboardId, d.id), isNull(schema.dashboardShare.revokedAt), or(isNull(schema.dashboardShare.expiresAt), gt(schema.dashboardShare.expiresAt, now))));
  if (n >= MAX_ACTIVE_PER_DASHBOARD) throw new CommandError("invalid", `A dashboard can have at most ${MAX_ACTIVE_PER_DASHBOARD} active share links. Revoke one first.`);

  const token = randomBytes(32).toString("base64url");
  const id = newId("dashboardShare");
  await db.insert(schema.dashboardShare).values({
    id,
    dashboardId: d.id,
    tokenHash: sha256(token),
    label: data.label || null,
    allowEmbed: data.allowEmbed,
    includeFinancial: data.includeFinancial,
    createdByUserId: ctx.principal.userId,
    createdAt: now,
    expiresAt: data.expiresInDays ? new Date(now.getTime() + data.expiresInDays * 86_400_000) : null,
  });
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: d.organizationId,
    action: "dashboard.share_created",
    targetType: "dashboard",
    targetId: d.id,
    result: "success",
    details: { shareId: id, allowEmbed: data.allowEmbed, includeFinancial: data.includeFinancial, expiresInDays: data.expiresInDays ?? null },
  });
  return { id, token };
}

/** A dashboard's share links, newest first. Only for people who may share it. */
export async function listDashboardShares(db: Tx, ctx: AuthContext, dashboardId: string): Promise<DashboardShareView[]> {
  const d = await dashboardOrg(db, ctx, dashboardId);
  if (!ctx.can("dashboard:share", d.organizationId)) return [];
  const rows = await db
    .select({ s: schema.dashboardShare, createdBy: schema.user.name })
    .from(schema.dashboardShare)
    .leftJoin(schema.user, eq(schema.user.id, schema.dashboardShare.createdByUserId))
    .where(eq(schema.dashboardShare.dashboardId, d.id))
    .orderBy(desc(schema.dashboardShare.createdAt));
  const now = Date.now();
  return rows.map(({ s, createdBy }) => ({
    id: s.id,
    label: s.label,
    allowEmbed: s.allowEmbed,
    includeFinancial: s.includeFinancial,
    createdAt: s.createdAt,
    createdBy,
    expiresAt: s.expiresAt,
    lastViewedAt: s.lastViewedAt,
    status: s.revokedAt ? "revoked" : s.expiresAt && s.expiresAt.getTime() <= now ? "expired" : "active",
  }));
}

/** Stop a link working, at once and for good. */
export async function revokeDashboardShare(db: Tx, ctx: AuthContext, shareId: string) {
  const [s] = await db.select().from(schema.dashboardShare).where(eq(schema.dashboardShare.id, shareId));
  if (!s) throw notFound("Share link");
  const d = await dashboardOrg(db, ctx, s.dashboardId).catch(() => {
    throw notFound("Share link");
  });
  ctx.assert("dashboard:share", d.organizationId);
  if (s.revokedAt) return;
  await db.update(schema.dashboardShare).set({ revokedAt: new Date() }).where(eq(schema.dashboardShare.id, s.id));
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: d.organizationId,
    action: "dashboard.share_revoked",
    targetType: "dashboard",
    targetId: d.id,
    result: "success",
    details: { shareId: s.id },
  });
}

/**
 * Resolve a token to its share and a share context, or not_found. Every failure
 * looks the same to the caller: unknown, revoked, expired, embed not allowed,
 * or the maker can no longer share it.
 */
async function openShare(db: Tx, token: string, opts: { embed?: boolean }) {
  if (!TOKEN_RE.test(token)) throw notFound("Dashboard");
  const now = new Date();
  const [row] = await db
    .select({ s: schema.dashboardShare, organizationId: schema.dashboard.organizationId, banned: schema.user.banned })
    .from(schema.dashboardShare)
    .innerJoin(schema.dashboard, eq(schema.dashboard.id, schema.dashboardShare.dashboardId))
    .innerJoin(schema.user, eq(schema.user.id, schema.dashboardShare.createdByUserId))
    .where(and(eq(schema.dashboardShare.tokenHash, sha256(token)), isNull(schema.dashboardShare.revokedAt), or(isNull(schema.dashboardShare.expiresAt), gt(schema.dashboardShare.expiresAt, now))));
  if (!row || row.banned || (opts.embed && !row.s.allowEmbed)) throw notFound("Dashboard");

  // The link is only as good as its maker's current access.
  const maker = await AuthContext.load(db, { userId: row.s.createdByUserId, via: "ui", isInstanceAdmin: false });
  if (!maker.can("dashboard:share", row.organizationId)) throw notFound("Dashboard");
  const includeFinancial = row.s.includeFinancial && maker.can("finance:read", row.organizationId);

  await db
    .update(schema.dashboardShare)
    .set({ lastViewedAt: now })
    .where(and(eq(schema.dashboardShare.id, row.s.id), or(isNull(schema.dashboardShare.lastViewedAt), lt(schema.dashboardShare.lastViewedAt, new Date(now.getTime() - VIEW_TOUCH_MS)))));

  const ctx = AuthContext.forShare({ id: row.s.id, dashboardId: row.s.dashboardId, organizationId: row.organizationId, includeFinancial });
  return { share: row.s, organizationId: row.organizationId, ctx, includeFinancial };
}

/** Everything a shared (or embedded) dashboard needs to render, read-only. */
export async function getSharedDashboard(db: Tx, token: string, opts: { embed?: boolean; timeZone?: string; days?: number } = {}) {
  const { share, organizationId, ctx, includeFinancial } = await openShare(db, token, opts);
  const d = await getDashboard(db, ctx, share.dashboardId, { timeZone: opts.timeZone, days: opts.days });
  const [org] = await db.select({ id: schema.organization.id, name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, organizationId));

  const { layout, data } = d;
  const productWidgets = layout.widgets.some((w) => w.type === "product-summary");
  const productResources: Record<string, { id: string; name: string; type: string; status: "active" | "missing" }[]> = {};
  if (productWidgets) {
    const { items } = await searchResources(db, ctx, { organizationId, limit: 200 });
    for (const r of items) if (r.productId) (productResources[r.productId] ??= []).push({ id: r.id, name: r.displayName, type: r.type, status: r.status });
  }
  const issueWidgets = layout.widgets.filter((w) => w.type === "issues");
  const resolvedLists = await Promise.all(
    issueWidgets.map((w) => getRecentlyResolvedIncidents(db, ctx, { organizationId, productId: (w.config as { productId?: string }).productId }, { days: (data.health[w.id] as Issues | undefined)?.days ?? 7, limit: 3 })),
  );
  const resolved: Record<string, ResolvedIncident[]> = Object.fromEntries(issueWidgets.map((w, i) => [w.id, resolvedLists[i]!]));
  const downIds = layout.widgets.flatMap((w) => (w.type === "uptime" ? ((data.health[w.id] as Uptime | undefined)?.resources ?? []).filter((r) => !r.lastOk).map((r) => r.id) : []));
  const healthContext = await getResourceHealthContext(db, ctx, downIds);
  // Uploaded logos are served to signed-in people only; shared views show monograms.
  for (const p of Object.values(data.products)) p.logo = null;
  const noIcons = <T extends { icon: string | null; productIcon: string | null }>(r: T): T => ({ ...r, icon: null, productIcon: null });
  for (const [id, r] of Object.entries(data.resources)) data.resources[id] = noIcons(r);
  for (const [id, rows] of Object.entries(data.lists)) data.lists[id] = rows.map(noIcons);

  return {
    share: { id: share.id, label: share.label, includeFinancial, embed: !!opts.embed },
    dashboard: { id: d.dashboard.id, title: d.dashboard.title, updatedAt: d.dashboard.updatedAt },
    org: { id: organizationId, name: org?.name ?? "Organization" },
    layout,
    data,
    productResources,
    resolved,
    healthContext,
  };
}
