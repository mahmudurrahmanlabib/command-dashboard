import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth";

/* -------------------------------------------------------------------------- */
/* Enums                                                                      */
/* -------------------------------------------------------------------------- */

export const resourceType = pgEnum("resource_type", [
  "application",
  "website",
  "domain",
  "server",
  "container",
  "repository",
  "monitor",
  "url",
  "service",
  "custom",
]);

/** Where a resource's facts came from. Shown in the UI on every resource. */
export const resourceSource = pgEnum("resource_source", ["manual", "connector", "ai"]);

/** How a resource was placed in its organization or product. */
export const assignmentVia = pgEnum("assignment_via", ["manual", "rule", "ai"]);

export const resourceStatus = pgEnum("resource_status", ["active", "missing"]);

/** Which interface a write came through. */
export const actorVia = pgEnum("actor_via", ["ui", "api", "mcp", "system"]);

export const aiAccess = pgEnum("ai_access", ["off", "read", "read_write"]);

export const changeSetStatus = pgEnum("change_set_status", [
  "pending", // validated, waiting for a human
  "invalid", // failed validation; can never be applied
  "rejected",
  "applied",
  "conflict", // the world changed between proposal and approval
  "failed",
]);

export const connectionProvider = pgEnum("connection_provider", ["docker", "cloudflare"]);

export const incidentSeverity = pgEnum("incident_severity", ["critical", "warning", "info"]);
export const incidentStatus = pgEnum("incident_status", ["open", "resolved"]);

/* -------------------------------------------------------------------------- */
/* Organization settings (extends Better Auth's organization table)           */
/* -------------------------------------------------------------------------- */

