/**
 * Read models for the admin screens: Settings → People and access (who is in
 * each organization, their two-factor state, and the effective command.yaml
 * without secrets) and the Rules page (where each rule came from).
 *
 * Everything here is read-only. People, organizations, memberships and
 * connections change in command.yaml (ADR-0007) or in Command through
 * people-admin.ts and connections-admin.ts (ADR-0012).
 *
 * Who sees what:
 *  - Members of an organization: anyone who can read that organization.
 *  - The effective command.yaml: instance admins see all of it; organization
 *    owners and admins see the part for the organizations they manage;
 *    everyone else sees none. Passwords, password hashes and connection
 *    credentials are never returned, not even to instance admins.
 *  - People removed from command.yaml: instance admins only (they no longer
 *    belong to any organization).
 *  - AI clients (MCP) can't read any of it.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import { normalizeRole, visibleResourceCondition, type AuthContext, type OrgRole } from "./authz";
import { getChangeSet } from "./changesets/apply";
import { CommandError } from "./errors";
import { assistantName, clientNames, listConnections, listRules } from "./overview";
import { ruleMatches, ruleMatchSchema } from "./rules";

// Same ban reasons the config sync writes (config.ts).
const REMOVED = "Removed from command.yaml";
const DISABLED = "Disabled in command.yaml";
const PLACEHOLDER_EMAIL_DOMAIN = "@users.command.invalid";

export type ConfigAccess = "full" | "scoped" | "none";

/** How much of the effective command.yaml (and its apply status) this viewer may see. */
export function configAccess(ctx: AuthContext): ConfigAccess {
  if (ctx.principal.via === "mcp") return "none";
  if (ctx.principal.isInstanceAdmin) return "full";
  return ctx.orgIdsWith("member:manage").length ? "scoped" : "none";
}

export type PersonView = {
  userId: string;
  name: string;
  username: string | null;
  role: OrgRole;
  instanceAdmin: boolean;
  twoFactorEnabled: boolean;
  twoFactorRequired: boolean;
  /** Blocked people keep their history but can't sign in. */
  blocked: "disabled" | "removed" | "other" | null;
  isYou: boolean;
};

export type OrgPeopleView = {
  organizationId: string;
  name: string;
  slug: string;
  logo: string | null;
  aiAccess: "off" | "read" | "read_write";
  /** The viewer's own role here. */
  viewerRole: OrgRole;
  /** A person's own space: no members to manage. */
  personal: boolean;
  /** What was changed in Command, so command.yaml no longer manages it. */
  inCommand: { created: boolean; details: boolean; members: boolean };
  members: PersonView[];
};

export type RemovedPersonView = { userId: string; name: string; username: string | null; since: Date };

/** The parts of command.yaml that are safe to show. No passwords, hashes or credentials. */
export type EffectiveConfig = {
  users: {
    username: string;
    name: string;
    email: string | null;
    hasPassword: boolean;
    instanceAdmin: boolean;
    twoFactor: "optional" | "required";
    disabled: boolean;
  }[];
  organizations: { slug: string; name: string; aiAccess: "off" | "read" | "read_write"; members: { username: string; role: OrgRole }[] }[];
  connections: {
    id: string;
    provider: string;
    name: string;
    organization: string | null;
    enabled: boolean;
    hasCredentials: boolean;
    config: SafeConnectionConfig;
  }[];
};

export type PeopleAndAccess = {
  configAccess: ConfigAccess;
  organizations: OrgPeopleView[];
  /** Instance admins only. */
  removed: RemovedPersonView[];
  /** null when configAccess is "none". */
  config: EffectiveConfig | null;
  /** When command.yaml was last applied (from the audit log). null when configAccess is "none" or never. */
  lastAppliedAt: Date | null;
};

function blockedReason(banned: boolean | null, reason: string | null): PersonView["blocked"] {
  if (!banned) return null;
  if (reason === REMOVED) return "removed";
  if (reason === DISABLED) return "disabled";
  return "other";
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

/** Never show a password that someone put in a URL's user-info. */
function safeHost(v: unknown): string | undefined {
  const s = str(v);
  return s?.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:@/]+):[^@/]*@/i, "$1:‹redacted›@");
}

