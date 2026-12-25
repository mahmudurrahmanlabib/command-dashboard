/**
 * Authorization. Every organization-scoped read and write goes through here,
 * whether it arrives from the browser, the REST API or MCP (PRD FR-RBAC-001,
 * AC-11). Effective permission = role permission ∩ token scopes ∩ the org's AI
 * access setting (for MCP).
 */
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import type { McpScope } from "./scopes";
import { CommandError, forbidden } from "./errors";

export const ORG_ROLES = ["owner", "admin", "editor", "member", "viewer"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export type Permission =
  | "org:read"
  | "org:update"
  | "dashboard:read"
  | "dashboard:write"
  | "resource:read"
  | "resource:organize"
  | "connection:read"
  | "connection:manage"
  | "member:manage"
  | "changeset:review"
  /** Revenue, MRR, costs and payments. Not for members and viewers, and never for AI clients. */
  | "finance:read"
  /** Enter metric values by hand (manual metrics). */
  | "metrics:write"
  /** See the organization's connected calendars and their events. */
  | "calendar:read"
  /** Create, change and cancel events, and tag them with a business or product. */
  | "calendar:write"
  /** See the organization's content calendar: posts, tasks and ideas. */
  | "content:read"
  /** Add and change what's on the content calendar. */
  | "content:write"
  /** Create read-only share links and embeds for dashboards. */
  | "dashboard:share";

const ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>> = {
  owner: new Set<Permission>([
    "org:read",
    "org:update",
    "dashboard:read",
    "dashboard:write",
    "resource:read",
    "resource:organize",
    "connection:read",
    "connection:manage",
    "member:manage",
    "changeset:review",
    "finance:read",
    "metrics:write",
    "calendar:read",
    "calendar:write",
    "content:read",
    "content:write",
    "dashboard:share",
  ]),
  admin: new Set<Permission>([
    "org:read",
    "org:update",
    "dashboard:read",
    "dashboard:write",
    "resource:read",
    "resource:organize",
    "connection:read",
    "connection:manage",
    "member:manage",
    "changeset:review",
    "finance:read",
    "metrics:write",
    "calendar:read",
    "calendar:write",
    "content:read",
    "content:write",
    "dashboard:share",
  ]),
  editor: new Set<Permission>([
    "org:read",
    "dashboard:read",
    "dashboard:write",
    "resource:read",
    "resource:organize",
    "connection:read",
    "changeset:review",
    "finance:read",
    "metrics:write",
    "calendar:read",
    "calendar:write",
    "content:read",
    "content:write",
  ]),
  member: new Set<Permission>(["org:read", "dashboard:read", "resource:read", "calendar:read", "content:read"]),
  viewer: new Set<Permission>(["org:read", "dashboard:read", "resource:read", "calendar:read", "content:read"]),
};

/** The scope an AI token needs for each permission. Permissions with no entry can't be used over MCP at all. */
const PERMISSION_SCOPE: Partial<Record<Permission, McpScope>> = {
  "org:read": "resource:read",
  "dashboard:read": "dashboard:read",
  "dashboard:write": "dashboard:write",
  "resource:read": "resource:read",
  "resource:organize": "resource:organize",
  "connection:read": "integration:metadata:read",
  "content:read": "content:read",
  // The one permission AI clients write with directly, without a change set (ADR-0019).
  "content:write": "content:write",
  // org:update, connection:manage, member:manage and changeset:review are never available
  // to AI clients. Approving a change set is human-only by design. Neither are financial
  // data, calendars or share links (finance:*, metrics:write, calendar:*, dashboard:share).
};

const WRITE_PERMISSIONS = new Set<Permission>(["dashboard:write", "resource:organize", "content:write"]);

export type Principal = {
  userId: string;
  via: "ui" | "api" | "mcp" | "system";
  /** OAuth client id of the AI assistant, kept apart from the user identity. */
  clientId?: string;
  /** undefined = a first-party session with the user's full role permissions. */
  scopes?: ReadonlySet<string>;
  isInstanceAdmin: boolean;
  /**
   * Set only for someone opening a dashboard share link: no user, read-only, one
   * organization, one dashboard. See AuthContext.forShare.
   */
  share?: { id: string; dashboardId: string };
};

type Membership = { organizationId: string; role: OrgRole; aiAccess: "off" | "read" | "read_write" };

/**
 * Per-request authorization context. It loads memberships once, then answers
 * permission questions synchronously.
 */
export class AuthContext {
  private constructor(
    public readonly principal: Principal,
    private readonly memberships: Map<string, Membership>,
    private readonly managedConnectionIds: Set<string>,
    /** A share link's fixed permissions, instead of a role's. */
    private readonly shareAllows?: ReadonlySet<Permission>,
  ) {}

  /**
   * The context behind a dashboard share link (anyone holding the link). It can
   * read one organization's dashboard data and nothing else: no writes, no
   * connection settings, no Unassigned resources, financial data only when the
   * link was created with it. Built by core only (see dashboard-shares.ts).
   */
  static forShare(share: { id: string; dashboardId: string; organizationId: string; includeFinancial: boolean }): AuthContext {
    const allows = new Set<Permission>(["org:read", "dashboard:read", "resource:read", "connection:read", "calendar:read", "content:read"]);
    if (share.includeFinancial) allows.add("finance:read");
    return new AuthContext(
      { userId: `share:${share.id}`, via: "ui", isInstanceAdmin: false, share: { id: share.id, dashboardId: share.dashboardId } },
      new Map([[share.organizationId, { organizationId: share.organizationId, role: "viewer", aiAccess: "off" }]]),
      new Set(),
      allows,
    );
  }

  static async load(db: Tx, principal: Principal): Promise<AuthContext> {
    const rows = await db
      .select({
        organizationId: schema.member.organizationId,
        role: schema.member.role,
        aiAccess: schema.organizationSettings.aiAccess,
      })
      .from(schema.member)
      .leftJoin(
        schema.organizationSettings,
        eq(schema.organizationSettings.organizationId, schema.member.organizationId),
      )
      .where(eq(schema.member.userId, principal.userId));

    const memberships = new Map<string, Membership>();
    for (const row of rows) {
      const role = normalizeRole(row.role);
      if (!role) continue;
      memberships.set(row.organizationId, {
        organizationId: row.organizationId,
        role,
        aiAccess: row.aiAccess ?? "read_write",
      });
    }

    // A connection is managed by a principal if they can manage its owner org,
    // or it's instance-level and they're an instance admin.
    const manageableOrgIds = [...memberships.values()]
      .filter((m) => ROLE_PERMISSIONS[m.role].has("connection:manage"))
      .map((m) => m.organizationId);
    const conditions = [];
    if (manageableOrgIds.length) conditions.push(inArray(schema.connection.ownerOrganizationId, manageableOrgIds));
    if (principal.isInstanceAdmin) conditions.push(isNull(schema.connection.ownerOrganizationId));
    const managed = conditions.length
      ? await db.select({ id: schema.connection.id }).from(schema.connection).where(or(...conditions))
      : [];

    return new AuthContext(principal, memberships, new Set(managed.map((c) => c.id)));
  }

  roleIn(organizationId: string): OrgRole | undefined {
    return this.memberships.get(organizationId)?.role;
  }

  /** The core check. Returns false rather than throwing. */
  can(permission: Permission, organizationId: string): boolean {
    const membership = this.memberships.get(organizationId);
    if (!membership) return false;
    if (this.shareAllows) return this.shareAllows.has(permission);
    if (!ROLE_PERMISSIONS[membership.role].has(permission)) return false;
    return this.scopeAllows(permission) && this.aiAccessAllows(permission, membership);
  }

  assert(permission: Permission, organizationId: string): void {
    if (!this.memberships.has(organizationId)) throw new CommandError("not_found", "Organization not found");
    if (!this.can(permission, organizationId)) {
      const membership = this.memberships.get(organizationId)!;
      if (this.principal.via === "mcp" && membership.aiAccess === "off") {
        throw new CommandError("ai_access_disabled", "AI access is turned off for this organization");
      }
      if (this.principal.via === "mcp" && WRITE_PERMISSIONS.has(permission) && membership.aiAccess === "read") {
        throw new CommandError("ai_access_disabled", "AI access is read-only for this organization");
      }
      throw forbidden();
    }
  }

  /** Organizations where the principal holds `permission`. Every list and search query filters by this. */
  orgIdsWith(permission: Permission): string[] {
    return [...this.memberships.keys()].filter((id) => this.can(permission, id));
  }

  /**
   * Connections whose Unassigned resources this principal may see and assign.
   * Over MCP this also requires resource:organize, since unassigned resources
   * aren't covered by any organization's AI setting.
   */
  connectionIdsForUnassigned(): string[] {
    if (this.principal.via === "mcp" && !this.hasScope("resource:organize")) return [];
    return [...this.managedConnectionIds];
  }

  canManageConnection(connectionId: string | null): boolean {
    return connectionId !== null && this.connectionIdsForUnassigned().includes(connectionId);
  }

  hasScope(scope: McpScope): boolean {
    return this.principal.scopes === undefined || this.principal.scopes.has(scope);
  }

  private scopeAllows(permission: Permission): boolean {
    if (this.principal.via !== "mcp") return true;
    const scope = PERMISSION_SCOPE[permission];
    return scope !== undefined && this.hasScope(scope);
  }

  private aiAccessAllows(permission: Permission, membership: Membership): boolean {
    if (this.principal.via !== "mcp") return true;
    if (membership.aiAccess === "off") return false;
    if (membership.aiAccess === "read") return !WRITE_PERMISSIONS.has(permission);
    return true;
  }
}

export function normalizeRole(role: string | null | undefined): OrgRole | undefined {
  if (!role) return undefined;
  // Better Auth stores multiple roles comma-separated. Take the most privileged.
  const roles = role.split(",").map((r) => r.trim());
  return ORG_ROLES.find((r) => roles.includes(r));
}

export function roleHas(role: OrgRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

/** SQL condition: resources visible to this context. Used by every resource query. */
export function visibleResourceCondition(ctx: AuthContext) {
  const orgIds = ctx.orgIdsWith("resource:read");
  const connectionIds = ctx.connectionIdsForUnassigned();
  const conditions = [];
  if (orgIds.length) conditions.push(inArray(schema.resource.organizationId, orgIds));
  if (connectionIds.length) {
    conditions.push(
      and(isNull(schema.resource.organizationId), inArray(schema.resource.connectionId, connectionIds)),
    );
  }
  // No access at all: a condition that matches nothing.
  return conditions.length ? or(...conditions)! : eq(schema.resource.id, "__none__");
}
