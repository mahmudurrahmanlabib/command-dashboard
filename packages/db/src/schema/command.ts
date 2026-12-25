import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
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
  /** An AI agent instance (a Hermes agent, for example), discovered by an AI connector. */
  "agent",
  /** A login at a registrar, DNS, hosting or cloud provider ("Cloudflare · personal"). Domains and servers point at it. */
  "account",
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
  /**
   * The organization as a business: currency for financial metrics, website, stage, a short
   * description. Edited in Command by owners and admins (core/business.ts). Empty = defaults.
   */
  business: jsonb("business").$type<Record<string, unknown>>().notNull().default({}),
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

/**
 * What a person wants to see (ADR-0018): parts of Command they switched on or
 * off, chosen when they first sign in and changed later in Settings. Keys they
 * never chose follow the instance defaults (`features` in command.yaml).
 */
export const userPreferences = pgTable("user_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** { money: false, calendar: true, ... }: only the keys the person chose. */
  features: jsonb("features").$type<Record<string, boolean>>().notNull().default({}),
  /** When they finished (or skipped) the first-sign-in choice. null: show it. */
  onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Instance-wide settings from command.yaml. One row, id "instance". */
export const instanceSettings = pgTable("instance_settings", {
  id: text("id").primaryKey(),
  /** Feature defaults for everyone: { calendar: false, ... }. Missing keys are on. */
  features: jsonb("features").$type<Record<string, boolean>>().notNull().default({}),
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
    /** The product's own app or site (http/https), opened from its card and page. */
    url: text("url"),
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
  /**
   * The connector that syncs it ("cloudflare", "google-calendar", "stripe", …). Text, not an enum:
   * the connector registry in core (connector-runtime.ts) is the source of truth, so adding an
   * integration needs no migration.
   */
  provider: text("provider").notNull(),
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
  /**
   * The product this connection's metrics and activity belong to (a Stripe account for one
   * product, an analytics site). Must be in the owning organization. null = the organization.
   */
  productId: text("product_id").references(() => product.id, { onDelete: "set null" }),
  /** Who added it in Command (OAuth connections are tied to the account that signed in). */
  createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
  /** Last successful sync. */
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  /**
   * Last attempt, successful or not. Claimed atomically before a sync runs, so two server
   * processes never sync one connection at once and a failing one isn't retried every minute.
   */
  lastSyncAttemptAt: timestamp("last_sync_attempt_at", { withTimezone: true }),
  lastSyncDurationMs: integer("last_sync_duration_ms"),
  lastError: text("last_error"),
  /**
   * What the connector reported about itself, never secrets: the account it reads, which
   * capabilities are available ("usage needs an Admin key"), counts. Shown as text.
   */
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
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
    /**
     * Set on the dashboard an organization's (or product's) page shows: the
     * organization id or the product id. One each; an ordinary dashboard otherwise.
     */
    overviewOf: text("overview_of").unique(),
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

/* -------------------------------------------------------------------------- */
/* Metrics: business, growth, operational and AI usage numbers over time       */
/* -------------------------------------------------------------------------- */

/**
 * One time series: a metric (core/metrics.ts registry key, or "custom:<slug>") for an
 * organization or one of its products, from one source. A connector writes one series per
 * metric and dimension (AI tokens per model); people enter manual series by hand.
 * Never fabricated: a metric with no series is "not connected", not zero.
 */
export const metricSeries = pgTable(
  "metric_series",
  {
    id: text("id").primaryKey(),
    /** Stable identity for upserts: organization | product | source | key | dimension. */
    seriesKey: text("series_key").notNull().unique(),
    /** null only for a shared connection's series, visible to the people who manage it. */
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    productId: text("product_id").references(() => product.id, { onDelete: "set null" }),
    key: text("key").notNull(),
    /** A breakdown within the metric ("claude-opus-5-5" for AI tokens). "" = the total. */
    dimension: text("dimension").notNull().default(""),
    /** Display name for custom metrics. Registry metrics use the registry's label. */
    label: text("label"),
    unit: text("unit").notNull(),
    /** ISO 4217 for currency metrics. Amounts in different currencies are never added together. */
    currency: text("currency"),
    /** Financial: only people with finance:read see it. */
    sensitive: boolean("sensitive").notNull().default(false),
    source: text("source").notNull(),
    connectionId: text("connection_id").references(() => connection.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("metric_series_org_key_idx").on(t.organizationId, t.key), index("metric_series_connection_idx").on(t.connectionId)],
);

/** One value per series per UTC day: a flow for that day (revenue) or the level that day (MRR). */
export const metricPoint = pgTable(
  "metric_point",
  {
    seriesId: text("series_id")
      .notNull()
      .references(() => metricSeries.id, { onDelete: "cascade" }),
    /** UTC midnight of the day. */
    day: timestamp("day", { withTimezone: true }).notNull(),
    value: doublePrecision("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.day] })],
);

/* -------------------------------------------------------------------------- */
/* Activity: what happened in connected systems                               */
/* -------------------------------------------------------------------------- */

/**
 * A recent event from a connected system: a payment, a new customer, a deployment, a release,
 * an agent session, a message. Titles and details are provider text: untrusted, shown as text.
 * Items tied to a resource follow that resource's visibility; others their organization's.
 */
export const activityItem = pgTable(
  "activity_item",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    productId: text("product_id").references(() => product.id, { onDelete: "set null" }),
    resourceId: text("resource_id").references(() => resource.id, { onDelete: "cascade" }),
    connectionId: text("connection_id").references(() => connection.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    /** core/activity.ts ACTIVITY_KINDS: transaction, customer, deployment, release, agent_session, … */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    url: text("url"),
    actor: text("actor"),
    amount: doublePrecision("amount"),
    currency: text("currency"),
    /** Financial (payments, refunds): only people with finance:read see it. */
    sensitive: boolean("sensitive").notNull().default(false),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("activity_connection_external_uq").on(t.connectionId, t.externalId),
    index("activity_org_at_idx").on(t.organizationId, t.occurredAt),
    index("activity_resource_idx").on(t.resourceId),
  ],
);

/* -------------------------------------------------------------------------- */
/* Calendars: a mirror of connected calendars, for the unified timeline       */
/* -------------------------------------------------------------------------- */

/**
 * A calendar inside a calendar connection: a Google or Outlook calendar, a CalDAV collection,
 * an ICS feed, or a Cal.com event type. Visible like its connection's resources: members of
 * the owning organization, or only its owner for a personal space. The rest are the viewer's
 * own settings for how it shows up in the unified calendar.
 */
export const calendar = pgTable(
  "calendar",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    /** The connection's owner, copied for visibility filtering. null = a shared connection. */
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    /** "calendar", "event_type" (Cal.com) or "feed" (ICS). */
    kind: text("kind").notNull().default("calendar"),
    name: text("name").notNull(),
    description: text("description"),
    color: text("color"),
    timeZone: text("time_zone"),
    isPrimary: boolean("is_primary").notNull().default(false),
    /** owner | writer | reader | freeBusyReader. Writing needs owner or writer. */
    accessRole: text("access_role").notNull().default("reader"),
    status: text("status").notNull().default("active"),
    /** Shown in the unified calendar. */
    included: boolean("included").notNull().default(true),
    colorOverride: text("color_override"),
    /** personal | professional | business, set in Command. */
    category: text("category"),
    /** Every event here relates to this business or product unless an event says otherwise. */
    contextOrganizationId: text("context_organization_id").references(() => organization.id, { onDelete: "set null" }),
    contextProductId: text("context_product_id").references(() => product.id, { onDelete: "set null" }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendar_connection_external_uq").on(t.connectionId, t.externalId), index("calendar_org_idx").on(t.organizationId)],
);

/**
 * One event or booking, with its provider ids kept. The unified calendar groups copies of the
 * same meeting across calendars (same iCalendar UID and start) instead of storing them once,
 * so every source stays linkable. Titles, descriptions, locations and attendee names are
 * provider text: untrusted, shown as text.
 */
export const calendarEvent = pgTable(
  "calendar_event",
  {
    id: text("id").primaryKey(),
    calendarId: text("calendar_id")
      .notNull()
      .references(() => calendar.id, { onDelete: "cascade" }),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    icalUid: text("ical_uid"),
    /** The recurring series this occurrence belongs to, when the provider says. */
    seriesId: text("series_id"),
    /** "event" or "booking" (Cal.com). */
    source: text("source").notNull().default("event"),
    title: text("title").notNull(),
    description: text("description"),
    location: text("location"),
    /** The event in its own app. http(s) only. */
    htmlUrl: text("html_url"),
    /** Video call link. http(s) only. */
    meetingUrl: text("meeting_url"),
    /** confirmed | tentative | cancelled */
    status: text("status").notNull().default("confirmed"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    /** For all-day events: the dates as written (YYYY-MM-DD, end exclusive), free of time zones. */
    startDate: text("start_date"),
    endDate: text("end_date"),
    timeZone: text("time_zone"),
    /** Blocks time (opaque). Free/transparent events don't count as busy. */
    busy: boolean("busy").notNull().default(true),
    organizerEmail: text("organizer_email"),
    organizerName: text("organizer_name"),
    attendees: jsonb("attendees").$type<{ email?: string; name?: string; response?: string; self?: boolean; organizer?: boolean }[]>().notNull().default([]),
    attendeeCount: integer("attendee_count").notNull().default(0),
    /** The connected account's own answer: accepted | declined | tentative | needsAction. */
    selfResponse: text("self_response"),
    /** Set in Command: which business or product this meeting is about, and its category. */
    contextOrganizationId: text("context_organization_id").references(() => organization.id, { onDelete: "set null" }),
    contextProductId: text("context_product_id").references(() => product.id, { onDelete: "set null" }),
    category: text("category"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true }),
    /** Gone from the provider within the synced window. Kept (as cancelled) for history. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("calendar_event_calendar_external_uq").on(t.calendarId, t.externalId),
    index("calendar_event_org_start_idx").on(t.organizationId, t.startsAt),
    index("calendar_event_connection_start_idx").on(t.connectionId, t.startsAt),
    index("calendar_event_ical_idx").on(t.icalUid),
  ],
);

/* -------------------------------------------------------------------------- */
/* AI: models each AI connection offers                                       */
/* -------------------------------------------------------------------------- */

/** A model an AI provider or local endpoint reports. Gone from the listing = missing, not deleted. */
export const aiModel = pgTable(
  "ai_model",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    displayName: text("display_name"),
    ownedBy: text("owned_by"),
    contextWindow: integer("context_window"),
    maxOutputTokens: integer("max_output_tokens"),
    providerCreatedAt: timestamp("provider_created_at", { withTimezone: true }),
    capabilities: jsonb("capabilities").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("active"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_model_connection_external_uq").on(t.connectionId, t.externalId)],
);

/* -------------------------------------------------------------------------- */
/* OAuth sign-ins for integrations (Google, Microsoft), short-lived           */
/* -------------------------------------------------------------------------- */

/**
 * One pending "Connect your Google account" flow. The state is stored hashed, the PKCE
 * verifier encrypted; both expire after ten minutes and work once, for the person who started it.
 */
export const oauthState = pgTable("oauth_state", {
  id: text("id").primaryKey(),
  stateHash: text("state_hash").notNull().unique(),
  /** Connector provider, e.g. "google-calendar". */
  provider: text("provider").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  /** Owner of the connection it creates. null = shared (instance admins only). */
  organizationId: text("organization_id").references(() => organization.id, { onDelete: "cascade" }),
  productId: text("product_id"),
  /** Reconnecting an existing connection instead of adding one. */
  connectionId: text("connection_id").references(() => connection.id, { onDelete: "cascade" }),
  name: text("name"),
  codeVerifierCiphertext: text("code_verifier_ciphertext").notNull(),
  options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/* -------------------------------------------------------------------------- */
/* Dashboard shares: read-only links and embeds                               */
/* -------------------------------------------------------------------------- */

/**
 * A read-only link to one dashboard. Only a hash of the token is stored. It shows what its
 * creator can still see, never financial metrics unless allowed, and stops working when it's
 * revoked, expires, or its creator loses access.
 */
export const dashboardShare = pgTable(
  "dashboard_share",
  {
    id: text("id").primaryKey(),
    dashboardId: text("dashboard_id")
      .notNull()
      .references(() => dashboard.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label"),
    allowEmbed: boolean("allow_embed").notNull().default(false),
    includeFinancial: boolean("include_financial").notNull().default(false),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
  },
  (t) => [index("dashboard_share_dashboard_idx").on(t.dashboardId)],
);

/* -------------------------------------------------------------------------- */
/* Content calendar (ADR-0019)                                                */
/* -------------------------------------------------------------------------- */

/**
 * One thing on the content calendar: a post to make, a task for someone, or an
 * idea with no date yet. Days and times are wall-clock values as people wrote
 * them ("2027-01-03", "18:00"), not instants.
 */
export const contentItem = pgTable(
  "content_item",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** post, task or idea. */
    type: text("type").notNull().default("post"),
    title: text("title").notNull(),
    /** Which brand it's for, as a label. */
    brand: text("brand"),
    /** What kind of post: carousel, article, video. */
    format: text("format"),
    /** YYYY-MM-DD, or null while it has no day. */
    date: text("date"),
    stage: text("stage").notNull().default("todo"),
    /** Who does it, by name: they don't need to have an account. */
    assignee: text("assignee"),
    /** What to make: first line, points, steps, what's needed, a link. */
    brief: jsonb("brief").$type<Record<string, string>>().notNull().default({}),
    /** The id it had where it was imported from: importing again skips it. */
    externalId: text("external_id"),
    source: actorVia("source").notNull().default("ui"),
    /** Goes up with every change. A write based on an older one is refused. */
    revision: integer("revision").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("content_item_org_date_idx").on(t.organizationId, t.date),
    uniqueIndex("content_item_external_uq").on(t.organizationId, t.externalId),
  ],
);

/** One platform's version of an item: its text, time and whether it's out. */
export const contentPost = pgTable(
  "content_post",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => contentItem.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    /** HH:MM, or null. */
    time: text("time"),
    text: text("text").notNull().default(""),
    /** The picture, video or page to make for it. */
    media: text("media"),
    note: text("note"),
    link: text("link"),
    /** Whose profile it goes out from, when it isn't the brand's own. */
    who: text("who"),
    status: text("status").notNull().default("todo"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("content_post_item_idx").on(t.itemId, t.position)],
);

/** How an item looked before each change, so any change (an AI client's included) can be undone. */
export const contentVersion = pgTable(
  "content_version",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => contentItem.id, { onDelete: "cascade" }),
    /** The revision this is a copy of. */
    revision: integer("revision").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    /** Who replaced it, and through what. */
    replacedByUserId: text("replaced_by_user_id").references(() => user.id, { onDelete: "set null" }),
    replacedVia: actorVia("replaced_via").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("content_version_item_revision_uq").on(t.itemId, t.revision)],
);