/** The connection settings that are safe to show: account ids, host or endpoint (without passwords), hosting. */
export type SafeConnectionConfig = {
  accountId?: string;
  accountIds?: string[];
  accountName?: string;
  host?: string;
  endpoint?: string;
  hosting?: { provider?: string; region?: string };
  /** The service's address (a self-hosted Uptime Kuma, Hermes, Plausible…), without any password. */
  address?: string;
  /** What it reads: a site, a GitHub account. */
  scope?: string;
};

/** Keep only known non-secret connection settings. Anything else in `config` is dropped. */
function safeConnectionConfig(config: Record<string, unknown> | null): SafeConnectionConfig {
  const c = config ?? {};
  const out: SafeConnectionConfig = {};
  if (str(c.accountId)) out.accountId = str(c.accountId);
  if (Array.isArray(c.accountIds)) {
    const ids = c.accountIds.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 20);
    if (ids.length) out.accountIds = ids;
  }
  if (str(c.accountName)) out.accountName = str(c.accountName);
  if (safeHost(c.host)) out.host = safeHost(c.host);
  if (safeHost(c.endpoint)) out.endpoint = safeHost(c.endpoint);
  if (c.hosting && typeof c.hosting === "object") {
    const h = c.hosting as Record<string, unknown>;
    const hosting = { provider: str(h.provider), region: str(h.region) };
    if (hosting.provider || hosting.region) out.hosting = hosting;
  }
  const address = safeHost(c.baseUrl) ?? safeHost(c.url) ?? safeHost(c.apiUrl);
  if (address) out.address = address;
  const scope = str(c.siteId) ?? str(c.owner);
  if (scope) out.scope = scope;
  return out;
}

/** Settings → People and access. Read-only: identity comes from command.yaml. */
export async function getPeopleAndAccess(db: Tx, ctx: AuthContext): Promise<PeopleAndAccess> {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "AI clients can't read people and access");
  const access = configAccess(ctx);
  const orgIds = ctx.orgIdsWith("org:read");

  const orgs = orgIds.length
    ? await db
        .select({
          id: schema.organization.id,
          name: schema.organization.name,
          slug: schema.organization.slug,
          logo: schema.organization.logo,
          aiAccess: schema.organizationSettings.aiAccess,
          personalForUserId: schema.organizationSettings.personalForUserId,
          createdInUi: schema.organizationSettings.createdInUi,
          detailsInUi: schema.organizationSettings.detailsInUi,
          membersInUi: schema.organizationSettings.membersInUi,
        })
        .from(schema.organization)
        .leftJoin(schema.organizationSettings, eq(schema.organizationSettings.organizationId, schema.organization.id))
        .where(inArray(schema.organization.id, orgIds))
        .orderBy(schema.organization.name)
    : [];

  const memberRows = orgIds.length
    ? await db
        .select({
          organizationId: schema.member.organizationId,
          role: schema.member.role,
          userId: schema.user.id,
          name: schema.user.name,
          username: schema.user.username,
          userRole: schema.user.role,
          twoFactorEnabled: schema.user.twoFactorEnabled,
          twoFactorRequired: schema.user.twoFactorRequired,
          banned: schema.user.banned,
          banReason: schema.user.banReason,
        })
        .from(schema.member)
        .innerJoin(schema.user, eq(schema.user.id, schema.member.userId))
        .where(inArray(schema.member.organizationId, orgIds))
        .orderBy(schema.user.name)
    : [];

  const ROLE_ORDER: OrgRole[] = ["owner", "admin", "editor", "member", "viewer"];
  const organizations: OrgPeopleView[] = orgs.map((o) => ({
    organizationId: o.id,
    name: o.name,
    slug: o.slug,
    logo: o.logo,
    aiAccess: o.aiAccess ?? "read_write",
    viewerRole: ctx.roleIn(o.id)!,
    personal: o.personalForUserId !== null,
    inCommand: { created: Boolean(o.createdInUi), details: Boolean(o.detailsInUi), members: Boolean(o.membersInUi) },
    members: memberRows
      .filter((m) => m.organizationId === o.id)
      .flatMap((m) => {
        const role = normalizeRole(m.role);
        if (!role) return [];
        return [
          {
            userId: m.userId,
            name: m.name,
            username: m.username,
            role,
            instanceAdmin: m.userRole === "admin",
            twoFactorEnabled: Boolean(m.twoFactorEnabled),
            twoFactorRequired: Boolean(m.twoFactorRequired),
            blocked: blockedReason(m.banned, m.banReason),
            isYou: m.userId === ctx.principal.userId,
          } satisfies PersonView,
        ];
      })
      .sort((a, b) => Number(Boolean(a.blocked)) - Number(Boolean(b.blocked)) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name)),
  }));

  const removed: RemovedPersonView[] =
    access === "full"
      ? (
          await db
            .select({ userId: schema.user.id, name: schema.user.name, username: schema.user.username, since: schema.user.updatedAt })
            .from(schema.user)
            .where(and(eq(schema.user.banned, true), eq(schema.user.banReason, REMOVED)))
            .orderBy(schema.user.name)
        ).map((r) => ({ ...r, since: r.since ?? new Date(0) }))
      : [];

  let config: EffectiveConfig | null = null;
  let lastAppliedAt: Date | null = null;
  if (access !== "none") {
    const managedOrgIds = access === "full" ? null : ctx.orgIdsWith("member:manage");
    config = await effectiveConfig(db, managedOrgIds);
    const [applied] = await db
      .select({ at: schema.auditEvent.at })
      .from(schema.auditEvent)
      .where(eq(schema.auditEvent.action, "config.applied"))
      .orderBy(desc(schema.auditEvent.at))
      .limit(1);
    lastAppliedAt = applied?.at ?? null;
  }

  return { configAccess: access, organizations, removed, config, lastAppliedAt };
}