export const organizationSettings = pgTable("organization_settings", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** PRD 8.12: AI access can be switched off or made read-only per organization. */
  aiAccess: aiAccess("ai_access").notNull().default("read_write"),
  /**
   * Set for a person's own space ("Personal"): an organization Command makes
   * for each person in command.yaml, with that person as its only member.
   */
  personalForUserId: text("personal_for_user_id")
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  /**
   * What was changed in Command rather than in command.yaml (ADR-0012). The
   * file no longer overwrites it. Made in Command: the file never detaches it.
   */
  createdInUi: boolean("created_in_ui").notNull().default(false),
  /** Name, slug and AI access. */
  detailsInUi: boolean("details_in_ui").notNull().default(false),
  /** Who is a member, and their roles. */
  membersInUi: boolean("members_in_ui").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * People whose details were changed in Command rather than in command.yaml
 * (ADR-0012). No row means the file manages everything about the person.
 */
export const personSettings = pgTable("person_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** Added in Command: leaving command.yaml doesn't block them. */
  createdInUi: boolean("created_in_ui").notNull().default(false),
  /** Name, email and password. */
  profileInUi: boolean("profile_in_ui").notNull().default(false),
  /** Instance admin, two-factor requirement and blocked. */
  accessInUi: boolean("access_in_ui").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* Workspaces and products                                                    */
/* -------------------------------------------------------------------------- */

export const workspace = pgTable(
  "workspace",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    icon: text("icon"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workspace_org_slug_uq").on(t.organizationId, t.slug)],
);

/**
 * A product is what people actually think in: "AtlasAgents", "FlyWP".
 * It sits between an organization and that organization's resources.
 */
export const product = pgTable(
  "product",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    icon: text("icon"),
    color: text("color"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_org_slug_uq").on(t.organizationId, t.slug)],
);

/* -------------------------------------------------------------------------- */
/* Connections (provider accounts)                                            */
/* -------------------------------------------------------------------------- */

export const connection = pgTable("connection", {
  id: text("id").primaryKey(),
  /** The connection's `id` in command.yaml. null for one added in Command. */
  configKey: text("config_key").unique(),
  provider: connectionProvider("provider").notNull(),
  name: text("name").notNull(),
  /**
   * null = an instance-level connection that only instance admins manage. Its
   * resources can be assigned to any organization, which is how one shared
   * Cloudflare account feeds several organizations.
   */
  ownerOrganizationId: text("owner_organization_id").references(() => organization.id, {
    onDelete: "cascade",
  }),
  /** Settings that aren't secret (host URL, account id). Never put credentials here. */
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  /** AES-256-GCM ciphertext of the credential payload. See core/crypto. */
  credentialCiphertext: text("credential_ciphertext"),
  credentialKeyVersion: integer("credential_key_version"),
  enabled: boolean("enabled").notNull().default(true),
  /** Added or changed in Command (ADR-0012): command.yaml no longer changes or disables it. */
  managedInUi: boolean("managed_in_ui").notNull().default(false),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* Resources (the catalog)                                                    */
/* -------------------------------------------------------------------------- */

export const resource = pgTable(
  "resource",
  {
    id: text("id").primaryKey(),
    type: resourceType("type").notNull(),
    displayName: text("display_name").notNull(),
    url: text("url"),
    description: text("description"),
    /** Its own icon, as `/api/media/<id>`. When empty, the UI falls back to the product's icon, then the type. */
    icon: text("icon"),

    /** Provenance: who stated these facts. */
    source: resourceSource("source").notNull(),
    connectionId: text("connection_id").references(() => connection.id, { onDelete: "set null" }),
    externalId: text("external_id"),
    /** Normalized provider facts, e.g. { cloudflare: { accountId, zoneStatus } }. Untrusted text. */
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    status: resourceStatus("status").notNull().default("active"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),

    /** When something about this resource lapses: a domain registration, a certificate, a subscription. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Where it runs, as reported by a connector or set by hand: "Hetzner" / "fsn1", "AWS" / "eu-central-1". */
    hostingProvider: text("hosting_provider"),
    hostingRegion: text("hosting_region"),

    /** Ownership. null = Unassigned (inbox), visible only to people who manage the connection. */
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    productId: text("product_id").references(() => product.id, { onDelete: "set null" }),
    assignedVia: assignmentVia("assigned_via"),
    assignedByRuleId: text("assigned_by_rule_id"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),

    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdVia: actorVia("created_via").notNull(),
    createdByClientId: text("created_by_client_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("resource_connection_external_uq")
      .on(t.connectionId, t.externalId)
      .where(sql`${t.connectionId} is not null and ${t.externalId} is not null`),
    index("resource_org_idx").on(t.organizationId),
    index("resource_product_idx").on(t.productId),
    index("resource_unassigned_idx").on(t.connectionId).where(sql`${t.organizationId} is null`),
    index("resource_search_idx").using(
      "gin",
      sql`to_tsvector('simple', coalesce(${t.displayName}, '') || ' ' || coalesce(${t.url}, '') || ' ' || coalesce(${t.description}, ''))`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* Media: uploaded logos for organizations and products                       */
/* -------------------------------------------------------------------------- */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/**
 * Small images stored in the database so a self-hosted instance needs no
 * object storage. Served by /api/media/[id] to people who can read the
 * organization, with a sandboxing Content-Security-Policy.
 */
export const media = pgTable(
  "media",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contentType: text("content_type").notNull(),
    bytes: bytea("bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** Where it came from: "upload" or "dashboard-icons:<name>". */
    source: text("source").notNull().default("upload"),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("media_org_idx").on(t.organizationId)],
);

/* -------------------------------------------------------------------------- */
/* Health: availability checks and incidents                                  */
/* -------------------------------------------------------------------------- */

/**
 * One availability check of a resource, from Command's own checker or from a
 * monitoring connector (Uptime Kuma, for example). Uptime is computed from these.
 */
export const uptimeCheck = pgTable(
  "uptime_check",
  {
    id: text("id").primaryKey(),
    resourceId: text("resource_id")
      .notNull()
      .references(() => resource.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    ok: boolean("ok").notNull(),
    latencyMs: integer("latency_ms"),
    statusCode: integer("status_code"),
    /** "command", or the connection that reported it. */
    source: text("source").notNull().default("command"),
  },
  (t) => [index("uptime_check_resource_at_idx").on(t.resourceId, t.checkedAt)],
);

/** Something wrong with a resource, open until it resolves. Overlapping open incidents are "concurrent issues". */
export const incident = pgTable(
  "incident",
  {
    id: text("id").primaryKey(),
    resourceId: text("resource_id")
      .notNull()
      .references(() => resource.id, { onDelete: "cascade" }),
    /** Provider text, untrusted. Rendered as text only. */
    title: text("title").notNull(),
    severity: incidentSeverity("severity").notNull().default("warning"),
    status: incidentStatus("status").notNull().default("open"),
    source: text("source").notNull().default("command"),
    externalId: text("external_id"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [index("incident_resource_idx").on(t.resourceId), index("incident_open_idx").on(t.status, t.startedAt)],
);

/* -------------------------------------------------------------------------- */
/* Dashboards                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The layout is one validated JSON document (see core/layout). Keeping
 * sections and widgets inside it makes every update atomic and lets
 * optimistic concurrency key on a single `revision` counter.
 */
export const dashboard = pgTable(
  "dashboard",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    icon: text("icon"),
    layout: jsonb("layout").$type<unknown>().notNull(),
    revision: integer("revision").notNull().default(1),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dashboard_org_idx").on(t.organizationId)],
);

export const dashboardVersion = pgTable(
  "dashboard_version",
  {
    id: text("id").primaryKey(),
    dashboardId: text("dashboard_id")
      .notNull()
      .references(() => dashboard.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    layout: jsonb("layout").$type<unknown>().notNull(),
    title: text("title").notNull(),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdVia: actorVia("created_via").notNull(),
    changeSetId: text("change_set_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dashboard_version_rev_uq").on(t.dashboardId, t.revision)],
);

/* -------------------------------------------------------------------------- */
/* Change sets: every AI write is a proposal a human approves in Command      */
/* -------------------------------------------------------------------------- */

export const changeSet = pgTable(
  "change_set",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    summary: text("summary"),
    status: changeSetStatus("status").notNull(),
    schemaVersion: integer("schema_version").notNull().default(1),
    /** Ordered list of typed operations (core/changesets/operations). */
    operations: jsonb("operations").$type<unknown[]>().notNull(),
    /** Validation report at proposal time: per-operation results and a human preview. */
    validation: jsonb("validation").$type<unknown>().notNull(),
    /** Outcome after apply: created ids, errors, conflicts. */
    result: jsonb("result").$type<unknown>(),
    organizationIds: text("organization_ids").array().notNull().default(sql`'{}'::text[]`),

    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdVia: actorVia("created_via").notNull(),
    /** The AI client (OAuth client id) that proposed it, kept apart from the user identity. */
    createdByClientId: text("created_by_client_id"),
    idempotencyKey: text("idempotency_key"),

    reviewedByUserId: text("reviewed_by_user_id").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("change_set_idempotency_uq")
      .on(t.createdByUserId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index("change_set_status_idx").on(t.status),
  ],
);

/* -------------------------------------------------------------------------- */
/* Classification rules: written by AI or humans, run on every sync          */
/* -------------------------------------------------------------------------- */

export const rule = pgTable(
  "rule",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    productId: text("product_id").references(() => product.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** Validated RuleMatch (core/rules). Matches only on stable facts, never on display names. */
    match: jsonb("match").$type<unknown>().notNull(),
    priority: integer("priority").notNull().default(100),
    enabled: boolean("enabled").notNull().default(true),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdVia: actorVia("created_via").notNull(),
    changeSetId: text("change_set_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rule_org_idx").on(t.organizationId)],
);

/* -------------------------------------------------------------------------- */
/* Audit                                                                      */
/* -------------------------------------------------------------------------- */

export const auditEvent = pgTable(
  "audit_event",
  {
    id: text("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorUserId: text("actor_user_id"),
    actorClientId: text("actor_client_id"),
    via: actorVia("via").notNull(),
    organizationId: text("organization_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    result: text("result").notNull(),
    /** Redacted details. Never secrets. */
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("audit_org_at_idx").on(t.organizationId, t.at), index("audit_target_idx").on(t.targetType, t.targetId)],
);