/** The applied command.yaml, rebuilt from the database. `orgIds` limits it to those organizations (null = everything). */
async function effectiveConfig(db: Tx, orgIds: string[] | null): Promise<EffectiveConfig> {
  if (orgIds && !orgIds.length) return { users: [], organizations: [], connections: [] };

  const orgs = await db
    .select({ id: schema.organization.id, slug: schema.organization.slug, name: schema.organization.name, aiAccess: schema.organizationSettings.aiAccess })
    .from(schema.organization)
    .leftJoin(schema.organizationSettings, eq(schema.organizationSettings.organizationId, schema.organization.id))
    // Personal spaces aren't in the file (ADR-0011).
    .where(and(isNull(schema.organizationSettings.personalForUserId), orgIds ? inArray(schema.organization.id, orgIds) : undefined))
    .orderBy(schema.organization.createdAt, schema.organization.name);
  const ids = orgs.map((o) => o.id);

  const members = ids.length
    ? await db
        .select({ organizationId: schema.member.organizationId, userId: schema.member.userId, role: schema.member.role, createdAt: schema.member.createdAt })
        .from(schema.member)
        .where(inArray(schema.member.organizationId, ids))
        .orderBy(schema.member.createdAt)
    : [];

  // Instance admins see every person in the file; org admins see the people in their organizations.
  const userIds = orgIds ? [...new Set(members.map((m) => m.userId))] : null;
  const users =
    userIds && !userIds.length
      ? []
      : await db
          .select({
            id: schema.user.id,
            name: schema.user.name,
            email: schema.user.email,
            username: schema.user.username,
            role: schema.user.role,
            twoFactorRequired: schema.user.twoFactorRequired,
            banned: schema.user.banned,
            banReason: schema.user.banReason,
          })
          .from(schema.user)
          .where(
            and(
              isNotNull(schema.user.username),
              or(isNull(schema.user.banReason), ne(schema.user.banReason, REMOVED)),
              userIds ? inArray(schema.user.id, userIds) : undefined,
            ),
          )
          .orderBy(schema.user.createdAt, schema.user.name);

  // Only whether a password exists. The hash itself never leaves the database.
  const withPassword = users.length
    ? new Set(
        (
          await db
            .select({ userId: schema.account.userId })
            .from(schema.account)
            .where(and(eq(schema.account.providerId, "credential"), isNotNull(schema.account.password), inArray(schema.account.userId, users.map((u) => u.id))))
        ).map((r) => r.userId),
      )
    : new Set<string>();

  const usernames = new Map(users.map((u) => [u.id, u.username!]));

  const connections = await db
    .select({
      key: schema.connection.configKey,
      provider: schema.connection.provider,
      name: schema.connection.name,
      ownerOrganizationId: schema.connection.ownerOrganizationId,
      enabled: schema.connection.enabled,
      config: schema.connection.config,
      // Presence only; the ciphertext is never selected.
      hasCredentials: sql<boolean>`${schema.connection.credentialCiphertext} is not null`,
    })
    .from(schema.connection)
    .where(and(isNotNull(schema.connection.configKey), orgIds ? inArray(schema.connection.ownerOrganizationId, orgIds) : undefined))
    .orderBy(schema.connection.createdAt, schema.connection.name);
  const slugs = new Map(orgs.map((o) => [o.id, o.slug]));

  return {
    users: users.map((u) => ({
      username: u.username!,
      name: u.name,
      email: u.email && !u.email.endsWith(PLACEHOLDER_EMAIL_DOMAIN) ? u.email : null,
      hasPassword: withPassword.has(u.id),
      instanceAdmin: u.role === "admin",
      twoFactor: u.twoFactorRequired ? "required" : "optional",
      disabled: Boolean(u.banned && u.banReason === DISABLED),
    })),
    organizations: orgs.map((o) => ({
      slug: o.slug,
      name: o.name,
      aiAccess: o.aiAccess ?? "read_write",
      members: members
        .filter((m) => m.organizationId === o.id && usernames.has(m.userId))
        .flatMap((m) => {
          const role = normalizeRole(m.role);
          return role ? [{ username: usernames.get(m.userId)!, role }] : [];
        }),
    })),
    connections: connections.map((c) => ({
      id: c.key!,
      provider: c.provider,
      name: c.name,
      organization: c.ownerOrganizationId ? slugs.get(c.ownerOrganizationId) ?? null : null,
      enabled: c.enabled,
      hasCredentials: Boolean(c.hasCredentials),
      config: safeConnectionConfig(c.config),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Rules page                                                                 */
/* -------------------------------------------------------------------------- */

export type RuleCondition = { fact: string; op: "equals" | "in"; value: string | string[] };

export type RuleDetail = Awaited<ReturnType<typeof listRules>>[number] & {
  conditions: RuleCondition[];
  resourceType: string | null;
  /** "cloudflare", "docker", … from the connection, or from the facts when the connection isn't visible. */
  provider: string | null;
  connectionId: string | null;
  /** Only when the viewer can see the connection. */
  connectionName: string | null;
  /** Unassigned resources the rule would place if rules ran now. null when the viewer can't see them. */
  matchesNow: number | null;
  createdVia: string;
  createdByName: string | null;
  changeSet: {
    id: string;
    /** Whether the viewer can open the change set. */
    visible: boolean;
    via: string;
    /** "Claude", "ChatGPT", … when an AI proposed it. */
    assistant: string | null;
    approvedByName: string | null;
    approvedAt: Date | null;
  } | null;
};

/**
 * The Rules page: listRules plus where each rule came from (who proposed and
 * approved it) and how many unassigned resources it would place right now.
 */
export async function listRuleDetails(db: Tx, ctx: AuthContext, organizationId?: string): Promise<{ rules: RuleDetail[]; canRun: boolean }> {
  const canRun = ctx.principal.via !== "mcp" && ctx.connectionIdsForUnassigned().length > 0;
  const rules = await listRules(db, ctx, organizationId);
  if (!rules.length) return { rules: [], canRun };

  const parsed = rules.map((r) => ({ rule: r, match: ruleMatchSchema.safeParse(r.match) }));
  const connIds = [...new Set(parsed.flatMap((p) => (p.match.success ? [p.match.data.connectionId] : [])))];

  const [extra, conns, unassigned] = await Promise.all([
    db
      .select({ id: schema.rule.id, createdVia: schema.rule.createdVia })
      .from(schema.rule)
      .where(inArray(schema.rule.id, rules.map((r) => r.id))),
    connIds.length
      ? db
          .select({ id: schema.connection.id, name: schema.connection.name, provider: schema.connection.provider, ownerOrganizationId: schema.connection.ownerOrganizationId })
          .from(schema.connection)
          .where(inArray(schema.connection.id, connIds))
      : [],
    (() => {
      const managed = connIds.filter((id) => ctx.canManageConnection(id));
      return managed.length
        ? db
            .select({ id: schema.resource.id, type: schema.resource.type, connectionId: schema.resource.connectionId, metadata: schema.resource.metadata })
            .from(schema.resource)
            .where(and(visibleResourceCondition(ctx), isNull(schema.resource.organizationId), inArray(schema.resource.connectionId, managed)))
        : Promise.resolve([] as { id: string; type: string; connectionId: string | null; metadata: Record<string, unknown> }[]);
    })(),
  ]);
  const visibleConnIds = new Set<string>();
  const readable = new Set(ctx.orgIdsWith("connection:read"));
  for (const c of conns) {
    if ((c.ownerOrganizationId && readable.has(c.ownerOrganizationId)) || ctx.canManageConnection(c.id)) visibleConnIds.add(c.id);
  }

  const csIds = [...new Set(rules.flatMap((r) => (r.changeSetId ? [r.changeSetId] : [])))];
  const csRows = csIds.length
    ? await db
        .select({
          id: schema.changeSet.id,
          createdVia: schema.changeSet.createdVia,
          createdByClientId: schema.changeSet.createdByClientId,
          reviewedByUserId: schema.changeSet.reviewedByUserId,
          reviewedAt: schema.changeSet.reviewedAt,
          appliedAt: schema.changeSet.appliedAt,
        })
        .from(schema.changeSet)
        .where(inArray(schema.changeSet.id, csIds))
    : [];
  const csVisible = new Map(
    await Promise.all(
      csRows.map(async (c) => {
        try {
          await getChangeSet(db, ctx, c.id);
          return [c.id, true] as const;
        } catch {
          return [c.id, false] as const;
        }
      }),
    ),
  );
  const names = await clientNames(db, csRows.map((c) => c.createdByClientId ?? ""));
  const personIds = [...new Set([...rules.map((r) => r.createdByUserId), ...csRows.map((c) => c.reviewedByUserId)].filter((x): x is string => Boolean(x)))];
  const people = personIds.length
    ? new Map((await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, personIds))).map((u) => [u.id, u.name]))
    : new Map<string, string>();

  return {
    canRun,
    rules: parsed.map(({ rule, match }) => {
      const m = match.success ? match.data : null;
      const conn = m ? conns.find((c) => c.id === m.connectionId) : undefined;
      const visible = conn ? visibleConnIds.has(conn.id) : false;
      const factProvider = m?.conditions[0]?.fact.split(".")[0] ?? null;
      const cs = rule.changeSetId ? csRows.find((c) => c.id === rule.changeSetId) : undefined;
      return {
        ...rule,
        conditions: m?.conditions ?? [],
        resourceType: m?.resourceType ?? null,
        provider: (visible ? conn?.provider : null) ?? factProvider,
        connectionId: m?.connectionId ?? null,
        connectionName: visible ? conn!.name : null,
        matchesNow: m && ctx.canManageConnection(m.connectionId) ? unassigned.filter((r) => ruleMatches(m, r)).length : null,
        createdVia: extra.find((e) => e.id === rule.id)?.createdVia ?? "ui",
        createdByName: rule.createdByUserId ? people.get(rule.createdByUserId) ?? null : null,
        changeSet: cs
          ? {
              id: cs.id,
              visible: csVisible.get(cs.id) ?? false,
              via: cs.createdVia,
              assistant: cs.createdVia === "mcp" ? assistantName(cs.createdByClientId ? names.get(cs.createdByClientId) : null) ?? "Your AI" : null,
              approvedByName: cs.reviewedByUserId ? people.get(cs.reviewedByUserId) ?? null : null,
              approvedAt: cs.appliedAt ?? cs.reviewedAt,
            }
          : null,
      } satisfies RuleDetail;
    }),
  };
}

/* -------------------------------------------------------------------------- */
/* Connections page                                                           */
/* -------------------------------------------------------------------------- */

/**
 * listConnections plus the non-secret settings worth showing (account ids,
 * host or endpoint, hosting), filtered through the same allow-list as the
 * effective config. Credentials are never read.
 */
export async function listConnectionDetails(db: Tx, ctx: AuthContext, organizationId?: string) {
  const rows = await listConnections(db, ctx, organizationId);
  if (!rows.length) return [];
  const configs = await db
    .select({ id: schema.connection.id, config: schema.connection.config })
    .from(schema.connection)
    .where(inArray(schema.connection.id, rows.map((r) => r.id)));
  return rows.map((r) => {
    const details = safeConnectionConfig(configs.find((c) => c.id === r.id)?.config ?? null);
    // listConnections passes `host` through as is; replace it with the redacted one.
    return { ...r, config: { accountId: details.accountId, host: details.host, accountName: details.accountName } as Record<string, unknown>, details };
  });
}
